import { fromZonedTime, formatInTimeZone } from "date-fns-tz";

/**
 * Calendar math for the subscription lifecycle (odd/tasks/billing-feature.md v4 D4/D5).
 *
 * ALL business logic runs on America/Santo_Domingo calendar dates (AGENTS dates rule);
 * every returned instant is a real UTC timestamptz. Boundaries are INCLUSIVE end-of-day
 * (23:59:59.999 SD): the gate locks or the purge fires at the START of the following day,
 * never during the promised day. Pure domain: no DB, no Next, no Prisma.
 *
 * SD is UTC-4 year-round (no DST), but the code does NOT assume the offset — it goes
 * through date-fns-tz. Day arithmetic is done on plain ISO calendar dates (the SD date
 * IS the calendar date) via UTC-anchored noon math, so no DST quirks can appear.
 */

export const TZ_SERVICIO = "America/Santo_Domingo";

export interface Feriado {
  /** ISO calendar date (SD), e.g. '2027-01-01'. */
  readonly fecha: string;
  readonly nombre: string;
}

const DIA_EN_MS = 24 * 60 * 60 * 1000;

/** ISO calendar date ('yyyy-MM-dd') -> UTC Date anchored at NOON (day arithmetic-safe). */
function isoANoon(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

/** UTC Date -> its America/Santo_Domingo ISO calendar date ('yyyy-MM-dd'). */
function instanteAIsoSd(instante: Date | string): string {
  // A date-only string ('2027-01-04') IS an SD calendar date by contract: JS would parse
  // it as UTC midnight and shift the SD day back a day, so short-circuit it.
  const comoTexto = typeof instante === "string" ? instante : null;
  if (comoTexto !== null && /^\d{4}-\d{2}-\d{2}$/.test(comoTexto)) {
    return comoTexto;
  }
  return formatInTimeZone(instante as Date, TZ_SERVICIO, "yyyy-MM-dd");
}

/**
 * The instant a covered day ENDS: the START of the following SD calendar day (exclusive
 * end). Using next-midnight instead of 23:59:59.999 leaves no millisecond gap: the gate
 * locks/purges when now >= this instant, never during the promised day.
 */
function inicioDelDiaSiguiente(iso: string): Date {
  return fromZonedTime(`${sumarDias(iso, 1)}T00:00:00.000`, TZ_SERVICIO);
}

function sumarDias(iso: string, dias: number): string {
  const nueva = new Date(isoANoon(iso).getTime() + dias * DIA_EN_MS);
  return nueva.toISOString().slice(0, 10);
}

/**
 * When the trial ends: the INCLUSIVE end-of-day (SD) of (activation date + diasPrueba).
 * The activation date is taken in SD first (a 03:00Z Sunday-evening activation is still
 * that SD calendar day). The tenant keeps working through the whole 7th day.
 */
export function calcularFinPrueba(input: {
  readonly fechaInicioFacturacion: string | Date;
  readonly diasPrueba: number;
}): Date {
  const inicioIso = instanteAIsoSd(input.fechaInicioFacturacion);
  return inicioDelDiaSiguiente(sumarDias(inicioIso, input.diasPrueba));
}

/** An ISO calendar date (SD) is a business day: Mon-Fri and not on the holiday calendar. */
export function esDiaHabil(fechaIso: string, feriados: readonly Feriado[]): boolean {
  const dia = isoANoon(fechaIso).getUTCDay();
  if (dia === 0 || dia === 6) return false;
  return !feriados.some((f) => f.fecha === fechaIso);
}

/**
 * The end of a business-day window: counts diasHabiles business days STARTING the first
 * business day on or after `desde` (its SD date), and returns the inclusive end-of-day
 * (SD instant) of the last counted day. Fail-safe against a pathological calendar with a
 * hard iteration cap (the purge job separately refuses to run without calendar coverage).
 */
export function calcularFinVentanaDiasHabiles(input: {
  readonly desde: string | Date;
  readonly diasHabiles: number;
  readonly feriados: readonly Feriado[];
}): Date {
  if (input.diasHabiles < 1) {
    throw new Error("VENTANA_INVALIDA: diasHabiles must be >= 1");
  }
  let cursor = instanteAIsoSd(input.desde);
  let contados = 0;
  for (let i = 0; i < 1000; i += 1) {
    if (esDiaHabil(cursor, input.feriados)) {
      contados += 1;
      if (contados === input.diasHabiles) {
        return inicioDelDiaSiguiente(cursor);
      }
    }
    cursor = sumarDias(cursor, 1);
  }
  throw new Error("VENTANA_SIN_COBERTURA: the holiday calendar never yields enough business days");
}

/**
 * Coverage gate for the purge window (S2 "no early purge ever"; billing PR4):
 * `calcularFinVentanaDiasHabiles` walks the calendar day by day, so a PARTIALLY-SEEDED
 * FERIADO_RD would silently compute a SHORTER window and purge early. The job may only
 * compute when the seeded holiday calendar reaches at least through the window's last
 * SD calendar date (the operator seeds the current + next year with the `feriado`
 * action; an empty calendar always refuses).
 */
export function feriadosCubrenVentana(
  feriados: readonly Feriado[],
  finVentana: Date,
): boolean {
  if (feriados.length === 0) return false;
  const ultima = feriados.reduce((mayor, f) => (f.fecha > mayor ? f.fecha : mayor), feriados[0].fecha);
  // finVentana is the EXCLUSIVE start of the day after the last covered day: the
  // calendar must reach the last covered day itself.
  return ultima >= instanteAIsoSd(new Date(finVentana.getTime() - 1));
}

/**
 * When a cancellation takes effect (D5, billing PR4): stored on the request row so the
 * gate reads a DATE, never a recomputation. A paid plan honors BOTH the notice days and
 * the paid period — efectivoDesde = max(request SD date + avisoDias calendar days, the
 * open row's fin), using the file's inclusive-end-of-day convention (the tenant keeps
 * the whole last notice day; unsold notice days are never charged). A trial has no paid
 * period: effective at confirmation (`ahora`).
 *
 * Clamp (run-5 X-db5e88df3e): when the open row's fin is ALREADY past at request time,
 * no unsold notice days remain to honor — efectivoDesde is clamped TO that fin. The
 * max() rule above would extend governance past an expired period, re-opening the write
 * gate for the whole notice window, and RETIRO would then be allowed again (efectivoDesde
 * > ahora), letting a withdraw-and-re-request cycle extend an unpaid subscription
 * indefinitely. Filing itself stays allowed even when locked (D4): only the derived date
 * is clamped.
 */
export function calcularEfectivoDesde(input: {
  readonly fechaSolicitada: Date;
  readonly ahora: Date;
  readonly avisoDias: number;
  readonly finPeriodo: Date | null;
  readonly enPrueba: boolean;
}): Date {
  if (input.enPrueba) return input.ahora;
  const finAviso = inicioDelDiaSiguiente(
    sumarDias(instanteAIsoSd(input.fechaSolicitada), input.avisoDias),
  );
  if (input.finPeriodo === null) return finAviso;
  // fin == ahora is already expired for the gate (now >= fin): clamping is not optional
  // there either, or the notice extension would re-open the gate just the same.
  if (input.finPeriodo.getTime() <= input.ahora.getTime()) return input.finPeriodo;
  return finAviso.getTime() >= input.finPeriodo.getTime() ? finAviso : input.finPeriodo;
}
