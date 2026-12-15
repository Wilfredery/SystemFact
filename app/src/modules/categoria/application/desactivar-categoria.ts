import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  CATEGORIA_NO_ENCONTRADA,
  CATEGORIA_YA_INACTIVA,
  CATEGORIA_TIENE_PRODUCTOS,
  messageFor,
  type CategoriaErrorCode,
} from "../domain/errors";
import type { CategoriaResult } from "../domain/categoria";
import {
  bloquearCategoriaEnTx,
  categoriaByIdEnEmpresa,
  tieneProductosActivos,
  desactivarCategoriaEnTx,
  registrarAuditCategoriaEnTx,
} from "../infrastructure/categoria-repository";

export interface DesactivarCategoriaInput {
  readonly id: number;
}

export type DesactivarCategoriaOutput = {
  readonly id: number;
  readonly nombre: string;
};

export type DesactivarCategoriaResult = CategoriaResult<DesactivarCategoriaOutput>;

function buildError(
  code: CategoriaErrorCode,
): { ok: false; code: CategoriaErrorCode; message: string } {
  return { ok: false, code, message: messageFor(code) };
}

/**
 * CAT-005: guarded soft deactivation — the row is never deleted. Blocked only
 * by active products (explicit business guard, never Prisma P2003), idempotent
 * against concurrent deactivations, and the partial unique index releases the
 * name for reuse afterwards. Order guarantees zero mutation on failure:
 *   0. row lock (`FOR UPDATE`) BEFORE the load and the product probe
 *      (run-5 F-bdcb13f91a): product creation/update holds `FOR SHARE` on the
 *      category while it validates an active category, so the two serialize —
 *      the probe sees the committed product, or the creator sees `activa=false`;
 *   1. tenant row load (foreign id → CATEGORIA_NO_ENCONTRADA);
 *   2. already-inactive is idempotent (CATEGORIA_YA_INACTIVA);
 *   3. active-product guard (CATEGORIA_TIENE_PRODUCTOS);
 *   4. idempotent write (`activa=true` in the WHERE) + audit in the same tx.
 * Admin-only authorization is enforced at the action layer; this use case keeps
 * every read/write tenant-scoped.
 */
export async function desactivarCategoria(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: DesactivarCategoriaInput,
): Promise<DesactivarCategoriaResult> {
  if (!(await bloquearCategoriaEnTx(tx, ctx.empresaId, input.id))) {
    return buildError(CATEGORIA_NO_ENCONTRADA);
  }

  const actual = await categoriaByIdEnEmpresa(tx, ctx.empresaId, input.id);
  if (actual === null) {
    return buildError(CATEGORIA_NO_ENCONTRADA);
  }
  if (!actual.activa) {
    return buildError(CATEGORIA_YA_INACTIVA);
  }

  const enUso = await tieneProductosActivos(tx, ctx.empresaId, input.id);
  if (enUso) {
    return buildError(CATEGORIA_TIENE_PRODUCTOS);
  }

  const { deactivated } = await desactivarCategoriaEnTx(
    tx,
    ctx.empresaId,
    input.id,
  );
  if (!deactivated) {
    // Lost a race against a concurrent deactivation: same user-visible state.
    return buildError(CATEGORIA_YA_INACTIVA);
  }

  // CANCELAR is the frozen-enum closest to "retire without destruction"
  // (design D2: no enum extension, no migration); motivo keeps it traceable.
  await registrarAuditCategoriaEnTx(
    tx,
    ctx,
    "CANCELAR",
    input.id,
    { activa: true },
    { activa: false },
    "categoria.desactivada",
  );

  return { ok: true, data: { id: input.id, nombre: actual.nombre } };
}
