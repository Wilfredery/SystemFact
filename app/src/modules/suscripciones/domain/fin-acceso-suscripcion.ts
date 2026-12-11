/**
 * Access-end derivation for the purge job (billing PR4, billing-feature.md D7/A4):
 * the purge NEVER reads a stored flag — it derives the instant access ended from the
 * ledger dates (ADR-017 derive principle), then the runner adds the 30-business-day
 * export window (fail-closed on FERIADO_RD coverage) before anonymizing anything.
 *
 * Fail-closed rule (Judgment Day round-1): access is "ended" only when a governing
 * date has actually PASSED. A future-dated cancellation request, a live ACTIVA row
 * without fin (even with a stale past trialFin — that would anonymize a paying
 * tenant), or a future trial all derive to null: the job must purge NOTHING.
 */

export interface SolicitudPendientePurga {
  readonly efectivoDesde: Date;
}

export interface SuscripcionAbiertaPurga {
  readonly estado: string;
  readonly fin: Date | null;
  readonly trialFin: Date | null;
}

/**
 * The instant access ended (the 30-business-day window starts there), or null when it
 * cannot be derived yet: access has not ended (future dates, live rows), billing never
 * started for the company, or there is no open row (a provisioning bug).
 */
export function derivarFinAccesoParaPurga(input: {
  readonly solicitudPendiente: SolicitudPendientePurga | null;
  readonly abierta: SuscripcionAbiertaPurga | null;
  readonly ahora: Date;
}): Date | null {
  const solicitud = input.solicitudPendiente;
  if (solicitud !== null && solicitud.efectivoDesde.getTime() <= input.ahora.getTime()) {
    return solicitud.efectivoDesde;
  }

  const abierta = input.abierta;
  if (abierta === null) return null;
  // The Paddle webhook closed the plan: its fin is the end (a CANCELADA row without
  // fin cannot be derived — refuse rather than guess).
  if (abierta.estado === "CANCELADA") return abierta.fin;
  if (abierta.fin !== null && abierta.fin.getTime() <= input.ahora.getTime()) {
    return abierta.fin;
  }
  // trialFin only means something for a trial row: an ACTIVA row without fin is a LIVE
  // tenant, and falling back to a stale past trialFin would anonymize it.
  if (
    abierta.estado === "PRUEBA" &&
    abierta.trialFin !== null &&
    abierta.trialFin.getTime() <= input.ahora.getTime()
  ) {
    return abierta.trialFin;
  }
  return null;
}
