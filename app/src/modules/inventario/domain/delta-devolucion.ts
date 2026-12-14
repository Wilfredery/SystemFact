/**
 * Inventario domain — signed stock delta of ONE returned line (B04 credit note).
 *
 * odd/tasks/stock-refund-fixes.md, S1/S2 (owner decision 2026-12-13): a damaged
 * unit is disposed on the PHYSICAL return — it left the shelf the moment it was
 * taken back — so the credit note must never debit the branch balance a second
 * time. The pre-fix behaviour did exactly that (a negative `SALIDA_MERMA` with a
 * hard shortage block), which produced a phantom loss: returning 4 damaged units
 * out of 10 sold left the ledger 4 units short of the physical truth, and the
 * same return was rejected outright when the shelf was already empty.
 *
 * This is PURE arithmetic shared by BOTH call sites — the `crearDevolucion`
 * preflight (simulated balance) and `registrarDevolucionEnTx` (the real write) —
 * so the two can never disagree: they derive every guard from the SIGN of the
 * returned delta (`> 0` → the `Decimal(12,3)` ceiling, `= 0` → neither guard).
 *
 * ADR-013 domain purity: no Prisma/Next/React import. The local union is
 * structurally identical to the generated Prisma `TipoReposicion` and to the
 * devolucion module's frozen `TIPO_REPOSICION` (both are string-literal unions),
 * so the callers bind to it without a runtime or domain→domain cycle.
 */

import { Decimal } from "decimal.js";
import { CANTIDAD_INVALIDA, InventarioDomainError } from "./errors";

/** Reposicion class of ONE returned line (mirrors the frozen enum). */
export type TipoReposicionDevolucion = "VENDIBLE" | "DANADO";

/**
 * Signed stock delta of ONE returned line: VENDIBLE -> +cantidad (restock),
 * DANADO -> 0 (the unit was already disposed on the physical return; a second
 * debit is a phantom loss). `cantidad` is the positive Decimal(12,3) magnitude.
 *
 * @throws InventarioDomainError(CANTIDAD_INVALIDA) when cantidad <= 0
 */
export function calcularDeltaDevolucion(
  tipoReposicion: TipoReposicionDevolucion,
  cantidad: Decimal,
): Decimal {
  if (cantidad.lessThanOrEqualTo(0)) {
    throw new InventarioDomainError(CANTIDAD_INVALIDA, {
      tipoReposicion,
      cantidad: cantidad.toFixed(3),
    });
  }
  // DANADO leaves the balance untouched: the loss already happened physically.
  return tipoReposicion === "DANADO" ? new Decimal(0) : cantidad;
}
