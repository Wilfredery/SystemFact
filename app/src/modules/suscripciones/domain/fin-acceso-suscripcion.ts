/**
 * Access-end derivation for the purge job (billing PR4, billing-feature.md D7/A4):
 * the purge NEVER reads a stored flag — it derives the instant access ended from the
 * ledger dates (ADR-017 derive principle), then the runner adds the 30-business-day
 * export window (fail-closed on FERIADO_RD coverage) before anonymizing anything.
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
 * cannot be derived yet (billing never started for the company, or no open row — a
 * provisioning bug): in both cases the job must purge NOTHING.
 */
export function derivarFinAccesoParaPurga(input: {
  readonly solicitudPendiente: SolicitudPendientePurga | null;
  readonly abierta: SuscripcionAbiertaPurga | null;
}): Date | null {
  if (input.solicitudPendiente !== null) return input.solicitudPendiente.efectivoDesde;
  const abierta = input.abierta;
  if (abierta === null) return null;
  if (abierta.fin !== null) return abierta.fin;
  if (abierta.trialFin !== null) return abierta.trialFin;
  return null;
}
