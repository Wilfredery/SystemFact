/**
 * Revoke the PUBLIC PDF link of one invoice (factura-pdf-qr T7, S7).
 *
 * ADMIN ONLY, enforced HERE on the server inside the caller's tenant transaction
 * with the same role lookup and group (`ROLES_ADMIN_ONLY`) the other admin-only
 * actions use: the role comes from the database, never from a client flag or from
 * `ctx.esAdmin` alone. The gate runs BEFORE any invoice read, so a non-admin learns
 * nothing and writes nothing.
 *
 * Idempotent: re-revoking succeeds (`yaRevocado: true`) and writes no second audit
 * row. The audit row (`MovimientoAuditoria`, append-only; action `ACTUALIZAR`,
 * entity `FacturaEnlace`) is written in the SAME transaction through the shared
 * audit port, so it commits or rolls back with the revocation. No new error code:
 * not-found reuses the frozen venta catalog; the refusal reuses the transport code
 * `NO_AUTORIZADO` (the same value the HTTP adapters already speak).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { ROLES_ADMIN_ONLY } from "@/modules/tenant/domain/grupos-de-roles";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";
import {
  FACTURA_NO_ENCONTRADA,
  messageFor,
  type VentaResult,
} from "../domain/errors";
import { tieneRolPermitidoEnTx } from "../infrastructure/venta-repository";
import {
  enlaceRevocadoEnTx,
  revocarEnlaceFacturaEnTx,
} from "../infrastructure/factura-enlace-repository";

/** Same literal as the HTTP transport code `NO_AUTORIZADO` (http/validations.ts). */
export const ENLACE_NO_AUTORIZADO = "NO_AUTORIZADO" as const;

export interface EnlaceFacturaInput {
  readonly facturaId: number;
}

export interface RevocarEnlaceData {
  readonly facturaId: number;
  /** `true` when the link was already revoked (nothing new was written). */
  readonly yaRevocado: boolean;
}

export type RevocarEnlaceResult =
  | VentaResult<RevocarEnlaceData>
  | {
      readonly ok: false;
      readonly code: typeof ENLACE_NO_AUTORIZADO;
      readonly message: string;
    };

export async function revocarEnlaceFactura(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: EnlaceFacturaInput,
): Promise<RevocarEnlaceResult> {
  const esAdmin = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_ADMIN_ONLY);
  if (!esAdmin) {
    return {
      ok: false,
      code: ENLACE_NO_AUTORIZADO,
      message: "No tiene permisos para revocar el enlace público",
    };
  }

  const resultado = await revocarEnlaceFacturaEnTx(tx, ctx, input.facturaId);
  if (!resultado.encontrada) {
    return {
      ok: false,
      code: FACTURA_NO_ENCONTRADA,
      message: messageFor(FACTURA_NO_ENCONTRADA),
    };
  }

  if (resultado.creada) {
    // Not swallowed: a failing audit insert aborts the owning transaction.
    await registrarEventoAuditoriaEnTx(tx, ctx, {
      accion: "ACTUALIZAR",
      entidad: "FacturaEnlace",
      idEntidad: String(input.facturaId),
      sucursalId: resultado.sucursalId,
      valorAnterior: null,
      valorNuevo: JSON.stringify({ enlacePublico: "REVOCADO" }),
    });
  }

  return { ok: true, data: { facturaId: input.facturaId, yaRevocado: !resultado.creada } };
}

export interface EstadoEnlaceFactura {
  readonly esAdmin: boolean;
  readonly revocado: boolean;
}

/**
 * UI state for the revoke control. A non-admin gets `{ esAdmin:false, revocado:false }`
 * without any further read, so the control (and the revoked flag) never leaks to them.
 */
export async function consultarEstadoEnlaceFactura(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: EnlaceFacturaInput,
): Promise<EstadoEnlaceFactura> {
  const esAdmin = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ROLES_ADMIN_ONLY);
  if (!esAdmin) return { esAdmin: false, revocado: false };
  return { esAdmin: true, revocado: await enlaceRevocadoEnTx(tx, ctx, input.facturaId) };
}
