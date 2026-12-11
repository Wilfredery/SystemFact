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
  const ultima = await leerUltimaSolicitudCancelacionEnTx(tx, ctx.empresaId);
  if (ultima === null || ultima.tipo !== "SOLICITUD") {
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
