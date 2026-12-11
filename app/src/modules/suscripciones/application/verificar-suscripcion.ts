/**
 * Subscription write gate (odd/tasks/billing-feature.md v4 D4, PR3).
 *
 * `verificarSuscripcionVigenteEnTx` is the enforcement use case behind the single choke
 * point `withTenantTransaction(..., { suscripcion: "verificar" })`: it runs INSIDE the
 * caller's transaction, after the RLS GUCs are pinned, and THROWS before the callback
 * runs when the company's access is expired, so nothing of the write survives.
 *
 * Invariants (D4 / S-gate / S-dormant / S-derive):
 *   - DORMANT while FECHA_INICIO_FACTURACION is unset: never blocks, zero behavior change.
 *   - DERIVED from the open row's dates (`derivarEstadoSuscripcion`), never from the
 *     stored estado.
 *   - Fail-CLOSED once activated: a missing / unparsable open row blocks (a provisioning
 *     bug must never hand out free writes). A read failure aborts the transaction, which
 *     is the same closed outcome.
 *   - ONE stable code: `SUSCRIPCION_VENCIDA`.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { leerEstadoSuscripcionEnTx } from "./estado-suscripcion-en-tx";

/** The single stable code every blocked write reports (never ad-hoc strings). */
export const CODIGO_SUSCRIPCION_VENCIDA = "SUSCRIPCION_VENCIDA";

/** Spanish, user-facing: shown as-is by the blocked write's error surface. */
export const MENSAJE_SUSCRIPCION_VENCIDA =
  "Tu suscripción está vencida. Renueva tu plan en la pantalla Suscripción para volver a registrar movimientos.";

/**
 * Typed, throw-on-reject gate error. Carries the stable code and the user message, and
 * never embeds Prisma internals or stack traces (AGENTS.md Errors). Thrown inside the
 * tenant transaction so the whole write rolls back.
 */
export class SuscripcionVencidaError extends Error {
  readonly code = CODIGO_SUSCRIPCION_VENCIDA;

  constructor(message: string = MENSAJE_SUSCRIPCION_VENCIDA) {
    super(message);
    this.name = "SuscripcionVencidaError";
  }
}

/**
 * Throws {@link SuscripcionVencidaError} when the company's access is expired.
 *
 * @param ahora injected clock (tests pin the boundary); defaults to `new Date()`.
 */
export async function verificarSuscripcionVigenteEnTx(
  tx: PrismaTx,
  empresaId: number,
  ahora: Date = new Date(),
): Promise<void> {
  const estado = await leerEstadoSuscripcionEnTx(tx, empresaId, ahora);
  if (estado.bloqueada) {
    throw new SuscripcionVencidaError();
  }
}
