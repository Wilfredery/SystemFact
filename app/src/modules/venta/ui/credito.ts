import { Decimal } from "decimal.js";
import { CREDITO_RECHAZADO } from "../domain/errors";

/**
 * Venta UI — F2 credit display derivations (R-V19 / R-V20 / R-V27 consumer side).
 *
 * Pure, hookless, no React imports (D3/D6): every F2 credit *display* fact the
 * POS needs lives here as a testable function. This module NEVER imports the
 * cobros module at runtime — the rejection-code strings are vendored locally
 * as `as const` and a unit test pins them to `CREDITO_RECHAZO_CODES`
 * (cobros/domain/credito.ts) so the two cannot drift.
 *
 * The derivation is a MIRROR of the backend rule — never a second source of
 * truth: `esVentaCredito = !esConsumidorFinal && tipoCliente === "CREDITO"`
 * (see `leerPerfilCreditoEnTx` in cobros/infrastructure/saldo-cxc.repository.ts;
 * NOT the `creditoHabilitado` flag). Money crosses the boundary as
 * Decimal-string money (DTO contract); nothing here decides, persists, or sends.
 */

/** The sale form, derived — there is NO contado/crédito toggle anywhere. */
export type FormaVenta = "CONTADO" | "CREDITO";

/**
 * Mirror of the backend credit-sale rule for a selected client profile.
 * `null` (no client selected) is the Consumidor-Final contado default.
 */
export function derivarFormaVenta(p: {
  readonly esConsumidorFinal: boolean;
  readonly tipoCliente: string;
} | null): FormaVenta {
  if (p === null) return "CONTADO";
  return !p.esConsumidorFinal && p.tipoCliente === "CREDITO"
    ? "CREDITO"
    : "CONTADO";
}

/** Vendored copies of the cobros catalog codes (test-pinned, see module header). */
export const RECHAZO_CODIGO_CREDITO_NO_HABILITADO = "CREDITO_NO_HABILITADO";
export const RECHAZO_CODIGO_LIMITE_EXCEDIDO = "LIMITE_CREDITO_EXCEDIDO";
export const RECHAZO_CODIGO_CLIENTE_EN_MORA = "CLIENTE_EN_MORA";

/** Distinct Badge/Card treatment per rejection code (never raw-code-only copy). */
export interface SuperficieRechazoCredito {
  readonly titulo: string;
  readonly texto: string;
  readonly variante:
    | "deuda-vencida"
    | "limite-excedido"
    | "credito-no-habilitado"
    | "credito-restringido";
}

const SUPERFICIES: Record<string, SuperficieRechazoCredito> = {
  [RECHAZO_CODIGO_CLIENTE_EN_MORA]: {
    titulo: "Cliente con facturas vencidas",
    texto:
      "Las ventas a crédito se bloquean mientras el cliente mantenga facturas vencidas.",
    variante: "deuda-vencida",
  },
  [RECHAZO_CODIGO_LIMITE_EXCEDIDO]: {
    titulo: "Límite de crédito excedido",
    texto: "Esta venta excedería el límite de crédito autorizado del cliente.",
    variante: "limite-excedido",
  },
  [RECHAZO_CODIGO_CREDITO_NO_HABILITADO]: {
    titulo: "Crédito no habilitado para este cliente",
    texto:
      "Vende al contado: selecciona un cliente sin crédito o mantén Consumidor Final, que no tiene bloqueo.",
    variante: "credito-no-habilitado",
  },
  // Audit PR-3 (S2b): the ONE neutral surface a caller outside ROLES_COBROS gets
  // for a refused credit sale. It never names the reason (mora / limit / term)
  // and carries no figure — the server already collapsed every reason into this
  // single venta-owned code, so the UI has no role branch at all.
  [CREDITO_RECHAZADO]: {
    titulo: "Venta a crédito no autorizada",
    texto:
      "Tu usuario no puede confirmar ventas a crédito. Solicita a un administrador que confirme esta venta.",
    variante: "credito-restringido",
  },
} as const;

/**
 * Map a stable credit-gate rejection code to its fixed display surface, or
 * `null` for anything non-cataloged (the PosScreen error path falls back to
 * the generic `[CODE] text` banner).
 */
export function superficieRechazoCredito(
  code: string,
): SuperficieRechazoCredito | null {
  return SUPERFICIES[code] ?? null;
}

/**
 * D3/R-V22 pure vuelto math: received − total as a display reference. Decimal.js
 * only (money never a float); unparseable inputs → `SIN_DATOS` so the panel goes
 * inert mid-edit. Display-only by construction: `FALTA` NEVER blocks. As of the
 * venta-cambio-monto-recibido amendment (2026-12-21), the operator's tendered
 * amount IS captured and persisted — but in the CONFIRM dialog (per-draft,
 * pre-consume guarded), never from this panel; the composer still sends nothing.
 */
export function calcularVuelto(
  total: string,
  recibido: string,
): { estado: "SIN_DATOS" | "VUELTO" | "FALTA"; monto: string } {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(recibido.trim())) {
    return { estado: "SIN_DATOS", monto: "0.00" };
  }
  const diff = new Decimal(recibido).minus(total).toFixed(2);
  if (new Decimal(diff).isNegative()) {
    return { estado: "FALTA", monto: new Decimal(diff).abs().toFixed(2) };
  }
  return { estado: "VUELTO", monto: diff };
}
