/**
 * Cobros application — the client-balance PORT (cliente PR4, V2-7).
 *
 * The single window `cliente` has into "does this client still owe money?". The
 * answer is read from the CANONICAL derived-CxC aggregate (`consultarSaldoCxcEnTx`,
 * ADR-017): no balance formula is re-implemented here, nothing is cached, and a
 * re-run always reflects the latest committed payment. `cliente` consumes only
 * the narrow `SaldoClientePort` contract over the CALLER's already-open tenant
 * transaction (same dependency direction as `EvaluarCreditoPort`).
 *
 * Rule: a client "has a pending balance" when ANY of its VIGENTE receivables has
 * a derived balance greater than zero. An over-collected receivable (negative
 * balance) is not a debt and never offsets another one.
 */

import { Decimal } from "decimal.js";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { consultarSaldoCxcEnTx } from "../infrastructure/saldo-cxc.repository";

/** The narrow cross-module contract `cliente` programs against (never the impl). */
export interface SaldoClientePort {
  tieneSaldoPendiente(
    tx: PrismaTx,
    ctx: TenantCtx,
    clienteId: number,
  ): Promise<boolean>;
}

export async function tieneSaldoPendienteCliente(
  tx: PrismaTx,
  ctx: TenantCtx,
  clienteId: number,
): Promise<boolean> {
  const filas = await consultarSaldoCxcEnTx(tx, ctx);
  return filas.some(
    (f) =>
      f.clienteId === clienteId && new Decimal(f.saldoPendiente).greaterThan(0),
  );
}

/** The port as a value; consumers inject this object, never the function identity. */
export const saldoClientePort: SaldoClientePort = {
  tieneSaldoPendiente: tieneSaldoPendienteCliente,
};
