import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  VALIDATION_ERROR,
  messageFor,
  type CategoriaErrorCode,
} from "../domain/errors";
import type { Categoria, CategoriaResult } from "../domain/categoria";
import type { ListarCategoriasQuery } from "../infrastructure/categoria-repository";
import { PAGINA_MAXIMA } from "@/lib/paginacion";
import {
  listarCategoriasEnEmpresa,
  contarCategoriasEnEmpresa,
  registrarCategoriaListadoEnTx,
} from "../infrastructure/categoria-repository";

export interface ListarCategoriasOutput {
  readonly items: Categoria[];
  readonly total: number;
  readonly page: number;
}

export type ListarCategoriasResult = CategoriaResult<ListarCategoriasOutput>;

function buildError(
  code: CategoriaErrorCode,
): { ok: false; code: CategoriaErrorCode; message: string } {
  return { ok: false, code, message: messageFor(code) };
}

/**
 * CAT-003: explicit pagination (1–100 per page, page >= 1) and active-only
 * results by default. Pagination is validated here because the use case owns
 * its contract even when the Zod adapter enforces the same bounds; the stable
 * catalog code for both is VALIDATION_ERROR.
 */
export async function listarCategorias(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ListarCategoriasQuery,
  ahora: Date = new Date(),
): Promise<ListarCategoriasResult> {
  if (
    !Number.isInteger(query.page) ||
    query.page < 1 ||
    query.page > PAGINA_MAXIMA ||
    !Number.isInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > 100
  ) {
    return buildError(VALIDATION_ERROR);
  }

  const [items, total] = await Promise.all([
    listarCategoriasEnEmpresa(tx, ctx, query),
    contarCategoriasEnEmpresa(tx, ctx, query),
  ]);

  // One audit row per user/empresa per 60 s (audit PR-7 S5), the producto window.
  await registrarCategoriaListadoEnTx(
    tx,
    ctx,
    query.page,
    { count: items.length, total },
    ahora,
  );

  return { ok: true, data: { items, total, page: query.page } };
}
