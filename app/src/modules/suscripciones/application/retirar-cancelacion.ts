/**
 * Cancellation-withdrawal use case (billing PR4, D5): withdrawal = a NEW typed RETIRO
 * ledger row (never a delete — the table is append-only), allowed until efectivoDesde.
 * Administrador-only authorization is the adapter's job; the gate stays OMITIR
 * (allowed even locked, D4).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  mensajeCancelacionPara,
  type CancelacionErrorCode,
} from "../domain/errores-cancelacion";
import {
  buscarSuscripcionAbiertaEnTx,
  leerUltimaSolicitudCancelacionEnTx,
  registrarAuditoriaCancelacionEnTx,
  registrarSolicitudCancelacionEnTx,
} from "../infrastructure/suscripcion-repository";

export type ResultadoRetirarCancelacion =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: CancelacionErrorCode;
      readonly message: string;
    };

function buildError(code: CancelacionErrorCode) {
  return { ok: false as const, code, message: mensajeCancelacionPara(code) };
}

export async function retirarCancelacionEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  ahora: Date = new Date(),
): Promise<ResultadoRetirarCancelacion> {
  const abierta = await buscarSuscripcionAbiertaEnTx(tx, ctx.empresaId);
  // Invariant, not a business case: every company has an open ledger row since PR1
  // (provisioning). Fail closed without writing.
  if (abierta === null) return buildError("SUSCRIPCION_NO_ENCONTRADA");

  const ultima = await leerUltimaSolicitudCancelacionEnTx(tx, ctx.empresaId);
  if (ultima === null || ultima.tipo !== "SOLICITUD") {
    return buildError("CANCELACION_NO_PROGRAMADA");
  }
  // Same row-lifetime rule as solicitarCancelacion (Judgment Day round-2 NEW-1): a
  // request governs only within the CURRENT ledger row's lifetime — a renewal opens a
  // fresh ACTIVA row that supersedes the old request, so there is nothing left to
  // withdraw (withdrawing it would be a no-op with a misleading RETIRO row).
  if (ultima.fechaSolicitada.getTime() < abierta.inicio.getTime()) {
    return buildError("CANCELACION_NO_PROGRAMADA");
  }
  if (ultima.efectivoDesde.getTime() <= ahora.getTime()) {
    return buildError("CANCELACION_VENTANA_CERRADA");
  }

  // efectivoDesde on a RETIRO row is schema-required but semantically inert: only the
  // row's tipo matters (the latest SOLICITUD is the pending request).
  const solicitudId = await registrarSolicitudCancelacionEnTx(tx, {
    empresaId: ctx.empresaId,
    fechaSolicitada: ahora,
    efectivoDesde: ahora,
    tipo: "RETIRO",
  });
  // Who unlocked the company is recoverable (append-only, atomic with the insert).
  await registrarAuditoriaCancelacionEnTx(tx, ctx, solicitudId, "RETIRO");

  return { ok: true };
}
