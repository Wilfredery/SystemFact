import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { PAGINA_MAXIMA } from "@/lib/paginacion";
import {
  VALIDATION_ERROR,
  messageFor,
  type CompraErrorCode,
} from "../domain/errors";
import type {
  CompraResult,
  EstadoCompraCore,
  TipoCompra,
} from "../domain/compra";
import {
  contarComprasEnTx,
  listarComprasEnTx,
  type CompraListRow,
} from "../infrastructure/compra-repository";

/**
 * Filters are optional and AND-combined (screens plan Step 6, S7): the list is
 * the same tenant-scoped page, narrowed by state, purchase type or a supplier
 * name search.
 */
export interface ListarComprasInput {
  readonly page: number;
  readonly limit: number;
  readonly estado?: EstadoCompraCore;
  readonly tipoCompra?: TipoCompra;
  readonly proveedorBusqueda?: string;
}

export interface ListarComprasOutput {
  readonly items: readonly CompraListRow[];
  readonly total: number;
  readonly page: number;
}

export type ListarComprasResult = CompraResult<ListarComprasOutput>;

/** Default page size and hard upper bound (19-directivas §Performance). */
const PAGE_DEFECTO = 25;
const LIMITE_MAXIMO = 100;

/**
 * Tenant-scoped, paginated purchase listing with a deterministic order (fecha
 * desc, id desc). Bounds are enforced HERE (not just in zod): page between 1
 * and PAGINA_MAXIMA, limit between 1 and 100 (a larger value is rejected, never
 * silently clamped), so no code path can issue an unbounded scan. Every query
 * pins `empresaId`.
 */
export async function listarCompras(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: ListarComprasInput,
): Promise<ListarComprasResult> {
  const page =
    Number.isInteger(input.page) && input.page >= 1 && input.page <= PAGINA_MAXIMA
      ? input.page
      : 0;
  const limit =
    Number.isInteger(input.limit) &&
    input.limit >= 1 &&
    input.limit <= LIMITE_MAXIMO
      ? input.limit
      : 0;

  if (page === 0 || limit === 0) {
    return {
      ok: false,
      code: VALIDATION_ERROR as CompraErrorCode,
      message: messageFor(VALIDATION_ERROR),
    };
  }

  // Only the filters actually given travel down, so an absent filter never
  // becomes a `where` clause, and the page and the count share ONE query shape.
  const query = {
    page,
    limit,
    ...(input.estado === undefined ? {} : { estado: input.estado }),
    ...(input.tipoCompra === undefined ? {} : { tipoCompra: input.tipoCompra }),
    ...(input.proveedorBusqueda === undefined
      ? {}
      : { proveedorBusqueda: input.proveedorBusqueda }),
  };

  const [items, total] = await Promise.all([
    listarComprasEnTx(tx, ctx, query),
    contarComprasEnTx(tx, ctx, query),
  ]);

  return { ok: true, data: { items, total, page } };
}

// Re-export the default so callers (and the zod schema) share one constant.
export { PAGE_DEFECTO, LIMITE_MAXIMO };
