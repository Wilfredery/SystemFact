"use server";

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { listarVentas, obtenerVenta } from "../application/venta-service";
import { consultarFacturaParaImpresion, type FacturaParaImpresionVista } from "../application/consultar-factura-impresion";
// R-K1: the collections role group reaches venta ONLY through the cobros
// application port, never the cobros HTTP adapter and never a duplicated list.
import { ROLES_COBROS } from "@/modules/cobros/application/credit-port";
import { cargarConfigEnlace, cargarOrigenPublico } from "@/lib/factura-enlace-config";
import { construirEnlaceQrPublico } from "../application/enlace-qr-publico";
import { leerSucursalDeFacturaEnTx, tieneRolPermitidoEnTx } from "../infrastructure/venta-repository";
import type { VentaDetalle } from "../infrastructure/venta-repository";
import {
  zListarVentasQuery,
  zFacturaParaImpresionInput,
  zObtenerVentaInput,
  NO_AUTORIZADO,
  SESION_INVALIDA,
  VALIDATION_ERROR,
  mensajeTransporte,
} from "./validations";
import { type ActionResult, ok, fail, resolverCtx, ROLES_VENTA } from "./shared";

/**
 * Venta Server Actions — thin HTTP adapters (R-V8, R-V11, R-V12).
 *
 * Each action is the SAME three steps and NOTHING more (zero business logic):
 *   1. zod-parse the payload → stable `VALIDATION_ERROR` on a bad shape;
 *   2. resolve the tenant context from the Supabase session (an AUTH read, not
 *      tenant-DB access, so it precedes the wrapper — Producto/Compra convention);
 *   3. inside `withTenantTransaction`: enforce the coarse role
 *      (`Administrador` + `Operador` for sale CRUD), then delegate to the use
 *      case and map its typed result (or `warnings`) into the action envelope.
 *
 * The ADMIN-ONLY discount (R-V8) is enforced SERVER-SIDE inside the shared save
 * pipeline (`prepararLineasVenta` → `DESCUENTO_NO_AUTORIZADO`), NOT as a separate
 * discount endpoint: a parallel verb would duplicate the cap/config logic and risk
 * divergent enforcement. The single enforcement point is authoritative; UI hiding
 * is never the control. Zod is never authoritative for roles either.
 *
 * Every DB access here sits inside `withTenantTransaction`, satisfying the
 * project-local ESLint rule `systemfact/server-action-must-wrap-tenant`.
 */

export async function listarVentasAction(
  query: unknown,
): Promise<
  ActionResult<{
    items: {
      id: number;
      fecha: string;
      estado: string;
      total: string;
      descuento: string;
      clienteNombre: string;
      clienteCredito: { esConsumidorFinal: boolean; tipoCliente: string };
      usuarioNombre: string;
      ncf: string | null;
      facturaId: number | null;
    }[];
    total: number;
    page: number;
    limit: number;
  }>
> {
  const parsed = zListarVentasQuery.safeParse(query);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_VENTA);
    if (!permitido) {
      return fail(NO_AUTORIZADO, "No tiene permisos para listar ventas");
    }
    const result = await listarVentas(tx, ctx, parsed.data);
    if (!result.ok) return fail(result.code, result.message);
    return ok({
      items: result.data.items.map((v) => ({
        id: v.id,
        fecha: v.fecha.toISOString(),
        estado: v.estado,
        total: v.total,
        descuento: v.descuento,
        clienteNombre: v.clienteNombre,
        clienteCredito: v.clienteCredito,
        usuarioNombre: v.usuarioNombre,
        ncf: v.ncf,
        facturaId: v.facturaId ?? null,
      })),
      total: result.data.total,
      page: result.data.page,
      limit: result.data.limit,
    });
  }, { suscripcion: "omitir" });
}

/** The DTO shape handed to the client: Prisma/Decimal never cross the boundary. */
type VentaDetalleDto = {
  id: number;
  clienteId: number;
  clienteNombre: string;
  fecha: string;
  estado: string;
  subtotal: string;
  descuento: string;
  descuentoTipo: string;
  descuentoAutorizadoPor: number | null;
  itbis: string;
  total: string;
  lineas: {
    productoId: number;
    productoNombre: string;
    cantidad: string;
    precioUnitario: string;
    tasaItbis: string;
    descuentoLinea: string;
    descuentoTipo: string;
    itbisLinea: string;
    subtotalLinea: string;
  }[];
};

function toDetalleDto(d: VentaDetalle): VentaDetalleDto {
  return {
    id: d.id,
    clienteId: d.clienteId,
    clienteNombre: d.clienteNombre,
    fecha: d.fecha.toISOString(),
    estado: d.estado,
    subtotal: d.subtotal,
    descuento: d.descuento,
    descuentoTipo: d.descuentoTipo,
    descuentoAutorizadoPor: d.descuentoAutorizadoPor,
    itbis: d.itbis,
    total: d.total,
    lineas: d.lineas.map((l) => ({
      productoId: l.productoId,
      productoNombre: l.productoNombre,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      tasaItbis: l.tasaItbis,
      descuentoLinea: l.descuentoLinea,
      descuentoTipo: l.descuentoTipo,
      itbisLinea: l.itbisLinea,
      subtotalLinea: l.subtotalLinea,
    })),
  };
}

export async function obtenerVentaAction(
  input: unknown,
): Promise<ActionResult<VentaDetalleDto>> {
  const parsed = zObtenerVentaInput.safeParse(input);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_VENTA);
    if (!permitido) {
      return fail(NO_AUTORIZADO, "No tiene permisos para ver ventas");
    }
    const result = await obtenerVenta(tx, ctx, parsed.data);
    if (!result.ok) return fail(result.code, result.message);
    return ok(toDetalleDto(result.data));
  }, { suscripcion: "omitir" });
}

/** The print-view DTO crosses as-is: every field is already a string/primitive. */
export type FacturaParaImpresionDto = FacturaParaImpresionVista & {
  /**
   * factura-pdf-qr T6: server-minted public link (`<origin>/f/<segmento>`) for the receipt QR,
   * or null/absent = keep the authenticated QR. Only the final URL travels; never a key.
   */
  readonly enlaceQrPublico?: string | null;
};

/**
 * Printable fiscal invoice (factura-print.md T2): thin adapter, the SAME three
 * steps as obtenerVentaAction — zod, tenant context, role-gated tenant
 * transaction — with zero business logic. The view is a representation of the
 * persisted record (S4): it never mints an NCF, never mutates anything.
 *
 * Audit PR-3 (S5): the derived balance is money, so it is limited to ROLES_COBROS.
 * One extra membership lookup runs in this same transaction after the sale gate;
 * every other role still receives the document, just without `saldo`.
 */
export async function consultarFacturaParaImpresionAction(
  input: unknown,
): Promise<ActionResult<FacturaParaImpresionDto>> {
  const parsed = zFacturaParaImpresionInput.safeParse(input);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_VENTA);
    if (!permitido) {
      return fail(NO_AUTORIZADO, "No tiene permisos para ver facturas");
    }
    const verSaldo = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_COBROS,
    );
    const result = await consultarFacturaParaImpresion(tx, ctx, parsed.data, verSaldo);
    if (!result.ok) return fail(result.code, result.message);
    // T6: minted server-side. The link signs the INVOICE's own sucursalId (read tenant-
    // scoped, only when the feature is enabled), never the reprinting user's branch.
    // Flag off / bad config / bad origin / unreadable branch => null => old QR. Never throws.
    const config = cargarConfigEnlace();
    const sucursalFactura =
      config.estado === "activo"
        ? await leerSucursalDeFacturaEnTx(tx, ctx, result.data.facturaId)
        : null;
    const enlaceQrPublico =
      sucursalFactura === null
        ? null
        : construirEnlaceQrPublico({
            config,
            origen: cargarOrigenPublico(),
            empresaId: ctx.empresaId,
            sucursalId: sucursalFactura,
            facturaId: result.data.facturaId,
          });
    return ok({ ...result.data, enlaceQrPublico });
  }, { suscripcion: "omitir" });
}
