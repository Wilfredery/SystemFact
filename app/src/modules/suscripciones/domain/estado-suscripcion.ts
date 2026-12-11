import { formatInTimeZone, toZonedTime } from "date-fns-tz";
import { TZ_SERVICIO } from "./fechas-suscripcion";

/**
 * Derived tenant-facing subscription state (odd/tasks/billing-feature.md v4 D4/D5).
 *
 * NEVER reads the stored ledger estado as a truth flag: expiry is computed from the open
 * row's exclusive next-midnight instants against `ahora` (ADR-017 derive principle). The
 * gate is DORMANT while the owner has not set FECHA_INICIO_FACTURACION. Pure domain: the
 * caller supplies the rows (repository) and `ahora`; no DB, no Next, no Prisma.
 */

export interface SuscripcionAbiertaVista {
  readonly estado: string;
  readonly plan: string | null;
  readonly trialFin: string | null;
  readonly fin: string | null;
  /** Open cancellation request's efectivoDesde, when one exists. */
  readonly efectivoDesde: string | null;
}

export type EstadoSuscripcion =
  | {
      readonly visible: false;
      readonly bloqueada: false;
    }
  | {
      readonly visible: true;
      readonly tipo: "PRUEBA" | "ACTIVA";
      readonly plan: string | null;
      /** Whole covered days remaining before the trial/period ends (0 when expired). */
      readonly diasRestantes: number;
      readonly fin: string | null;
      readonly cancelacionEfectiva: string | null;
      readonly bloqueada: boolean;
    };

const DIA_EN_MS = 24 * 60 * 60 * 1000;

/** Whole SD calendar days between two instants (floor). */
function diasSdRestantes(desde: string | Date, hasta: string | Date): number {
  const a = toZonedTime(new Date(desde), TZ_SERVICIO).getTime();
  const b = toZonedTime(new Date(hasta), TZ_SERVICIO).getTime();
  return Math.floor((b - a) / DIA_EN_MS);
}

/** Covered calendar days remaining, counting TODAY as a full day; 0 when already past. */
function diasRestantesCubiertos(ahora: string | Date, finExclusivo: string | Date): number {
  const hoySd = formatInTimeZone(new Date(ahora), TZ_SERVICIO, "yyyy-MM-dd");
  const ultimoCubiertoSd = formatInTimeZone(
    new Date(Date.parse(new Date(finExclusivo).toISOString()) - 1),
    TZ_SERVICIO,
    "yyyy-MM-dd",
  );
  const diferencia = diasSdRestantes(hoySd, ultimoCubiertoSd);
  return Math.max(0, diferencia + 1);
}

/**
 * Derive the visible state. `fechaInicioFacturacion` null (or a non-date value) keeps the
 * gate dormant: nothing is shown and nothing is blocked — the owner activates billing
 * explicitly (FECHA_INICIO_FACTURACION, CONFIGURACION_PLATAFORMA).
 */
export function derivarEstadoSuscripcion(input: {
  readonly fechaInicioFacturacion: string | null;
  readonly abierta: SuscripcionAbiertaVista | null;
  readonly ahora: string | Date;
}): EstadoSuscripcion {
  const fechaInicio = input.fechaInicioFacturacion?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}/.test(fechaInicio)) {
    return { visible: false, bloqueada: false };
  }

  if (input.abierta === null) {
    // Activated platform without an open row: a provisioning bug — fail closed in the
    // display (the enforcement gate fail-closes the same way, PR3).
    return {
      visible: true,
      tipo: "PRUEBA",
      plan: null,
      diasRestantes: 0,
      fin: null,
      cancelacionEfectiva: null,
      bloqueada: true,
    };
  }

  const abierta = input.abierta;
  const ahora = input.ahora;

  if (abierta.estado === "ACTIVA" && abierta.fin !== null) {
    // D5 (billing PR4; Judgment Day round-1): the tenant keeps access through
    // max(fin, efectivoDesde) — the unsold notice days are honored, never charged.
    const finGobierno =
      abierta.efectivoDesde !== null &&
      Date.parse(abierta.efectivoDesde) > Date.parse(abierta.fin)
        ? abierta.efectivoDesde
        : abierta.fin;
    const expirado = Date.parse(finGobierno) <= Date.parse(new Date(ahora).toISOString());
    if (expirado) {
      return {
        visible: true,
        tipo: "ACTIVA",
        plan: abierta.plan,
        diasRestantes: 0,
        fin: finGobierno,
        cancelacionEfectiva: abierta.efectivoDesde,
        bloqueada: true,
      };
    }
    // Activa y vigente: sin aviso, salvo una cancelación programada (aviso informativo).
    if (abierta.efectivoDesde !== null) {
      return {
        visible: true,
        tipo: "ACTIVA",
        plan: abierta.plan,
        diasRestantes: diasRestantesCubiertos(ahora, finGobierno),
        fin: abierta.fin,
        cancelacionEfectiva: abierta.efectivoDesde,
        bloqueada: false,
      };
    }
    return { visible: false, bloqueada: false };
  }

  // Trial row: covered until trialFin (exclusive next-midnight); blocked the instant it
  // passes. The covered day ITSELF counts as a full day: "te quedan 4 días" on the 4th-to-
  // last covered day, 1 on the last one — today is a whole day of service.
  if (abierta.trialFin === null) {
    return {
      visible: true,
      tipo: "PRUEBA",
      plan: abierta.plan,
      diasRestantes: 0,
      fin: null,
      cancelacionEfectiva: abierta.efectivoDesde,
      bloqueada: true,
    };
  }
  const trialFin = Date.parse(abierta.trialFin);
  const ahoraMs = Date.parse(new Date(ahora).toISOString());
  // D5 (billing PR4; Judgment Day round-1): a trial cancellation is effective at
  // confirmation — "no paid period" means the lock fires AT efectivoDesde (there are no
  // unsold notice days to honor; the request already decided). Without a request the
  // trial covers through trialFin as before.
  const expirado =
    abierta.efectivoDesde !== null
      ? Date.parse(abierta.efectivoDesde) <= ahoraMs
      : trialFin <= ahoraMs;
  const diasRestantes = expirado
    ? 0
    : diasRestantesCubiertos(ahora, abierta.trialFin);
  return {
    visible: true,
    tipo: "PRUEBA",
    plan: abierta.plan,
    diasRestantes,
    fin: abierta.trialFin,
    cancelacionEfectiva: abierta.efectivoDesde,
    bloqueada: expirado,
  };
}
