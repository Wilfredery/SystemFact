/**
 * Producto domain — the listing-audit throttle window (REQ-PROD-010, M4 design D6).
 *
 * Pure TypeScript. One source for the "one listing audit row per actor per rolling 60 s"
 * window: the producto repository re-exports it and the categoria listing reuses it
 * (audit PR-7 S5), so both listings throttle on the SAME window.
 */

/** The one-minute sliding window (ms) of REQ-PROD-010. */
export const VENTANA_PRODUCTO_LISTADO_MS = 60_000;

/**
 * The window's opening cut: rows with `fechaHora >= cut` mean "still inside
 * this listing's open window". Pure UTC-instant arithmetic (no SD calendar).
 */
export function corteVentanaProductoListado(
  ahora: Date,
  ventanaMs: number = VENTANA_PRODUCTO_LISTADO_MS,
): Date {
  return new Date(ahora.getTime() - ventanaMs);
}
