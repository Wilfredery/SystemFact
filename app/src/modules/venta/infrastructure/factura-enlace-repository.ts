/**
 * Public-link revocation repository (factura-pdf-qr T7, S7). Prisma lives ONLY here.
 *
 * `FACTURA_ENLACE_REVOCADO` is INSERT-ONLY with tenant RLS (migration
 * 20261223150000): its INSERT policy requires the invoice to exist in the SAME
 * empresa + sucursal as the row, so the row must carry the INVOICE's OWN sucursalId
 * (never the acting user's branch). Everything runs in the caller's
 * `withTenantTransaction` (`EnTx` convention).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";

export type ResultadoRevocacionEnlace =
  | { readonly encontrada: false }
  | {
      readonly encontrada: true;
      /** The invoice's own branch (also what the revocation row stores). */
      readonly sucursalId: number;
      /** `true` only for the call that actually inserted the row. */
      readonly creada: boolean;
    };

/**
 * Revokes the public link of ONE invoice, idempotently.
 *
 * 1. Reads the invoice scoped by `id AND empresaId` (RLS narrows it further to the
 *    caller's branch); absent = not found, nothing written.
 * 2. Inserts the revocation with `skipDuplicates` (ON CONFLICT DO NOTHING on the
 *    facturaId PK): a repeat, or a concurrent double click, is a silent no-op and
 *    `creada` is `false`, so the caller audits exactly once.
 */
export async function revocarEnlaceFacturaEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  facturaId: number,
): Promise<ResultadoRevocacionEnlace> {
  const factura = await tx.factura.findFirst({
    where: { id: facturaId, empresaId: ctx.empresaId },
    select: { sucursalId: true },
  });
  if (factura === null) return { encontrada: false };

  const insertadas = await tx.facturaEnlaceRevocado.createMany({
    data: [
      {
        facturaId,
        empresaId: ctx.empresaId,
        sucursalId: factura.sucursalId,
        revocadoPorUsuarioId: ctx.usuarioId,
      },
    ],
    skipDuplicates: true,
  });

  return { encontrada: true, sucursalId: factura.sucursalId, creada: insertadas.count > 0 };
}

/** `true` when the invoice's public link has been revoked (UI state only). */
export async function enlaceRevocadoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  facturaId: number,
): Promise<boolean> {
  const fila = await tx.facturaEnlaceRevocado.findFirst({
    where: { facturaId, empresaId: ctx.empresaId },
    select: { facturaId: true },
  });
  return fila !== null;
}
