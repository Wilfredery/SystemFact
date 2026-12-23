/**
 * Public invoice read (factura-pdf-qr S5/S6/S8). The ONLY Prisma access of the
 * login-less link. Runs inside the caller's `withTenantTransaction` (public ctx).
 *
 * Every select is an explicit whitelist (never `include`). Excluded on purpose: `saldo`,
 * cashier name/usuario, descuentoAutorizadoPor, costs. Client `telefono`/`direccion` are
 * read ONLY so `esClienteAnonimizado` can run; the DTO builder never copies them.
 * Returns plain data (strings/Dates), so the transaction can close before PDF generation.
 */

import { Prisma } from "@/generated/prisma/client";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { EstadoDocumento } from "@/modules/venta/domain/recibo80";
import {
  LIMITE_LINEAS_PDF,
  type FacturaPublicaFuente,
} from "@/modules/venta/domain/factura-publica";

export interface LeerFacturaPublicaInput {
  readonly empresaId: number;
  readonly sucursalId: number;
  readonly facturaId: number;
}

export interface FacturaPublicaLeida {
  readonly fuente: FacturaPublicaFuente;
  readonly empresaActiva: boolean;
  readonly revocado: boolean;
  /** DB clock (`now()`), read in the same transaction. */
  readonly ahora: Date | null;
}

function d2(v: Prisma.Decimal): string {
  return new Prisma.Decimal(v).toFixed(2);
}

export async function leerFacturaPublicaEnTx(
  tx: PrismaTx,
  input: LeerFacturaPublicaInput,
): Promise<FacturaPublicaLeida | null> {
  const factura = await tx.factura.findFirst({
    where: { id: input.facturaId, empresaId: input.empresaId, sucursalId: input.sucursalId },
    select: {
      tipoNcf: true,
      ncf: true,
      estado: true,
      fechaEmision: true,
      subtotalGravado: true,
      subtotalExento: true,
      itbis: true,
      descuento: true,
      total: true,
      cliente: {
        select: { nombre: true, identificacionFiscal: true, telefono: true, direccion: true },
      },
      pagos: { where: { tipo: "COBRO", estado: "APLICADO" }, select: { metodoPago: true } },
      venta: {
        select: {
          detalles: {
            // One past the cap so the builder can refuse an oversized invoice.
            take: LIMITE_LINEAS_PDF + 1,
            orderBy: { id: "asc" },
            select: {
              producto: { select: { nombre: true } },
              cantidad: true,
              precioUnitario: true,
              tasaItbis: true,
              subtotalLinea: true,
              itbisLinea: true,
            },
          },
        },
      },
    },
  });
  if (factura === null || factura.venta === null) return null;

  // Sequential on purpose: one interactive-transaction connection must never run
  // concurrent queries (pg 8 + @prisma/adapter-pg deprecation, AGENTS.md "Dependencies").
  const empresa = await tx.empresa.findFirst({
    where: { id: input.empresaId },
    select: { razonSocial: true, rnc: true, direccionFiscal: true, activa: true },
  });
  const sucursal = await tx.sucursal.findFirst({
    where: { id: input.sucursalId, empresaId: input.empresaId },
    select: { nombre: true, direccion: true },
  });
  const revocacion = await tx.facturaEnlaceRevocado.findFirst({
    where: { facturaId: input.facturaId, empresaId: input.empresaId, sucursalId: input.sucursalId },
    select: { facturaId: true },
  });
  const reloj = await tx.$queryRaw<{ ahora: Date }[]>`SELECT now() AS ahora`;
  const ahora = reloj[0]?.ahora ?? null;
  if (empresa === null || sucursal === null) return null;

  const metodos = new Set(factura.pagos.map((p) => String(p.metodoPago)));
  const metodoPago = metodos.size === 1 ? [...metodos][0]! : null;

  return {
    fuente: {
      empresa: {
        razonSocial: empresa.razonSocial,
        rnc: empresa.rnc,
        direccionFiscal: empresa.direccionFiscal,
      },
      sucursal: { nombre: sucursal.nombre, direccion: sucursal.direccion },
      ncf: factura.ncf,
      tipoNcf: String(factura.tipoNcf),
      fechaEmision: factura.fechaEmision,
      estado: factura.estado as EstadoDocumento,
      lineas: factura.venta.detalles.map((l) => ({
        descripcion: l.producto.nombre,
        cantidad: new Prisma.Decimal(l.cantidad).toString(),
        precioUnitario: d2(l.precioUnitario),
        tasaItbis: d2(l.tasaItbis),
        subtotalLinea: d2(l.subtotalLinea),
        itbisLinea: d2(l.itbisLinea),
      })),
      descuento: d2(factura.descuento),
      subtotalGravado: d2(factura.subtotalGravado),
      subtotalExento: d2(factura.subtotalExento),
      itbis: d2(factura.itbis),
      total: d2(factura.total),
      metodoPago,
      cliente: {
        nombre: factura.cliente.nombre,
        identificacionFiscal: factura.cliente.identificacionFiscal,
        telefono: factura.cliente.telefono,
        direccion: factura.cliente.direccion,
      },
    },
    empresaActiva: empresa.activa,
    revocado: revocacion !== null,
    ahora,
  };
}
