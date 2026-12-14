/**
 * Reportes domain — the shared filter + pagination contract every report use case reuses
 * (DB-3, DB-5).
 *
 * ADR-013: this module imports NOTHING from Next.js, React, Prisma or Supabase. It owns
 * ONLY the normalisation of a raw consultation request into a DB-ready filter:
 *   - page floored to ≥ 1, page size DEFAULT 25 and HARD-CLAMPED to ≤ 100 (DB-5);
 *   - a `sucursalId` narrowed filter validated as a positive integer;
 *   - SD date range (arbitrary `desde`/`hasta`, or a full-period preset) converted to
 *     UTC `Date` bounds through the reused {@link fechaSDaUTC} / {@link rangoFechasAUTC}
 *     seam (design "Domain converts SD dates through the existing `Intl` seam");
 *   - a `desde > hasta` range REJECTED with the stable `REPORTE_VALIDACION`, never
 *     silently flipped, so no query runs on a nonsense window (DB-5).
 *
 * The clamp/preset/window math is pure and unit-tested with no database (design Testing
 * Strategy: "Pure Jest tests cover SD boundaries, invalid ranges …").
 */

import { REPORTE_VALIDACION, ReporteDomainError } from "./errors";
import { rangoFechasAUTC } from "./zona-horaria";
import {
  normalizarPagina,
  normalizarTamanoPagina,
} from "@/shared/domain/pagination";
import { PAGINA_MAXIMA } from "@/lib/paginacion";

/**
 * A full-calendar-period preset (DB-5 "date filters MUST support both full calendar
 * periods (day/week/month presets) AND arbitrary SD-date ranges"). Resolved against a
 * `now` into a `[desde, hasta]` SD calendar-date pair by {@link presetARango}.
 */
export const PRESETS_PERIODICO = ["HOY", "SEMANA", "MES", "ANIO"] as const;
export type PresetPeriodico = (typeof PRESETS_PERIODICO)[number];

const PRESETS = new Set<string>(PRESETS_PERIODICO);

/** True when `valor` is one of the accepted period presets. */
export function esPresetPeriodico(valor: unknown): valor is PresetPeriodico {
  return typeof valor === "string" && PRESETS.has(valor);
}

/** A normalised, DB-ready filter. Optional facets are `undefined` when unset (ANDed by
 *  the repository — DB-5 "filters empresa + sucursal + date range MUST be combinable
 *  with AND"). `desde`/`hasta` are already UTC instants produced by the SD conversion. */
export interface ReporteFiltro {
  /** UTC instant = start of the requested Santo-Domingo day (inclusive). */
  readonly desde?: Date;
  /** UTC instant = end of the requested Santo-Domingo day (inclusive). */
  readonly hasta?: Date;
  /** Optional branch narrowing (a plain `WHERE sucursalId`), never a tenant anchor. */
  readonly sucursalId?: number;
  /** 1-based page index, always ≥ 1. */
  readonly page: number;
  /** Rows per page, always in `[1, TAMANO_PAGINA_MAXIMO]`. */
  readonly pageSize: number;
}

/** Raw, transport-shaped input (as parsed by the HTTP/Zod layer) before normalisation. */
export interface ReporteFiltroEntrada {
  readonly desde?: string | null;
  readonly hasta?: string | null;
  /** Optional calendar-period preset; resolves to desde/hasta when they are absent. */
  readonly preset?: string | null;
  readonly sucursalId?: number | null;
  readonly page?: number | null;
  readonly pageSize?: number | null;
}

/** Positive-integer locator id, or `undefined`; anything else is transport-invalid. */
function normalizarId(
  valor: number | null | undefined,
  campo: "sucursalId",
): number | undefined {
  if (valor === undefined || valor === null) return undefined;
  if (!Number.isInteger(valor) || valor < 1) {
    throw new ReporteDomainError(REPORTE_VALIDACION, { campo });
  }
  return valor;
}

/** Longest window (calendar days, both ends included) a CSV export may cover (audit PR-7 S4). */
export const MAX_DIAS_EXPORTACION = 366;

const MS_POR_DIA = 86_400_000;

/**
 * True when the filter carries BOTH `desde` and `hasta` and the window spans at most
 * {@link MAX_DIAS_EXPORTACION} calendar days. `hasta` is the END of its SD day, so the
 * inclusive day count is the ceiling of the distance in days (a one-day window is 1).
 */
export function rangoExportacionValido(filtro: ReporteFiltro): boolean {
  if (filtro.desde === undefined || filtro.hasta === undefined) return false;
  const dias = Math.ceil((filtro.hasta.getTime() - filtro.desde.getTime()) / MS_POR_DIA);
  return dias <= MAX_DIAS_EXPORTACION;
}

/** A bare SD calendar date `YYYY-MM-DD` (validated downstream by the seam). */
const RE_DX_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Pad a month (1-12) or day (1-31) to two digits. */
function dos(v: number): string {
  return String(v).padStart(2, "0");
}

/**
 * Resolve a full-calendar-period preset to a `[desde, hasta]` SD calendar-date pair
 * (inclusive), computed on the Santo-Domingo calendar day of `now` (never raw UTC).
 * Week is Monday-anchored (ISO); month/year use the natural SD boundaries. DB-5.
 */
export function presetARango(
  preset: PresetPeriodico,
  now: Date,
): { desde: string; hasta: string } {
  // SD wall-clock parts of the injected instant, via the reused conversion path by
  // asking the Intl seam for the SD calendar date, then reading Y/M/D numerically.
  const sd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const parte = (t: Intl.DateTimeFormatPartTypes): number => {
    const p = sd.find((x) => x.type === t);
    return p ? Number(p.value) : 0;
  };
  const y = parte("year");
  const m = parte("month");
  const d = parte("day");
  const iso = (yy: number, mm: number, dd: number): string =>
    `${yy}-${dos(mm)}-${dos(dd)}`;

  switch (preset) {
    case "HOY":
      return { desde: iso(y, m, d), hasta: iso(y, m, d) };
    case "MES":
      return { desde: iso(y, m, 1), hasta: iso(y, m, diasDelMes(y, m)) };
    case "ANIO":
      return { desde: iso(y, 1, 1), hasta: iso(y, 12, 31) };
    case "SEMANA": {
      // ISO weekday (Mon=1..Sun=7) derived from a UTC calendar of the SD Y/M/D (date
      // math on whole days, no hour arithmetic): getUTCDay Sun=0..Sat=6.
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const offsetLunes = (dow + 6) % 7; // days since Monday
      const lunes = new Date(Date.UTC(y, m - 1, d - offsetLunes));
      const domingo = new Date(Date.UTC(y, m - 1, d - offsetLunes + 6));
      return {
        desde: iso(lunes.getUTCFullYear(), lunes.getUTCMonth() + 1, lunes.getUTCDate()),
        hasta: iso(
          domingo.getUTCFullYear(),
          domingo.getUTCMonth() + 1,
          domingo.getUTCDate(),
        ),
      };
    }
  }
}

/** Days in an SD month (natural month lengths; leap years via the Date calendar). */
function diasDelMes(y: number, m: number): number {
  // Day 0 of the next month = last day of this month. Whole-calendar day arithmetic.
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Trim a raw transport date to a bare SD calendar string, or `undefined` when blank. */
function normalizarFechaCruda(
  valor: string | null | undefined,
): string | undefined {
  return typeof valor === "string" && valor.trim() !== ""
    ? valor.trim()
    : undefined;
}

/**
 * Resolve the requested `desde`/`hasta` pair when a full-period `preset` applies
 * (used only while both ends are absent), and validate the preset token itself.
 * A blank preset is "not provided"; a non-blank unknown token throws
 * `REPORTE_VALIDACION` on the `preset` field regardless of whether explicit
 * dates are present — the exact precedence {@link resolverRangoSD} relies on.
 */
function resolverPresetFechas(
  entrada: ReporteFiltroEntrada,
  now: Date,
  desde: string | undefined,
  hasta: string | undefined,
): { desde: string | undefined; hasta: string | undefined } {
  const preset =
    typeof entrada.preset === "string" && entrada.preset.trim() !== ""
      ? entrada.preset.trim().toUpperCase()
      : undefined;

  if (desde === undefined && hasta === undefined && preset !== undefined) {
    if (!esPresetPeriodico(preset)) {
      throw new ReporteDomainError(REPORTE_VALIDACION, { campo: "preset" });
    }
    return presetARango(preset, now);
  }
  if (preset !== undefined && !esPresetPeriodico(preset)) {
    throw new ReporteDomainError(REPORTE_VALIDACION, { campo: "preset" });
  }
  return { desde, hasta };
}

/**
 * Validate an already-resolved SD window: reject a shape-violating non-empty
 * date and a `desde > hasta` inversion, both BEFORE the UTC seam runs. Blank
 * ends are "not provided" and skipped. Throws `REPORTE_VALIDACION` carrying the
 * offending field, in the original desde → hasta → rango precedence.
 */
function validarRangoPersonalizado(
  desde: string | undefined,
  hasta: string | undefined,
): void {
  if (desde !== undefined && !RE_DX_FECHA.test(desde)) {
    throw new ReporteDomainError(REPORTE_VALIDACION, { campo: "desde" });
  }
  if (hasta !== undefined && !RE_DX_FECHA.test(hasta)) {
    throw new ReporteDomainError(REPORTE_VALIDACION, { campo: "hasta" });
  }
  // A bare-lexicographic `desde > hasta` comparison is calendar-correct for
  // `YYYY-MM-DD` (ISO-like ordering), so a nonsense window is refused without
  // a DB (DB-5).
  if (desde !== undefined && hasta !== undefined && desde > hasta) {
    throw new ReporteDomainError(REPORTE_VALIDACION, { campo: "rango" });
  }
}

/**
 * Resolve the SD date window from either explicit `desde`/`hasta` or a full-period preset
 * (used only when both ends are absent), validate the `YYYY-MM-DD` wire shape, reject a
 * `desde > hasta` inversion, then convert to inclusive UTC bounds through the reused
 * {@link rangoFechasAUTC} seam. Pure in `(entrada, now)` — a blank value is "not provided",
 * NOT an invalid one; only a non-empty malformed date, an unknown preset, or an inversion
 * throws {@link ReporteDomainError}`(REPORTE_VALIDACION)` so the caller fails BEFORE a query.
 *
 * The preset resolution ({@link resolverPresetFechas}) and the custom-window validation
 * ({@link validarRangoPersonalizado}) are split into pure helpers so the observable
 * order — parse, resolve preset, then validate shape/inversion — and the error
 * precedence stay identical while each function stays within the complexity ceiling.
 */
export function resolverRangoSD(
  entrada: ReporteFiltroEntrada,
  now: Date,
): { desde?: Date; hasta?: Date } {
  const desde = normalizarFechaCruda(entrada.desde);
  const hasta = normalizarFechaCruda(entrada.hasta);

  const rango = resolverPresetFechas(entrada, now, desde, hasta);
  validarRangoPersonalizado(rango.desde, rango.hasta);

  return rangoFechasAUTC({ desde: rango.desde, hasta: rango.hasta });
}

/**
 * Normalise a raw consultation request into a DB-ready {@link ReporteFiltro}: page ≥ 1,
 * pageSize clamped to `[1,100]` (500 → 100, DB-5) through the SHARED pagination contract
 * (`@/shared/domain/pagination`; the local copies were absorbed there, R-QC-07), `sucursalId` validated, and the SD date
 * window resolved via the pure {@link resolverRangoSD} (explicit `desde`/`hasta`, or a
 * preset when both are absent). Throws {@link ReporteDomainError}`(REPORTE_VALIDACION)` on
 * any transport violation so the use case can fail BEFORE running a query.
 */
export function normalizarFiltro(
  entrada: ReporteFiltroEntrada,
  now: Date = new Date(),
): ReporteFiltro {
  const filtro: {
    desde?: Date;
    hasta?: Date;
    sucursalId?: number;
    page: number;
    pageSize: number;
  } = {
    page: normalizarPagina(entrada.page),
    pageSize: normalizarTamanoPagina(entrada.pageSize),
  };

  // Audit PR-7 S6: a page above the shared ceiling is transport-invalid before
  // any query — a huge page number is an arbitrarily deep `OFFSET` scan.
  if (filtro.page > PAGINA_MAXIMA) {
    throw new ReporteDomainError(REPORTE_VALIDACION, { campo: "page" });
  }

  const sucursalId = normalizarId(entrada.sucursalId, "sucursalId");
  if (sucursalId !== undefined) filtro.sucursalId = sucursalId;

  const rango = resolverRangoSD(entrada, now);
  if (rango.desde !== undefined) filtro.desde = rango.desde;
  if (rango.hasta !== undefined) filtro.hasta = rango.hasta;

  return filtro;
}
