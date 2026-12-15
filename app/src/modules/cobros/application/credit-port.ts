/**
 * Cobros application — the credit-evaluation PORT (fase-6 PR-3, R-K1/R-K2).
 *
 * This is the SINGLE window `venta` has into cobros credit decisions. Per R-K1
 * the dependency direction is strictly venta → this application port: `venta`
 * imports NO `@/generated/prisma` model, NO cobros infrastructure and NO Prisma
 * from here — it consumes the narrow `EvaluarCreditoPort` contract (a
 * `TenantCtx` + Decimal-string over the CALLER's already-open tenant
 * transaction) and a typed allow/reject result. Every balance, limit and mora
 * rule lives in cobros; venta never duplicates one (ADR-017 single source).
 *
 * The implementation reuses the canonical derived-CxC aggregate
 * (`consultarSaldoCxcEnTx`) filtered to the client for the pending projection
 * and the worst days-overdue, plus one tenant-pinned client-profile read — no
 * second balance source. It runs inside `confirmarVenta`'s transaction, so the
 * RLS GUCs are already in force. The BALANCE read runs under the company-wide
 * widen (`conSucursalAmpliadaEnTx`): credit is an EMPRESA rule — the client owes
 * the empresa across ALL branches — so the gate must see receivables and
 * payments recorded at any branch (a branch-bounded read let a client draw
 * credit in A1 while owing in A2, confirmed 2026-12-12). The widen is read-only,
 * sequential (nothing else uses the same tx while it is widened), and the
 * branch GUC is restored before any write; the profile read stays under the
 * acting GUCs (CLIENTE RLS is empresa-only).
 */

import { Decimal } from "decimal.js";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { conSucursalAmpliadaEnTx } from "@/modules/tenant/infrastructure/widen-sucursal-guc";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  evaluarReglaCredito,
  type CreditoRechazo,
  type ReglaCreditoResultado,
} from "../domain/credito";
import { diasVencidoEnSD } from "../domain/en-mora";
import {
  bloquearClienteParaCreditoEnTx,
  consultarSaldoCxcEnTx,
  leerPerfilCreditoEnTx,
} from "../infrastructure/saldo-cxc.repository";

/**
 * Re-exported so `venta` (application + http adapter) can widen its own result
 * codes to the credit rejection set by importing ONLY this application port —
 * never the cobros domain error catalog or infrastructure (R-K1, no catalog
 * coupling: the SAME stable strings the cobros catalog owns are relayed here).
 */
export type { CreditoRechazo };

/**
 * Re-exported so `venta` decides who may see a credit rejection's SPECIFICS by
 * importing ONLY this application port (R-K1) — never the cobros HTTP adapter
 * and never a duplicated role list. Its canonical source is
 * `cobros/domain/roles.ts`.
 */
export { ROLES_COBROS } from "../domain/roles";

/**
 * Re-exported so `venta` computes a CREDITO verdict's due date with the cobros
 * domain rule instead of a second implementation (R-K1 + ADR-017 single source):
 * `confirmarVenta` calls it and ships the resulting `YYYY-MM-DD` (the client's
 * payment term therefore never leaves the server).
 */
export { fechaVencimiento } from "../domain/en-mora";

/** The input the caller supplies: which client, the new sale's Decimal total, and the clock. */
export interface EvaluarCreditoInput {
  readonly clienteId: number;
  /** New sale total as a `Decimal(12,2)` string (never a float). */
  readonly totalVenta: string;
  /** "Now" the mora window is resolved against (SD). */
  readonly fecha: Date;
}

/**
 * The typed allow/reject result of the credit gate. `CONTADO` means the sale is
 * not a credit sale at all (a Consumidor Final / cash client), so venta proceeds
 * AND closes the receivable with a full-total COBRO; a `CREDITO`/`permitido:false`
 * carries a stable code venta surfaces unchanged.
 */
export type CreditResult =
  | { readonly forma: "CONTADO" }
  | { readonly forma: "CREDITO"; readonly permitido: true }
  | {
      readonly forma: "CREDITO";
      readonly permitido: false;
      readonly code: CreditoRechazo;
      readonly message: string;
    };

/** The narrow cross-module contract `venta` programs against (never the impl). */
export interface EvaluarCreditoPort {
  evaluarCreditoCliente(
    tx: PrismaTx,
    ctx: TenantCtx,
    input: EvaluarCreditoInput,
  ): Promise<CreditResult>;
}

/**
 * Cobros' implementation of {@link EvaluarCreditoPort}. Called by `confirmarVenta`
 * INSIDE its own transaction, after the hard stock preview and BEFORE the NCF
 * lock/consume so a blocked client burns no sequence number.
 */
export async function evaluarCreditoCliente(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: EvaluarCreditoInput,
): Promise<CreditResult> {
  const perfil = await leerPerfilCreditoEnTx(tx, ctx, input.clienteId);
  if (perfil === null) {
    // Unreachable in the ordered flow: confirmarVenta already resolved the client
    // in-tx before calling. A missing/foreign profile is a defect, not a business
    // state; failing loud (pre-consume) aborts the transaction with zero effects.
    throw new Error(
      `evaluarCreditoCliente: perfil de crédito inexistente para el cliente ${String(input.clienteId)}`,
    );
  }

  // Only a non-CF `CREDITO` client is gated; anything else is a contado sale.
  if (!perfil.esVentaCredito) {
    return { forma: "CONTADO" };
  }

  // Serialize per client BEFORE the balance read (credit-limit race, T5): two
  // concurrent credit confirms for the same client queue on this row lock, so the
  // later one reads the post-commit balance. The locked row also yields the
  // COMMITTED credit terms, which replace the pre-lock profile below.
  const terminos = await bloquearClienteParaCreditoEnTx(tx, ctx, input.clienteId);

  // Reuse the CANONICAL aggregate (R-K1: no second balance source) filtered to
  // this client: its Σ pending projection and its worst SD-days-overdue unpaid
  // receivable. REVERTIDO cobros are already excluded by the aggregate itself.
  // COMPANY-WIDE (the money bug of 2026-12-12): the read runs with the branch
  // GUC cleared so RLS exposes the client's receivables at EVERY branch — debt
  // AND payments (a VIGENTE A1 invoice fully paid at A2 must not refuse a
  // sale). Sequential awaits only: no other statement uses the tx while it is
  // widened, and the helper restores the acting branch GUC before the write
  // phase of `confirmarVenta` continues.
  const filas = (
    await conSucursalAmpliadaEnTx(tx, ctx, (txAmplia) =>
      consultarSaldoCxcEnTx(txAmplia, ctx),
    )
  ).filter((f) => f.clienteId === input.clienteId);

  let pendienteTotal = new Decimal(0);
  let diasEnMoraMaximo = 0;
  for (const f of filas) {
    const pendiente = new Decimal(f.saldoPendiente);
    // A non-positive row is not a debt (over-collected / settled) and never
    // offsets another one — same rule as saldo-cliente-port.ts.
    if (pendiente.greaterThan(0)) {
      pendienteTotal = pendienteTotal.plus(pendiente);
      const dias = diasVencidoEnSD({
        fechaEmision: f.fechaEmision,
        plazoCreditoDias: terminos.plazoCreditoDias,
        now: input.fecha,
      });
      if (dias > diasEnMoraMaximo) diasEnMoraMaximo = dias;
    }
  }

  const regla: ReglaCreditoResultado = evaluarReglaCredito({
    creditoHabilitado: terminos.creditoHabilitado,
    pendienteTotal: pendienteTotal.toFixed(2),
    limiteCredito: terminos.limiteCredito,
    totalVenta: input.totalVenta,
    diasEnMoraMaximo,
  });

  if (!regla.permitido) {
    return { forma: "CREDITO", permitido: false, code: regla.code, message: regla.message };
  }
  return { forma: "CREDITO", permitido: true };
}

/**
 * The port as a value. `venta` injects/consumes this typed object, never the
 * function identity, so the coupling is provably to `EvaluarCreditoPort` alone.
 */
export const evaluarCreditoPort: EvaluarCreditoPort = { evaluarCreditoCliente };
