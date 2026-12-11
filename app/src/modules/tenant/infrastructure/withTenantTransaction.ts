/**
 * Tenant-scoped Prisma transaction wrapper.
 *
 * Mandatory entry point for every Server Action that touches the database.
 * Opens a Prisma transaction, sets the RLS GUCs as the FIRST statements with
 * `set_config(..., true)`, and delegates to the callback.
 *
 * Subscription gate (billing PR3, odd/tasks/billing-feature.md v4 D4): the ONE choke
 * point where a money/inventory/NCF write can be refused. `suscripcion` defaults to
 * "omitir" (zero behavior change for every existing call site); "verificar" resolves the
 * DERIVED subscription state INSIDE this same transaction, after the GUCs are pinned, and
 * throws `SuscripcionVencidaError` (code `SUSCRIPCION_VENCIDA`) BEFORE the callback runs —
 * so a blocked write leaves nothing behind. Reads stay open: every `actions*` module under
 * `src` must always pass the option explicitly, which is what the ESLint rule
 * `systemfact/suscripcion-gate-enforcement` enforces.
 *
 * Runtime prerequisites (see `tools/scripts/verify-rls.ts`):
 * - Pool mode MUST be transaction-mode (`pgbouncer=true` or Supavisor port 6543).
 * - DB role MUST NOT be BYPASSRLS and MUST NOT own tenant tables.
 * - Nested calls are rejected with {@link NestedTenantTransactionError}.
 *
 * @throws NestedTenantTransactionError on nested calls.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { prisma } from "@/lib/prisma";
import type { PrismaClient } from "@/generated/prisma/client";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { setTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { verificarSuscripcionVigenteEnTx } from "@/modules/suscripciones/application/verificar-suscripcion";

export interface WithTenantTransactionOptions {
  readonly timeoutMs?: number;
  /**
   * Subscription gate (billing PR3). "verificar" refuses money/inventory/NCF writes when
   * the company's access is expired; "omitir" (default) never checks — reads and the
   * suscripciones module itself always omit it.
   */
  readonly suscripcion?: "verificar" | "omitir";
}

export type PrismaTx = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

export class NestedTenantTransactionError extends Error {
  constructor() {
    super(
      "Nested withTenantTransaction call detected. " +
        "Prisma interactive transactions cannot nest; compose callbacks instead.",
    );
    this.name = "NestedTenantTransactionError";
  }
}

const tenantTxStore = new AsyncLocalStorage<{ readonly inTx: true }>();

export async function withTenantTransaction<T>(
  ctx: TenantCtx,
  fn: (tx: PrismaTx) => Promise<T>,
  options?: WithTenantTransactionOptions,
): Promise<T> {
  if (tenantTxStore.getStore() !== undefined) {
    throw new NestedTenantTransactionError();
  }

  return tenantTxStore.run({ inTx: true }, async () =>
    prisma.$transaction(
      async (tx) => {
        await setTenantContext(tx, ctx);
        if (options?.suscripcion === "verificar") {
          // Fail-closed: throws (code SUSCRIPCION_VENCIDA) before the callback runs.
          await verificarSuscripcionVigenteEnTx(tx as PrismaTx, ctx.empresaId);
        }
        return fn(tx as PrismaTx);
      },
      {
        timeout: options?.timeoutMs ?? 10_000,
        isolationLevel: "ReadCommitted",
      },
    ),
  );
}
