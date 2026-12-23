/**
 * Read-time validity of the public invoice link (factura-pdf-qr S6).
 * Pure and fail-closed: `ahora` is passed in (the caller supplies the DB clock);
 * the result carries NO reason (no oracle).
 */

import type { EstadoDocumento } from "./recibo80";

/** S2 owner decision (2026-12-23): the link lives 30 days from emission. */
export const DIAS_VIGENCIA_ENLACE = 30;

const MS_POR_DIA = 24 * 60 * 60 * 1000;

export interface EntradaValidezEnlace {
  readonly fechaEmision: Date;
  readonly ahora: Date;
  readonly estadoFactura: EstadoDocumento;
  readonly empresaActiva: boolean;
  readonly clienteAnonimizado: boolean;
  readonly revocadoPorAdmin: boolean;
}

export function evaluarValidezEnlace(
  entrada: EntradaValidezEnlace,
): { readonly valido: boolean } {
  const emision = entrada.fechaEmision.getTime();
  const ahora = entrada.ahora.getTime();
  if (!Number.isFinite(emision) || !Number.isFinite(ahora)) return { valido: false };
  if (ahora < emision) return { valido: false };
  if (ahora > emision + DIAS_VIGENCIA_ENLACE * MS_POR_DIA) return { valido: false };
  if (entrada.estadoFactura !== "VIGENTE") return { valido: false };
  if (entrada.empresaActiva !== true) return { valido: false };
  if (entrada.clienteAnonimizado !== false) return { valido: false };
  if (entrada.revocadoPorAdmin !== false) return { valido: false };
  return { valido: true };
}
