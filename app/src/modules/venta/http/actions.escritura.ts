"use server";

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { ROLES_COBROS } from "@/modules/cobros/application/credit-port";
import { crearVenta, actualizarVenta, cancelarVenta } from "../application/venta-service";
import { confirmarVenta } from "../application/confirmar-venta";
import { STOCK_MAXIMO_EXCEDIDO, VentaDomainError } from "../domain/errors";
import { tieneRolPermitidoEnTx } from "../infrastructure/venta-repository";
import {
  zCrearVentaInput,
  zActualizarVentaInput,
  zCancelarVentaInput,
  zConfirmarVentaInput,
  NO_AUTORIZADO,
  SESION_INVALIDA,
  VALIDATION_ERROR,
  mensajeTransporte,
} from "./validations";
import { type ActionResult, ok, fail, resolverCtx, ROLES_VENTA } from "./shared";

export async function crearVentaAction(
  input: unknown,
): Promise<
  ActionResult<{
    id: number;
    estado: string;
    total: string;
    subtotalGravado: string;
    subtotalExento: string;
  }>
> {
  const parsed = zCrearVentaInput.safeParse(input);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_VENTA);
    if (!permitido) {
      return fail(NO_AUTORIZADO, "No tiene permisos para registrar ventas");
    }
    const result = await crearVenta(tx, ctx, parsed.data);
    if (!result.ok) return fail(result.code, result.message);
    return ok(result.data, result.warnings);
  }, { suscripcion: "verificar" });
}

export async function actualizarVentaAction(
  input: unknown,
): Promise<ActionResult<{ id: number; total: string }>> {
  const parsed = zActualizarVentaInput.safeParse(input);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_VENTA);
    if (!permitido) {
      return fail(NO_AUTORIZADO, "No tiene permisos para editar ventas");
    }
    const result = await actualizarVenta(tx, ctx, parsed.data);
    if (!result.ok) return fail(result.code, result.message);
    return ok(result.data, result.warnings);
  }, { suscripcion: "verificar" });
}

export async function cancelarVentaAction(
  input: unknown,
): Promise<ActionResult<{ id: number; estado: string }>> {
  const parsed = zCancelarVentaInput.safeParse(input);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  try {
    return await withTenantTransaction(ctx, async (tx) => {
      const permitido = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_VENTA);
      if (!permitido) {
        return fail(NO_AUTORIZADO, "No tiene permisos para cancelar ventas");
      }
      const result = await cancelarVenta(tx, ctx, parsed.data);
      if (!result.ok) return fail(result.code, result.message);
      return ok(result.data);
    }, { suscripcion: "verificar" });
  } catch (err) {
    // A confirmed-cancel ceiling rejection is thrown after the guarded flip so
    // the transaction rolls back; only then surface its stable typed result.
    if (err instanceof VentaDomainError && err.code === STOCK_MAXIMO_EXCEDIDO) {
      return fail(err.code, err.message);
    }
    throw err;
  }
}

/**
 * VENT-CONFIRM (R-V15): confirm a `BORRADOR` and emit its `VIGENTE` invoice
 * atomically. Same three-step adapter contract: zod → tenant ctx → tenant
 * transaction with the coarse role gate, then the use case owns the observable
 * order (emission gate → NCF eligibility → hard stock preview → NCF lock+consume
 * → guarded flip → invoice → stock exit). The NCF_UMBRAL_90 threshold surfaces
 * as `ncfWarning` directly on the payload — a banner, never a block.
 */
export async function confirmarVentaAction(
  input: unknown,
): Promise<
  ActionResult<{
    id: number;
    estado: string;
    facturaId: number;
    ncf: string;
    tipoNcf: string;
    correlativoInterno: string;
    total: string;
    /** Display-only credit verdict — verbatim relay from the use case (D7, R-V25).
     * The payload carries the SERVER-computed due date, never the client's term.
     */
    credito:
      | { forma: "CONTADO" }
      | { forma: "CREDITO"; fechaVencimiento: string; fechaEmision: string };
    ncfWarning: string | null;
  }>
> {
  const parsed = zConfirmarVentaInput.safeParse(input);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_VENTA);
    if (!permitido) {
      return fail(NO_AUTORIZADO, "No tiene permisos para confirmar ventas");
    }
    // Audit PR-3 (S2b): WHO may see a credit rejection's specifics. A collections
    // role keeps today's specific code; every other sales role gets ONE neutral
    // code from the venta catalog. Resolved through venta's own repository helper
    // inside the SAME transaction (no extra connection, no cross-module HTTP
    // import) and AFTER the gate, so a refused caller costs no extra lookup.
    const puedeVerDetalleCredito = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_COBROS,
    );
    const result = await confirmarVenta(tx, ctx, parsed.data, puedeVerDetalleCredito);
    if (!result.ok) return fail(result.code, result.message);
    const { data } = result;
    return ok({
      id: data.id,
      estado: data.estado,
      facturaId: data.facturaId,
      ncf: data.ncf,
      tipoNcf: data.tipoNcf,
      correlativoInterno: data.correlativoInterno,
      total: data.total,
      credito: data.credito,
      ncfWarning:
        result.warnings !== undefined && result.warnings.length > 0
          ? result.warnings[0].code
          : null,
    });
  }, { suscripcion: "verificar" });
}
