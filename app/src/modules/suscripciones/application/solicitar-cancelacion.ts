/**
 * Cancellation request use case (billing PR4, billing-feature.md D5). Administrador-only
 * authorization is the adapter's job (action inside the tx); this use case enforces the
 * LEDGER semantics: efectivoDesde stored on the row (max of notice and paid-period
 * end; trial = now), and everything runs with the subscription gate set to OMITIR —
 * requesting cancellation is always allowed, even locked (D4). The INSERT is the only
 * write; corrections are new rows (append-only).
 *
 * Concurrency note: two simultaneous requests could both append a SOLICITUD row (the
 * append-only ledger keeps every row and the LATEST one governs, so the outcome is
 * still coherent — the withdrawal and purge paths read the latest row of any type).
 * A DB-level unique guard is impractical here: old SOLICITUD rows legitimately persist
 * after a withdrawal, so "one pending request" cannot be expressed as an immutable
 * index predicate. The invariant is therefore "the latest SOLICITUD row is the pending
 * one", which every reader enforces.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { calcularEfectivoDesde } from "../domain/fechas-suscripcion";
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
import { leerParametroPlataformaEnTx } from "@/shared/infrastructure/configuracion-plataforma";

export type ResultadoSolicitarCancelacion =
  | { readonly ok: true; readonly efectivoDesde: string }
  | {
      readonly ok: false;
      readonly code: CancelacionErrorCode;
      readonly message: string;
    };

function buildError(code: CancelacionErrorCode) {
  return { ok: false as const, code, message: mensajeCancelacionPara(code) };
}

export async function solicitarCancelacionEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  ahora: Date = new Date(),
): Promise<ResultadoSolicitarCancelacion> {
  const abierta = await buscarSuscripcionAbiertaEnTx(tx, ctx.empresaId);
  // Invariant, not a business case: every company has an open ledger row since PR1
  // (provisioning). Fail closed without writing.
  if (abierta === null) return buildError("SUSCRIPCION_NO_ENCONTRADA");

  // A stored CANCELADA open row means the plan already ended (Paddle webhook): a new
  // request could only re-open a door that closed — refuse it.
  if (abierta.estado === "CANCELADA") return buildError("CANCELACION_YA_FINALIZADA");

  // A SOLICITUD row is closable ONLY by a withdrawal (RETIRO) — never by requesting
  // again: a re-request after efectivoDesde passed would restart the purge window
  // indefinitely (Judgment Day round-1 SEVERE-2). Future date = still programed; past
  // date = already effective.
  // A request also governs only within the CURRENT ledger row's lifetime: a renewal
  // (webhook opens a fresh ACTIVA row) supersedes any request made during the previous
  // row — otherwise a stale request would keep a renewed tenant locked/purgeable
  // (Judgment Day round-2 NEW-1).
  const ultima = await leerUltimaSolicitudCancelacionEnTx(tx, ctx.empresaId);
  const solicitudVigente =
    ultima !== null &&
    ultima.tipo === "SOLICITUD" &&
    ultima.fechaSolicitada.getTime() >= abierta.inicio.getTime();
  if (solicitudVigente) {
    return buildError(
      ultima !== null && ultima.efectivoDesde.getTime() > ahora.getTime()
        ? "CANCELACION_YA_PROGRAMADA"
        : "CANCELACION_YA_FINALIZADA",
    );
  }

  const avisoValor = await leerParametroPlataformaEnTx(tx, "AVISO_CANCELACION_DIAS");
  const avisoDias = Number(avisoValor);
  // Fail typed, not with a raw INSERT error: a missing or malformed platform
  // parameter is an operator setup problem (AGENTS parameters rule).
  if (avisoValor === null || !Number.isInteger(avisoDias) || avisoDias < 1) {
    return buildError("CONFIGURACION_INCOMPLETA");
  }

  const enPrueba = abierta.estado === "PRUEBA";
  const efectivoDesde = calcularEfectivoDesde({
    fechaSolicitada: ahora,
    ahora,
    avisoDias,
    finPeriodo: abierta.fin,
    enPrueba,
  });

  const solicitudId = await registrarSolicitudCancelacionEnTx(tx, {
    empresaId: ctx.empresaId,
    fechaSolicitada: ahora,
    efectivoDesde,
    tipo: "SOLICITUD",
  });
  // Who locked the company is recoverable (append-only, atomic with the insert).
  await registrarAuditoriaCancelacionEnTx(tx, ctx, solicitudId, "SOLICITUD");

  return { ok: true, efectivoDesde: efectivoDesde.toISOString() };
}
