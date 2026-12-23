/**
 * Tenant infrastructure — EMPRESA row-lock primitives (hardening slice C3,
 * design D12/D13 of odd/tasks/hardening-slices-bc-design.md).
 *
 * The EMPRESA row is the durable company-wide serialization anchor (the global
 * lock order FACTURA → EMPRESA → INVENTARIO). Writers that have no row of
 * their own to lock yet — the FIRST TASA_ITBIS save (no config row exists) and
 * the ULTIMA_ACTIVA branch count (the SUCURSAL set is never locked) — anchor
 * here, taken BEFORE their reads so a blocked writer re-evaluates the
 * committed state.
 *
 * Two deliberately different modes (Judgment Day rounds 1-2):
 *  - `bloquearEmpresaEnTx` — `FOR UPDATE`: the full anchor, as the
 *    correlativo/return paths already take it; conflicts with every other
 *    row-lock mode.
 *  - `bloquearEmpresaNoKeyUpdateEnTx` — `FOR NO KEY UPDATE`: conflicts with
 *    itself and with `FOR UPDATE` (so concurrent deactivations and a
 *    concurrent money-path confirm serialize) but stays compatible with the
 *    `FOR KEY SHARE` locks taken by foreign-key checks, so neither the
 *    deactivation's own audit INSERT nor a concurrent user move/switch can
 *    cycle behind it. No SUCURSAL-row lock is ever taken (round-2 rejection).
 *
 * ADR-013: both live in `tenant/infrastructure`; the tenant application layer
 * imports them here, and other modules (e.g. `devolucion`) build on the shared
 * helper instead of the tenant importing another module's infrastructure.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

/**
 * Serialize on the empresa row: `SELECT ... FOR UPDATE`, held to commit.
 * A locking read passes through the empresa SELECT policy (the session GUC
 * pins the row), so it never fails on permissions; the lock itself is the
 * only effect.
 */
export async function bloquearEmpresaEnTx(tx: PrismaTx, empresaId: number): Promise<void> {
  await tx.$executeRaw`SELECT "id" FROM "EMPRESA" WHERE "id" = ${empresaId} FOR UPDATE`;
}

/**
 * Serialize deactivations with each other and with the money paths WITHOUT
 * blocking FK `FOR KEY SHARE` lookups: `SELECT ... FOR NO KEY UPDATE`.
 */
export async function bloquearEmpresaNoKeyUpdateEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<void> {
  await tx.$executeRaw`SELECT "id" FROM "EMPRESA" WHERE "id" = ${empresaId} FOR NO KEY UPDATE`;
}
