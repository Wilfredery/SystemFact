/**
 * Small display formatters for the subscription screens (billing PR2). SD-calendar date
 * display and the platform money wording (the plan prices live in the versioned legal
 * text; these helpers only format what the screens already received).
 */

import { toZonedTime } from "date-fns-tz";
import { TZ_SERVICIO } from "@/modules/suscripciones/domain/fechas-suscripcion";

/** ISO instant or date -> 'dd/mm/yyyy' shown on the SD calendar. */
export function formatearFechaSd(instante: string | Date): string {
  const fecha = toZonedTime(new Date(instante), TZ_SERVICIO);
  const dd = String(fecha.getDate()).padStart(2, "0");
  const mm = String(fecha.getMonth() + 1).padStart(2, "0");
  const yyyy = fecha.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/** `yyyy-MM-dd` -> 'dd/mm/yyyy' (the platform FECHA parameters are SD calendar dates). */
export function formatearFechaParametro(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso;
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}
