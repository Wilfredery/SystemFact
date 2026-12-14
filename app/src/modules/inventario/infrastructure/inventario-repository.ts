/**
 * Inventario repository — the ONLY place in the module that touches Prisma.
 *
 * Tenant isolation strategy (frozen schema, no migration):
 *   - `INVENTARIO` has no own `empresaId`; its only tenant anchor is
 *     `sucursalId`. Every read/write therefore filters through the
 *     `sucursal.empresaId` navigation AND the current `sucursalId`, per the
 *     convention documented in `tenant/domain/tenant.ts`.
 *   - `MOVIMIENTO_INVENTARIO` is a child of a single inventory row, so it is
 *     scoped implicitly via its `inventarioId` (already tenant-checked).
 *
 * Concurrency (design "Concurrent mutation"): the manual adjustment locks the
 * exact `(sucursalId, productoId)` row with `SELECT ... FOR UPDATE`, reads the
 * authoritative quantity, applies a verified non-negative update, then appends
 * the movement + audit rows — all inside the caller's single `PrismaTx`, so the
 * whole effect commits or rolls back atomically.
 */

import {
  Prisma,
  AccionAuditoria,
  TipoMovimiento,
  TipoReposicion,
} from "@/generated/prisma/client";
import { Decimal } from "decimal.js";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";
import {
  CANTIDAD_INVALIDA,
  INVENTARIO_NO_ENCONTRADO,
  STOCK_INSUFICIENTE,
  STOCK_INSUFICIENTE_BLOQUEO,
  IDEMPOTENCIA_CONFLICTO,
  InventarioDomainError,
} from "../domain/errors";
import { calcularNuevoCostoPromedioPorValor } from "../domain/costo-promedio";
import { verificarTechoDeStock } from "../domain/inventario";
import { calcularDeltaDevolucion } from "../domain/delta-devolucion";
import type {
  InventarioStockRow,
  InventorySource,
  StockKpi,
} from "../domain/inventario";

export interface ListarInventarioQuery {
  readonly page: number;
  readonly limit: number;
}

/** Shape of the atomic manual-adjustment request handed to the repository. */
export interface AjustarStockEnTxInput {
  readonly productoId: number;
  /** Signed delta as a decimal string (negative reduces stock). */
  readonly delta: string;
  readonly motivo: string;
  readonly source: InventorySource;
  /** Idempotency key of the request, unique per inventory row (NULL for other movements). */
  readonly claveIdempotencia: string;
}

/** Authoritative before/after snapshot after a movement commits. */
export interface MovimientoAplicado {
  readonly inventoryId: number;
  readonly previousQuantity: string;
  readonly newQuantity: string;
}

/**
 * Tenant-scoped `where` for `INVENTARIO`: company via `sucursal.empresaId`
 * navigation plus the concrete branch. `MOVIMIENTO_INVENTARIO` history reuses
 * the same anchor through its `inventario` relation.
 */
export function inventarioTenantWhere(ctx: TenantCtx): Prisma.InventarioWhereInput {
  return {
    sucursalId: ctx.sucursalId,
    sucursal: { empresaId: ctx.empresaId },
  };
}

const inventarioRowSelect = {
  id: true,
  productoId: true,
  cantidad: true,
  producto: { select: { codigo: true, nombre: true, stockMinimo: true } },
} satisfies Prisma.InventarioSelect;

type InventarioRow = Prisma.InventarioGetPayload<{
  select: typeof inventarioRowSelect;
}>;

function toStockRow(row: InventarioRow): InventarioStockRow {
  return {
    inventarioId: row.id,
    productoId: row.productoId,
    codigo: row.producto.codigo,
    nombre: row.producto.nombre,
    cantidad: new Prisma.Decimal(row.cantidad).toString(),
    stockMinimo: row.producto.stockMinimo,
  };
}

/**
 * Paginated, tenant-scoped stock listing. Stable ordering: product code asc,
 * tie-broken by the inventory id so two rows with an identical code across
 * branches cannot interleave differently between pages.
 */
export async function listarInventarioEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ListarInventarioQuery,
): Promise<InventarioStockRow[]> {
  const rows = await tx.inventario.findMany({
    where: inventarioTenantWhere(ctx),
    select: inventarioRowSelect,
    orderBy: [{ producto: { codigo: "asc" } }, { id: "asc" }],
    skip: (query.page - 1) * query.limit,
    take: query.limit,
  });
  return rows.map(toStockRow);
}

/** Total rows for the branch's tenant scope, matching the listing filter. */
export async function contarInventarioEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<number> {
  return tx.inventario.count({ where: inventarioTenantWhere(ctx) });
}

/** Filters of the consulta screen (all optional; AND-combined). */
export interface ConsultaInventarioFiltros {
  readonly busqueda?: string;
  readonly categoriaId?: number;
  readonly estado?: StockKpi;
}

export interface ConsultaInventarioQuery extends ConsultaInventarioFiltros {
  readonly page: number;
  readonly limit: number;
}

export interface ConsultaInventarioRow {
  readonly productoId: number;
  readonly codigo: string;
  readonly nombre: string;
  readonly categoria: string;
  readonly unidadMedida: string;
  readonly cantidad: string;
  readonly stockMinimo: number;
}

export interface ResumenInventarioRow {
  readonly totalProductos: number;
  readonly bajoStock: number;
  readonly agotados: number;
  /** Sum of stock x costoPromedio over the branch, Decimal(12,2)-compatible string. */
  readonly valorInventario: string;
}

/**
 * One row per ACTIVE product of the company, with the stock of the caller's
 * branch (0 when the branch has no inventory row yet) and the derived stock
 * status. The status rule mirrors `classifyStockKpi` (agotado: qty <= 0;
 * bajo_stock: qty <= stockMinimo; normal otherwise); an integration test pins
 * both to the same answers. Tenant anchors: PRODUCTO.empresaId, and the
 * INVENTARIO row only counts when its branch is the caller's AND belongs to
 * the caller's company.
 */
function consultaBaseSql(ctx: TenantCtx): Prisma.Sql {
  return Prisma.sql`
    SELECT p."id" AS "productoId", p."codigo", p."nombre",
           c."id" AS "categoriaId", c."nombre" AS "categoria",
           p."unidadMedida", p."stockMinimo", p."costoPromedio",
           COALESCE(i."cantidad", 0) AS "cantidad",
           CASE
             WHEN COALESCE(i."cantidad", 0) <= 0 THEN 'agotado'
             WHEN COALESCE(i."cantidad", 0) <= p."stockMinimo" THEN 'bajo_stock'
             ELSE 'normal'
           END AS "estado"
    FROM "PRODUCTO" p
    JOIN "CATEGORIA" c ON c."id" = p."categoriaId" AND c."empresaId" = p."empresaId"
    LEFT JOIN "INVENTARIO" i
      ON i."productoId" = p."id"
     AND i."sucursalId" = ${ctx.sucursalId}
     AND EXISTS (
       SELECT 1 FROM "SUCURSAL" s
       WHERE s."id" = i."sucursalId" AND s."empresaId" = ${ctx.empresaId}
     )
    WHERE p."empresaId" = ${ctx.empresaId}
      AND p."activo" = true`;
}

/** Escapes LIKE wildcards so the search box matches text literally. */
export function escaparLike(termino: string): string {
  return termino.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function consultaFiltrosSql(filtros: ConsultaInventarioFiltros): Prisma.Sql {
  const condiciones: Prisma.Sql[] = [];
  const termino = filtros.busqueda?.trim();
  if (termino) {
    const patron = `%${escaparLike(termino)}%`;
    condiciones.push(
      Prisma.sql`("nombre" ILIKE ${patron} ESCAPE '\\' OR "codigo" ILIKE ${patron} ESCAPE '\\')`,
    );
  }
  if (filtros.categoriaId !== undefined) {
    condiciones.push(Prisma.sql`"categoriaId" = ${filtros.categoriaId}`);
  }
  if (filtros.estado !== undefined) {
    condiciones.push(Prisma.sql`"estado" = ${filtros.estado}`);
  }
  return condiciones.length === 0
    ? Prisma.empty
    : Prisma.sql`WHERE ${Prisma.join(condiciones, " AND ")}`;
}

/** Paginated product rows for the consulta screen (stable order: code, id). */
export async function consultarInventarioEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ConsultaInventarioQuery,
): Promise<ConsultaInventarioRow[]> {
  const rows = await tx.$queryRaw<
    {
      productoId: number;
      codigo: string;
      nombre: string;
      categoria: string;
      unidadMedida: string;
      cantidad: string;
      stockMinimo: number;
    }[]
  >(Prisma.sql`
    SELECT "productoId", "codigo", "nombre", "categoria", "unidadMedida",
           "cantidad"::text AS "cantidad", "stockMinimo"
    FROM (${consultaBaseSql(ctx)}) base
    ${consultaFiltrosSql(query)}
    ORDER BY "codigo" ASC, "productoId" ASC
    LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}`);
  return rows.map((row) => ({
    ...row,
    cantidad: new Prisma.Decimal(row.cantidad).toString(),
  }));
}

/** Total rows matching the same filters (pagination footer). */
export async function contarConsultaInventarioEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  filtros: ConsultaInventarioFiltros,
): Promise<number> {
  const rows = await tx.$queryRaw<{ total: number }[]>(Prisma.sql`
    SELECT COUNT(*)::int AS "total"
    FROM (${consultaBaseSql(ctx)}) base
    ${consultaFiltrosSql(filtros)}`);
  return rows[0]?.total ?? 0;
}

/** KPI cards: computed over the whole branch scope, never over the filtered page. */
export async function resumenInventarioEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<ResumenInventarioRow> {
  const rows = await tx.$queryRaw<
    {
      totalProductos: number;
      bajoStock: number;
      agotados: number;
      valorInventario: string;
    }[]
  >(Prisma.sql`
    SELECT COUNT(*)::int AS "totalProductos",
           COUNT(*) FILTER (WHERE "estado" = 'bajo_stock')::int AS "bajoStock",
           COUNT(*) FILTER (WHERE "estado" = 'agotado')::int AS "agotados",
           ROUND(COALESCE(SUM("cantidad" * "costoPromedio"), 0), 2)::text AS "valorInventario"
    FROM (${consultaBaseSql(ctx)}) base`);
  return (
    rows[0] ?? {
      totalProductos: 0,
      bajoStock: 0,
      agotados: 0,
      valorInventario: "0.00",
    }
  );
}

/** Active categories of the company for the filter selector (short list, capped). */
export async function listarCategoriasFiltroEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<{ id: number; nombre: string }[]> {
  return tx.categoria.findMany({
    where: { empresaId: ctx.empresaId, activa: true },
    select: { id: true, nombre: true },
    orderBy: [{ nombre: "asc" }, { id: "asc" }],
    take: 200,
  });
}

/**
 * Tenant-scoped single-inventory fetch by product. Returns the row id and its
 * current quantity, or `null` when no inventory exists for that product in the
 * caller's branch. Used to confirm an inventory belongs to the tenant before
 * any adjustment.
 */
export async function obtenerInventarioPorProductoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  productoId: number,
): Promise<{ inventarioId: number; cantidad: string } | null> {
  const row = await tx.inventario.findFirst({
    where: { ...inventarioTenantWhere(ctx), productoId },
    select: { id: true, cantidad: true },
  });
  if (row === null) return null;
  return { inventarioId: row.id, cantidad: new Prisma.Decimal(row.cantidad).toString() };
}

/**
 * Shared Phase-A ownership guard for every batch path: each product id must
 * belong to `ctx.empresaId` before any lock or write. ONE batched tenant-safe
 * query (R-INV-B1) returns the requested ids actually owned by the company and
 * a pure set-difference names every id missing from the ownership set — the
 * per-product `findFirst` loop (N+1) no longer exists on this path. Deny-first
 * rule unchanged: any id not provably owned throws `INVENTARIO_NO_ENCONTRADO`
 * naming it (the one-element list keeps the single-product throw context
 * `{ productoId }` byte-identical), and nothing is disclosed about the foreign
 * rows — the query only ever reads `{ id }` filtered by the caller's `empresaId`.
 * It never touches the branch GUC; the batch persists zero changes when denied.
 * Read-only with respect to the ledger — it never mutates stock, so a batch may
 * call it freely before its own lock/write phases. Only this shared read is
 * deduplicated: each batch (entrada / salida / reposición / devolución) keeps
 * its OWN skeleton and ordering; entrances vs exits are never merged (R-QC-05).
 */
async function guardarPertenenciaProductosEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  productoIds: readonly number[],
): Promise<void> {
  const idsOrdenados = [...new Set(productoIds)].sort((a, b) => a - b);
  if (idsOrdenados.length === 0) return;

  const owned = await tx.producto.findMany({
    where: { id: { in: idsOrdenados }, empresaId: ctx.empresaId },
    select: { id: true },
  });
  const idsPropios = new Set(owned.map((row) => row.id));
  const idsFaltantes = idsOrdenados.filter((id) => !idsPropios.has(id));
  if (idsFaltantes.length > 0) {
    if (idsFaltantes.length === 1) {
      throw new InventarioDomainError(INVENTARIO_NO_ENCONTRADO, {
        productoId: idsFaltantes[0],
      });
    }
    throw new InventarioDomainError(INVENTARIO_NO_ENCONTRADO, {
      productoIds: idsFaltantes,
    });
  }
}

/**
 * Append-only audit row for ANY inventory stock change, the single emit shared
 * by the three former per-path helpers. `accion` is the only variable: the
 * manual adjustment logs `AJUSTAR`, a purchase entry logs `CREAR` (a new
 * inbound), and a sale-exit / reposition / devolución logs `ACTUALIZAR`. Runs
 * inside the same transaction as the mutation, so a rolled-back change rolls
 * this back too. `entidad`/`idEntidad` are fixed to the Inventario row.
 *
 * Exported only so the AU-1 consolidation pin (registrar-sites-consolidation
 * test) can replay its payload; module call sites stay private to this file.
 */
export async function registrarAuditoriaStockEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  inventarioId: number,
  anterior: string,
  nueva: string,
  motivo: string,
  accion: AccionAuditoria,
): Promise<void> {
  await registrarEventoAuditoriaEnTx(tx, ctx, {
    accion,
    entidad: "Inventario",
    idEntidad: String(inventarioId),
    valorAnterior: anterior,
    valorNuevo: nueva,
    motivo,
  });
}

/**
 * Atomic, row-locked manual adjustment. Steps — all inside the supplied tx:
 *   1. reject a product outside the tenant (`INVENTARIO_NO_ENCONTRADO`);
 *   2. guarantee the branch's inventory row exists (upsert a zero row);
 *   3. `SELECT ... FOR UPDATE` to serialize concurrent same-row adjustments;
 *   4. compute next = current + delta and reject an exit below zero
 *      (`STOCK_INSUFICIENTE`);
 *   5. update the quantity, then append the immutable `AJUSTE` movement and the
 *      audit row.
 *
 * `costoPromedio` is never read or written here (3.4a boundary).
 *
 * @throws InventarioDomainError(STOCK_INSUFICIENTE | STOCK_MAXIMO_EXCEDIDO | INVENTARIO_NO_ENCONTRADO)
 */
export async function ajustarStockEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: AjustarStockEnTxInput,
): Promise<MovimientoAplicado> {
  await guardarPertenenciaProductosEnTx(tx, ctx, [input.productoId]);

  // Ensure the per-branch row exists before locking it; a first-time
  // adjustment on a fresh product starts from a zero quantity.
  const ensured = await tx.inventario.upsert({
    where: {
      sucursalId_productoId: {
        sucursalId: ctx.sucursalId,
        productoId: input.productoId,
      },
    },
    update: {},
    create: {
      sucursalId: ctx.sucursalId,
      productoId: input.productoId,
      cantidad: new Prisma.Decimal(0),
    },
    select: { id: true },
  });

  // Serialize on the exact row and read the authoritative current quantity.
  const locked = await tx.$queryRaw<
    { cantidad: Prisma.Decimal }[]
  >`SELECT "cantidad" FROM "INVENTARIO" WHERE "id" = ${ensured.id} FOR UPDATE`;

  if (locked.length === 0) {
    throw new InventarioDomainError(INVENTARIO_NO_ENCONTRADO, {
      inventarioId: ensured.id,
    });
  }

  const anterior = new Decimal(locked[0].cantidad.toString());
  const delta = new Decimal(input.delta);

  // Idempotency: this runs AFTER the row lock, so two concurrent requests with the
  // same key are serialized and the second one sees the first one's movement. A
  // repeat of the same request returns the first result and writes NOTHING (no
  // stock change, no second movement, no second audit row). The unique index on
  // (inventarioId, idempotencyKey) is the durable backstop.
  const previo = await tx.movimientoInventario.findUnique({
    where: {
      inventarioId_idempotencyKey: {
        inventarioId: ensured.id,
        idempotencyKey: input.claveIdempotencia,
      },
    },
    select: { cantidadMovida: true, cantidadAnterior: true, cantidadNueva: true },
  });
  if (previo !== null) {
    if (!new Decimal(previo.cantidadMovida.toString()).eq(delta)) {
      throw new InventarioDomainError(IDEMPOTENCIA_CONFLICTO, {
        inventarioId: ensured.id,
        registrada: new Decimal(previo.cantidadMovida.toString()).toString(),
        pretendida: delta.toString(),
      });
    }
    return {
      inventoryId: ensured.id,
      previousQuantity: new Decimal(previo.cantidadAnterior.toString()).toFixed(3),
      newQuantity: new Decimal(previo.cantidadNueva.toString()).toFixed(3),
    };
  }

  const nueva = anterior.plus(delta);

  // Non-negative invariant — reject the exit WITHOUT writing anything; the
  // surrounding transaction rolls back the upsert of a freshly-created row too.
  if (nueva.isNegative()) {
    throw new InventarioDomainError(STOCK_INSUFICIENTE, {
      inventarioId: ensured.id,
      disponible: anterior.toFixed(3),
      pretendida: delta.toString(),
    });
  }

  // Ceiling of the Decimal(12,3) column: reject before writing, so the user
  // gets a stable error instead of a database numeric overflow.
  verificarTechoDeStock(nueva, {
    inventarioId: ensured.id,
    disponible: anterior.toFixed(3),
    pretendida: delta.toString(),
  });

  await tx.inventario.update({
    where: { id: ensured.id },
    data: { cantidad: new Prisma.Decimal(nueva) },
  });

  await tx.movimientoInventario.create({
    data: {
      inventarioId: ensured.id,
      tipoMovimiento: TipoMovimiento.AJUSTE,
      motivo: input.motivo,
      cantidadMovida: new Prisma.Decimal(delta),
      cantidadAnterior: new Prisma.Decimal(anterior),
      cantidadNueva: new Prisma.Decimal(nueva),
      usuarioId: ctx.usuarioId,
      fecha: new Date(),
      idempotencyKey: input.claveIdempotencia,
    },
  });

  await registrarAuditoriaStockEnTx(
    tx,
    ctx,
    ensured.id,
    anterior.toFixed(3),
    nueva.toFixed(3),
    input.motivo,
    AccionAuditoria.AJUSTAR,
  );

  return {
    inventoryId: ensured.id,
    previousQuantity: anterior.toFixed(3),
    newQuantity: nueva.toFixed(3),
  };
}

// ---------------------------------------------------------------------------
// 3.4b purchase-entry path — fase-3-4b PR-1 (inventario side realization).
// ---------------------------------------------------------------------------

/** One received purchase line for the entry batch. */
export interface EntradaCompraLinea {
  readonly productoId: number;
  /** Positive received quantity (a `Decimal(12,3)` string). */
  readonly cantidad: string;
  /** Unit cost EXCLUDING ITBIS (a `Decimal(12,2)` string), frozen at confirm. */
  readonly costoUnitarioSinItbis: string;
}

export interface RegistrarEntradasCompraInput {
  readonly compraId: number;
  readonly motivo: string;
  readonly lineas: readonly EntradaCompraLinea[];
}

/** A movement applied for one entry line, tagged with its product. */
export interface EntradaMovimientoAplicado extends MovimientoAplicado {
  readonly productoId: number;
}

/**
 * Company-wide (all-branch) stock for one product inside the tenant.
 *
 * RLS NARROWING NOTE: `PRODUCTO.costoPromedio` is a single company-wide column,
 * so the weighted-average DENOMINATOR must sum stock across ALL branches — but
 * the `INVENTARIO` RLS policy hides rows outside the session branch while
 * `app.current_sucursal_id` is bound. We widen the SUCURSAL GUC *transaction-
 * locally for this aggregate READ ONLY* (`set_config(..., true)`, immediately
 * restored), still anchored on the SAME `empresaId` so a cross-tenant row is
 * never visible. Every subsequent ENTRY WRITE keeps the session-branch GUC, so
 * stock is still landed only at `ctx.sucursalId` (spec: "entries target only
 * the session-authorized branch"). This read-scoping does not redirect any
 * entry to another branch; the alternative (a SECURITY DEFINER aggregate) is a
 * schema migration, which this change forbids.
 *
 * RATIFIED against the shipped RLS design: the `inventario_isolation` policy
 * (migration 20260902120000_enable_rls) deliberately allows an EMPTY sucursal
 * GUC — `COALESCE(...,'') = '' OR s.id = ...` — while always pinning
 * `app.current_empresa_id`. This transaction-local widen only enters that
 * intended all-branches-within-empresa case for a read-only aggregate and is
 * restored in `finally` before any branch-scoped write, so no unanchored
 * window exists.
 */
async function stockTotalEmpresaEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  productoId: number,
): Promise<Decimal> {
  await tx.$executeRaw`SELECT set_config('app.current_sucursal_id', '', true)`;
  try {
    const rows = await tx.$queryRaw<{ total: string | null }[]>`
      SELECT SUM(i."cantidad")::text AS total
      FROM "INVENTARIO" i
      JOIN "SUCURSAL" s ON s."id" = i."sucursalId"
      WHERE i."productoId" = ${productoId}
        AND s."empresaId" = ${ctx.empresaId}`;
    return new Decimal(rows[0]?.total ?? "0");
  } finally {
    await tx.$executeRaw`SELECT set_config('app.current_sucursal_id', ${String(ctx.sucursalId)}, true)`;
  }
}

/**
 * Lock the PRODUCTO row (`SELECT ... FOR UPDATE`, empresa-scoped) and return its
 * current `costoPromedio`. The lock serializes competing receipts of the same
 * product so the final cost equals sequential application (no lost update).
 *
 * @throws InventarioDomainError(INVENTARIO_NO_ENCONTRADO) if the product is
 *   outside the tenant (also the cross-tenant rejection for this path).
 */
async function bloquearProductoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  productoId: number,
): Promise<Decimal> {
  const rows = await tx.$queryRaw<{ costoPromedio: string }[]>`
    SELECT "costoPromedio"::text AS "costoPromedio"
    FROM "PRODUCTO"
    WHERE "id" = ${productoId} AND "empresaId" = ${ctx.empresaId}
    FOR UPDATE`;
  if (rows.length === 0) {
    throw new InventarioDomainError(INVENTARIO_NO_ENCONTRADO, { productoId });
  }
  return new Decimal(rows[0].costoPromedio);
}

/**
 * Add one positive quantity to the session branch's inventory row, append the
 * immutable `ENTRADA_COMPRA` movement (carrying `compraId`) and the audit row.
 * The branch row is guaranteed to exist (upsert a zero row) and locked with
 * `SELECT ... FOR UPDATE` before the write, mirroring the manual-adjust path.
 */
async function aplicarEntradaStockLineaEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  linea: EntradaCompraLinea,
  compraId: number,
  motivo: string,
): Promise<MovimientoAplicado> {
  const ensured = await tx.inventario.upsert({
    where: {
      sucursalId_productoId: { sucursalId: ctx.sucursalId, productoId: linea.productoId },
    },
    update: {},
    create: {
      sucursalId: ctx.sucursalId,
      productoId: linea.productoId,
      cantidad: new Prisma.Decimal(0),
    },
    select: { id: true },
  });

  const locked = await tx.$queryRaw<{ cantidad: Prisma.Decimal }[]>`
    SELECT "cantidad" FROM "INVENTARIO" WHERE "id" = ${ensured.id} FOR UPDATE`;
  if (locked.length === 0) {
    throw new InventarioDomainError(INVENTARIO_NO_ENCONTRADO, {
      inventarioId: ensured.id,
    });
  }

  const anterior = new Decimal(locked[0].cantidad.toString());
  const recibida = new Decimal(linea.cantidad);
  // An entry is always additive; only strictly positive quantities may touch
  // the ledger — a zero quantity is not a stock change and a negative line
  // would corrupt it. Checks `lessThanOrEqualTo(0)` explicitly: decimal.js
  // `isPositive()` is sign-based and returns true for zero, so `!isPositive()`
  // would NOT reject `"0.000"` (see devolucion/domain/devolucion.ts note).
  // Rejected before any write (the manual non-negative invariant never applies
  // here because entries only ever increase stock).
  if (recibida.lessThanOrEqualTo(0)) {
    throw new InventarioDomainError(CANTIDAD_INVALIDA, {
      productoId: linea.productoId,
    });
  }
  const nueva = anterior.plus(recibida);

  await tx.inventario.update({
    where: { id: ensured.id },
    data: { cantidad: new Prisma.Decimal(nueva) },
  });

  await tx.movimientoInventario.create({
    data: {
      inventarioId: ensured.id,
      tipoMovimiento: TipoMovimiento.ENTRADA_COMPRA,
      compraId,
      motivo,
      cantidadMovida: new Prisma.Decimal(recibida),
      cantidadAnterior: new Prisma.Decimal(anterior),
      cantidadNueva: new Prisma.Decimal(nueva),
      usuarioId: ctx.usuarioId,
      fecha: new Date(),
    },
  });

  await registrarAuditoriaStockEnTx(
    tx,
    ctx,
    ensured.id,
    anterior.toFixed(3),
    nueva.toFixed(3),
    motivo,
    AccionAuditoria.CREAR,
  );

  return {
    inventoryId: ensured.id,
    previousQuantity: anterior.toFixed(3),
    newQuantity: nueva.toFixed(3),
  };
}

/**
 * Atomic purchase-receipt entry for a batch of lines, all inside the caller's
 * `PrismaTx` (the surrounding `withTenantTransaction` supplies rollback). Three
 * ordered phases guarantee that a rejected line changes NOTHING:
 *
 *   A. TENANT GUARD — every distinct product must belong to `ctx.empresaId`;
 *      the first foreign product throws `INVENTARIO_NO_ENCONTRADO` before any
 *      write, so a cross-tenant batch produces zero changes.
 *   B. COST — per product in ASCENDING product-id order (deterministic, avoids
 *      cross-tx deadlock): lock `PRODUCTO` (`FOR UPDATE`), read the company-wide
 *      (all-branch) pre-receipt stock, and write ONE `costoPromedio` update per
 *      product using the aggregate received quantity + ITBIS-exclusive value
 *      (duplicate lines accumulate into a single, drift-free cost reweight).
 *   A2. CEILING — the branch quantity after the whole receipt must fit the
 *      `Decimal(12,3)` column (`STOCK_MAXIMO_EXCEDIDO`), checked per product
 *      before any cost write.
 *   C. STOCK — per original line, add the positive quantity at the session
 *      branch (row-locked), append one `ENTRADA_COMPRA` movement carrying
 *      `compraId` (before/after), and the audit row. One movement per line.
 *
 * `costoPromedio` is updated HERE and ONLY here on the purchase path; the manual
 * adjustment path (`ajustarStockEnTx`) still never touches it (3.4a boundary).
 */
export async function registrarEntradasCompraEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: RegistrarEntradasCompraInput,
): Promise<EntradaMovimientoAplicado[]> {
  if (input.lineas.length === 0) {
    return [];
  }

  // Aggregate received quantity and ITBIS-exclusive VALUE per product for the
  // single cost update; reject a negative line magnitude up front (pure check,
  // no DB touch).
  const porProducto = new Map<
    number,
    { cantidad: Decimal; valor: Decimal }
  >();
  for (const linea of input.lineas) {
    const cantidad = new Decimal(linea.cantidad);
    // lessThanOrEqualTo(0), not !isPositive(): decimal.js isPositive() is
    // sign-based and accepts zero (devolucion domain documents this gotcha).
    if (cantidad.lessThanOrEqualTo(0)) {
      throw new InventarioDomainError(CANTIDAD_INVALIDA, {
        productoId: linea.productoId,
      });
    }
    const previo =
      porProducto.get(linea.productoId) ??
      { cantidad: new Decimal(0), valor: new Decimal(0) };
    porProducto.set(linea.productoId, {
      cantidad: previo.cantidad.plus(cantidad),
      valor: previo.valor.plus(cantidad.times(new Decimal(linea.costoUnitarioSinItbis))),
    });
  }

  const idsOrdenados = [...porProducto.keys()].sort((a, b) => a - b);

  // Phase A: ownership guard for every product BEFORE any write.
  await guardarPertenenciaProductosEnTx(tx, ctx, idsOrdenados);

  // Phase A2: stock ceiling per product BEFORE the cost update, so a rejected
  // line never runs the weighted-average math. The branch rows are locked here
  // (ascending id, same order as every other batch) and stay locked to the end
  // of the transaction, so phase C sees exactly the quantities checked here.
  for (const productoId of idsOrdenados) {
    const { inventarioId, cantidad: actual } = await bloquearInventarioSucursalEnTx(
      tx,
      ctx,
      productoId,
    );
    const recibida = porProducto.get(productoId)!.cantidad;
    verificarTechoDeStock(actual.plus(recibida), {
      productoId,
      inventarioId,
      disponible: actual.toFixed(3),
      pretendida: recibida.toFixed(3),
    });
  }

  // Phase B: locked, company-wide weighted-average cost — one update per product.
  for (const productoId of idsOrdenados) {
    const cpActual = await bloquearProductoEnTx(tx, ctx, productoId);
    const stockPrevio = await stockTotalEmpresaEnTx(tx, ctx, productoId);
    const acc = porProducto.get(productoId)!;
    const nuevoCP = calcularNuevoCostoPromedioPorValor({
      stockTotalEmpresa: stockPrevio.toFixed(3),
      costoPromedio: cpActual.toFixed(2),
      cantidadRecibida: acc.cantidad.toFixed(3),
      valorRecibidoSinItbis: acc.valor.toFixed(2),
    });
    await tx.producto.update({
      where: { id: productoId },
      data: { costoPromedio: new Prisma.Decimal(nuevoCP) },
    });
  }

  // Phase C: per-line branch stock + ENTRADA_COMPRA movement + audit.
  const resultados: EntradaMovimientoAplicado[] = [];
  for (const linea of input.lineas) {
    const mov = await aplicarEntradaStockLineaEnTx(
      tx,
      ctx,
      linea,
      input.compraId,
      input.motivo,
    );
    resultados.push({ ...mov, productoId: linea.productoId });
  }
  return resultados;
}

// ---------------------------------------------------------------------------
// 5c Phase 3 — confirmed-sale exit batch and cancellation reposition batch.
// Both mirror the three-phase purchase-entry ordering (ownership guard →
// deterministic ascending-product-id row locks → per-line movement + audit)
// but operate on the session branch's INVENTARIO row directly and NEVER touch
// `costoPromedio` (exits and reposition are replenish-only; average cost is a
// purchase-path concern — inventario spec "Schema and cost boundary").
// ---------------------------------------------------------------------------

/** One sale-exit / reposition line: which product and how many units. */
export interface SalidaVentaLinea {
  readonly productoId: number;
  /** Positive magnitude (a `Decimal(12,3)` string); the sign is the port's job. */
  readonly cantidad: string;
}

export interface RegistrarSalidasVentaEnTxInput {
  readonly ventaId: number;
  /** Audit reason carried on every generated movement. */
  readonly motivo: string;
  readonly lineas: readonly SalidaVentaLinea[];
}

/** A movement applied for one exit/reposition line, tagged with its product. */
export interface SalidaMovimientoAplicado extends MovimientoAplicado {
  readonly productoId: number;
}

/**
 * Upsert the session branch's INVENTARIO row for a product (zero row if new)
 * and lock it with `SELECT ... FOR UPDATE`, returning the authoritative current
 * quantity. The lock is held to the end of the transaction, so the running
 * balance maintained by the batch is race-free against a concurrent confirm
 * touching the SAME product/branch.
 *
 * Exported so the devolucion module (task 1.3) can acquire the SAME row lock
 * as its pre-cumulative-read serialization point: the credit-note cumulative
 * cap is only race-free if the stock row is locked BEFORE the prior-NC read,
 * and re-locking in `registrarDevolucionEnTx` is a no-op inside the same
 * transaction. Lock order stays ascending-product-id everywhere, so a
 * concurrent confirm and a concurrent devolucion can never deadlock.
 */
export async function bloquearInventarioSucursalEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  productoId: number,
): Promise<{ inventarioId: number; cantidad: Decimal }> {
  // A plain Prisma upsert is find-then-insert, not atomic: when the row does
  // not exist yet, two concurrent transactions can both take the create path
  // and the loser hits `INVENTARIO_sucursalId_productoId_key` (P2002). The
  // violation aborts the loser's whole transaction (25P02), so it cannot be
  // caught and retried inside it. The atomic INSERT ... ON CONFLICT DO NOTHING
  // instead WAITS on the concurrent uncommitted insert and no-ops once the
  // winner commits, so both transactions proceed to lock the single row below.
  await tx.$executeRaw`
    INSERT INTO "INVENTARIO" ("sucursalId", "productoId", "cantidad", "updatedAt")
    VALUES (${ctx.sucursalId}, ${productoId}, ${new Prisma.Decimal(0)}, now())
    ON CONFLICT ("sucursalId", "productoId") DO NOTHING`;
  const ensuredRows = await tx.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "INVENTARIO"
    WHERE "sucursalId" = ${ctx.sucursalId} AND "productoId" = ${productoId}`;
  if (ensuredRows.length === 0) {
    throw new InventarioDomainError(INVENTARIO_NO_ENCONTRADO, {
      sucursalId: ctx.sucursalId,
      productoId,
    });
  }
  const ensured = { id: ensuredRows[0].id };

  const locked = await tx.$queryRaw<{ cantidad: Prisma.Decimal }[]>`
    SELECT "cantidad" FROM "INVENTARIO" WHERE "id" = ${ensured.id} FOR UPDATE`;
  if (locked.length === 0) {
    throw new InventarioDomainError(INVENTARIO_NO_ENCONTRADO, {
      inventarioId: ensured.id,
    });
  }
  return {
    inventarioId: ensured.id,
    cantidad: new Decimal(locked[0].cantidad.toString()),
  };
}

/** Aggregate requested quantity per product; reject a non-positive magnitude. */
function agruparDemandaPositiva(
  lineas: readonly SalidaVentaLinea[],
): Map<number, Decimal> {
  const porProducto = new Map<number, Decimal>();
  for (const l of lineas) {
    const q = new Decimal(l.cantidad);
    // lessThanOrEqualTo(0), not !isPositive(): decimal.js isPositive() is
    // sign-based and accepts zero (devolucion domain documents this gotcha).
    if (q.lessThanOrEqualTo(0)) {
      throw new InventarioDomainError(CANTIDAD_INVALIDA, { productoId: l.productoId });
    }
    porProducto.set(
      l.productoId,
      (porProducto.get(l.productoId) ?? new Decimal(0)).plus(q),
    );
  }
  return porProducto;
}

/**
 * Atomic confirmed-sale exit batch. Every effect rolls back with the caller's
 * confirm transaction (no nested transaction). Three ordered phases guarantee
 * that a shortage rejects the WHOLE batch and changes NOTHING:
 *
 *   A. TENANT GUARD — each distinct product must belong to `ctx.empresaId`; the
 *      first foreign product throws `INVENTARIO_NO_ENCONTRADO` before any lock
 *      or write, so a cross-tenant batch persists zero changes.
 *   B. HARD AVAILABILITY — per product in ASCENDING product-id order (same lock
 *      order as the entry batch, so a concurrent confirm and exit can never
 *      deadlock): upsert + `SELECT ... FOR UPDATE` the branch row and reject
 *      with `STOCK_INSUFICIENTE_BLOQUEO` {productoId, available, requested}
 *      when the aggregate requested exceeds the (now-locked) availability.
 *      Negatives are impossible by construction.
 *   C. DEBIT — per line, reduce the running balance, append ONE immutable
 *      `SALIDA_VENTA` movement carrying `ventaId` (negative delta, before/after)
 *      and the audit row. `costoPromedio` is never read or written here.
 *
 * @throws InventarioDomainError(INVENTARIO_NO_ENCONTRADO | STOCK_INSUFICIENTE_BLOQUEO | CANTIDAD_INVALIDA)
 */
export async function registrarSalidasVentaEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: RegistrarSalidasVentaEnTxInput,
): Promise<SalidaMovimientoAplicado[]> {
  if (input.lineas.length === 0) return [];

  const demanda = agruparDemandaPositiva(input.lineas);
  const idsOrdenados = [...demanda.keys()].sort((a, b) => a - b);

  // Phase A: ownership guard for every product before any lock/write.
  await guardarPertenenciaProductosEnTx(tx, ctx, idsOrdenados);

  // Phase B: lock the branch row and HARD-verify availability (throw on reject).
  const bloqueados = new Map<number, { inventarioId: number; restante: Decimal }>();
  for (const productoId of idsOrdenados) {
    const { inventarioId, cantidad } = await bloquearInventarioSucursalEnTx(
      tx,
      ctx,
      productoId,
    );
    const pedida = demanda.get(productoId)!;
    if (cantidad.lessThan(pedida)) {
      throw new InventarioDomainError(STOCK_INSUFICIENTE_BLOQUEO, {
        productoId,
        available: cantidad.toFixed(3),
        requested: pedida.toFixed(3),
      });
    }
    bloqueados.set(productoId, { inventarioId, restante: cantidad });
  }

  // Phase C: per-line debit + one SALIDA_VENTA movement + audit. Never cost.
  const resultados: SalidaMovimientoAplicado[] = [];
  for (const linea of input.lineas) {
    const estado = bloqueados.get(linea.productoId)!;
    const pedida = new Decimal(linea.cantidad);
    const anterior = estado.restante;
    const nueva = anterior.minus(pedida);
    // Belt-and-suspenders: Phase B proved the aggregate fits; a negative here
    // would be a logic defect, so block rather than persist an impossible row.
    if (nueva.isNegative()) {
      throw new InventarioDomainError(STOCK_INSUFICIENTE_BLOQUEO, {
        productoId: linea.productoId,
        available: anterior.toFixed(3),
        requested: pedida.toFixed(3),
      });
    }
    estado.restante = nueva;

    await tx.inventario.update({
      where: { id: estado.inventarioId },
      data: { cantidad: new Prisma.Decimal(nueva) },
    });
    await tx.movimientoInventario.create({
      data: {
        inventarioId: estado.inventarioId,
        ventaId: input.ventaId,
        tipoMovimiento: TipoMovimiento.SALIDA_VENTA,
        motivo: input.motivo,
        cantidadMovida: new Prisma.Decimal(pedida.negated()),
        cantidadAnterior: new Prisma.Decimal(anterior),
        cantidadNueva: new Prisma.Decimal(nueva),
        usuarioId: ctx.usuarioId,
        fecha: new Date(),
      },
    });
    await registrarAuditoriaStockEnTx(
      tx,
      ctx,
      estado.inventarioId,
      anterior.toFixed(3),
      nueva.toFixed(3),
      input.motivo,
      AccionAuditoria.ACTUALIZAR,
    );
    resultados.push({
      inventoryId: estado.inventarioId,
      previousQuantity: anterior.toFixed(3),
      newQuantity: nueva.toFixed(3),
      productoId: linea.productoId,
    });
  }
  return resultados;
}

/**
 * Cancellation reposition batch — the inverse of {@link registrarSalidasVentaEnTx}
 * for a confirmed sale being cancelled. Same ownership guard and the SAME
 * ascending-product-id lock order (so a cancel can never deadlock against a
 * concurrent confirm on the same branch), but the delta is POSITIVE: stock is
 * credited and one `REPOSICION_CANCELACION` movement carrying `ventaId`
 * (before/after) is appended per line. There is no availability check — adding
 * stock cannot go negative — but the ceiling of the column is checked. Like the exit path it NEVER touches `costoPromedio`
 * (replenish only). A reposition with zero lines is a no-op.
 *
 * @throws InventarioDomainError(INVENTARIO_NO_ENCONTRADO | CANTIDAD_INVALIDA | STOCK_MAXIMO_EXCEDIDO)
 */
export async function registrarReposicionCancelacionEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: RegistrarSalidasVentaEnTxInput,
): Promise<SalidaMovimientoAplicado[]> {
  if (input.lineas.length === 0) return [];

  const acumulada = agruparDemandaPositiva(input.lineas);
  const idsOrdenados = [...acumulada.keys()].sort((a, b) => a - b);

  // Phase A: ownership guard before any lock/write.
  await guardarPertenenciaProductosEnTx(tx, ctx, idsOrdenados);

  // Phase B/C: lock each branch row (ascending), then credit + movement per line.
  const bloqueados = new Map<number, { inventarioId: number; actual: Decimal }>();
  for (const productoId of idsOrdenados) {
    const { inventarioId, cantidad } = await bloquearInventarioSucursalEnTx(
      tx,
      ctx,
      productoId,
    );
    bloqueados.set(productoId, { inventarioId, actual: cantidad });
  }

  const resultados: SalidaMovimientoAplicado[] = [];
  for (const linea of input.lineas) {
    const estado = bloqueados.get(linea.productoId)!;
    const cantidad = new Decimal(linea.cantidad);
    const anterior = estado.actual;
    const nueva = anterior.plus(cantidad);
    verificarTechoDeStock(nueva, {
      productoId: linea.productoId,
      inventarioId: estado.inventarioId,
      disponible: anterior.toFixed(3),
      pretendida: cantidad.toFixed(3),
    });
    estado.actual = nueva;

    await tx.inventario.update({
      where: { id: estado.inventarioId },
      data: { cantidad: new Prisma.Decimal(nueva) },
    });
    await tx.movimientoInventario.create({
      data: {
        inventarioId: estado.inventarioId,
        ventaId: input.ventaId,
        tipoMovimiento: TipoMovimiento.REPOSICION_CANCELACION,
        motivo: input.motivo,
        cantidadMovida: new Prisma.Decimal(cantidad),
        cantidadAnterior: new Prisma.Decimal(anterior),
        cantidadNueva: new Prisma.Decimal(nueva),
        usuarioId: ctx.usuarioId,
        fecha: new Date(),
      },
    });
    await registrarAuditoriaStockEnTx(
      tx,
      ctx,
      estado.inventarioId,
      anterior.toFixed(3),
      nueva.toFixed(3),
      input.motivo,
      AccionAuditoria.ACTUALIZAR,
    );
    resultados.push({
      inventoryId: estado.inventarioId,
      previousQuantity: anterior.toFixed(3),
      newQuantity: nueva.toFixed(3),
      productoId: linea.productoId,
    });
  }
  return resultados;
}

// ---------------------------------------------------------------------------
// fase-5d — B04 credit-note stock effect (devolucion seam, design D5).
// One movement per returned line under the SAME ascending-product-id lock
// order as the exit/entry batches: VENDIBLE restock is a positive
// ENTRADA_DEVOLUCION delta, DANADO disposal is a ZERO-NET SALIDA_MERMA delta
// (the unit already left the shelf when it came back damaged, so a second debit
// would be a phantom loss — S1 of odd/tasks/stock-refund-fixes.md).
// `notaCreditoId` links every movement to its NC; `costoPromedio` is untouched
// (replenish only). A product may appear in SEVERAL lines with MIXED
// reposicion — each line applies its own signed delta to the running balance in
// input order, and the shared pure rule keeps the caller's preflight honest.
// ---------------------------------------------------------------------------

/** One returned unit line: product, positive magnitude, disposal class. */
export interface DevolucionLineaEnTx {
  readonly productoId: number;
  /** Positive magnitude (a `Decimal(12,3)` string); the sign is the port's job. */
  readonly cantidad: string;
  /** `VENDIBLE` restocks stock; `DANADO` is a zero-net merma (never re-sold). */
  readonly tipoReposicion: TipoReposicion;
}

export interface RegistrarDevolucionEnTxInput {
  /** The NC backing this return (written to `MovimientoInventario.notaCreditoId`). */
  readonly notaCreditoId: number;
  /** Audit reason carried on every generated movement. */
  readonly motivo: string;
  readonly lineas: readonly DevolucionLineaEnTx[];
}

/** The movement each reposicion class maps to (frozen enum to frozen enum). */
const MOVIMIENTO_POR_REPOSICION: Record<TipoReposicion, TipoMovimiento> = {
  [TipoReposicion.VENDIBLE]: TipoMovimiento.ENTRADA_DEVOLUCION,
  [TipoReposicion.DANADO]: TipoMovimiento.SALIDA_MERMA,
};

/**
 * B04 credit-note stock effect — the devolucion seam. One movement per line
 * under the SAME determinism as the other batches:
 *
 *   A. TENANT GUARD — every product must belong to `ctx.empresaId`; the first
 *      foreign product throws `INVENTARIO_NO_ENCONTRADO` before any lock/write.
 *   B. LOCKS — per DISTINCT product, ascending product-id order, upsert +
 *      `SELECT ... FOR UPDATE` (identical to the exit/entry lock order, so a
 *      devolucion can never deadlock against a concurrent confirm).
 *   C. APPLY — per line, apply the SIGNED delta of the shared pure rule
 *      (`calcularDeltaDevolucion`): `VENDIBLE` credits the running balance
 *      (positive `ENTRADA_DEVOLUCION` movement, ceiling-checked) and `DANADO`
 *      writes a ZERO-NET `SALIDA_MERMA` (`cantidadMovida` 0.000, before ==
 *      after) leaving `INVENTARIO.cantidad` untouched — the unit was already
 *      disposed on the physical return, so it is never subject to the ceiling
 *      and never blocks on available stock (a sold-out shelf still accepts a
 *      damaged return). Every movement carries `notaCreditoId` + before/after,
 *      and the ACTUALIZAR audit row is written even at delta 0 (pinned
 *      decision: one movement + one audit per returned line is unconditional,
 *      and the append-only audit is the only evidence the damaged unit was
 *      received and disposed).
 *
 * Unlike the sale exit there is NO aggregate pre-check phase: mixed
 * VENDIBLE/DANADO lines for one product have no aggregate "demand", and the
 * per-line application inside the same transaction yields the same
 * all-or-nothing guarantee (a failing line rolls back prior writes).
 *
 * @throws InventarioDomainError(INVENTARIO_NO_ENCONTRADO | STOCK_MAXIMO_EXCEDIDO | CANTIDAD_INVALIDA)
 */
export async function registrarDevolucionEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: RegistrarDevolucionEnTxInput,
): Promise<SalidaMovimientoAplicado[]> {
  if (input.lineas.length === 0) return [];

  const idsOrdenados = [...new Set(input.lineas.map((l) => l.productoId))].sort(
    (a, b) => a - b,
  );

  // Phase A: ownership guard for every product before any lock/write.
  await guardarPertenenciaProductosEnTx(tx, ctx, idsOrdenados);

  // Phase B: lock each branch row (ascending).
  const bloqueados = new Map<number, { inventarioId: number; actual: Decimal }>();
  for (const productoId of idsOrdenados) {
    const { inventarioId, cantidad } = await bloquearInventarioSucursalEnTx(
      tx,
      ctx,
      productoId,
    );
    bloqueados.set(productoId, { inventarioId, actual: cantidad });
  }

  // Phase C: per-line delta + one movement + audit. Never cost.
  const resultados: SalidaMovimientoAplicado[] = [];
  for (const linea of input.lineas) {
    const estado = bloqueados.get(linea.productoId)!;
    const cantidad = new Decimal(linea.cantidad);
    const movimiento = MOVIMIENTO_POR_REPOSICION[linea.tipoReposicion];
    if (movimiento === undefined) {
      // A reposicion class outside the frozen enum is an invalid line, never a
      // valid disposal: fail before persisting an impossible movement.
      throw new InventarioDomainError(CANTIDAD_INVALIDA, {
        productoId: linea.productoId,
      });
    }

    // SIGN-GATED guards: the shared pure rule is the ONLY decision point, so
    // this write and the crear-devolucion preflight cannot disagree. A positive
    // delta (VENDIBLE) must fit the Decimal(12,3) column; a zero delta (DANADO)
    // skips BOTH guards — nothing is credited, nothing is consumed.
    const delta = calcularDeltaDevolucion(linea.tipoReposicion, cantidad);
    const anterior = estado.actual;
    const nueva = anterior.plus(delta);
    if (delta.isPositive()) {
      verificarTechoDeStock(nueva, {
        productoId: linea.productoId,
        inventarioId: estado.inventarioId,
        disponible: anterior.toFixed(3),
        pretendida: cantidad.toFixed(3),
      });
    }
    estado.actual = nueva;

    await tx.inventario.update({
      where: { id: estado.inventarioId },
      data: { cantidad: new Prisma.Decimal(nueva) },
    });
    await tx.movimientoInventario.create({
      data: {
        inventarioId: estado.inventarioId,
        notaCreditoId: input.notaCreditoId,
        tipoMovimiento: movimiento,
        motivo: input.motivo,
        cantidadMovida: new Prisma.Decimal(delta),
        cantidadAnterior: new Prisma.Decimal(anterior),
        cantidadNueva: new Prisma.Decimal(nueva),
        usuarioId: ctx.usuarioId,
        fecha: new Date(),
      },
    });
    await registrarAuditoriaStockEnTx(
      tx,
      ctx,
      estado.inventarioId,
      anterior.toFixed(3),
      nueva.toFixed(3),
      input.motivo,
      AccionAuditoria.ACTUALIZAR,
    );
    resultados.push({
      inventoryId: estado.inventarioId,
      previousQuantity: anterior.toFixed(3),
      newQuantity: nueva.toFixed(3),
      productoId: linea.productoId,
    });
  }
  return resultados;
}

/**
 * Role authorization for the inventory actions, mirroring the producto /
 * categoria / proveedor repositories (third-party copy; centralization was
 * evaluated and deferred as YAGNI). Prisma access stays here; only the boolean
 * crosses back into `http/`. The user is resolved by id + empresaId so a
 * cross-tenant id collision can never authorize a role.
 */
export async function tieneRolPermitidoEnTx(
  tx: PrismaTx,
  usuarioId: number,
  empresaId: number,
  rolesPermitidos: readonly string[],
): Promise<boolean> {
  const usuario = await tx.usuario.findUnique({
    where: { id: usuarioId, empresaId },
    select: {
      roles: { select: { rol: { select: { nombre: true } } } },
    },
  });
  if (usuario === null) return false;
  return usuario.roles.some((r) => rolesPermitidos.includes(r.rol.nombre));
}
