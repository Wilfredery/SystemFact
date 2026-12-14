import {
  Prisma,
  AccionAuditoria,
  EstadoVenta,
  EstadoCompra,
} from "@/generated/prisma/client";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { Producto } from "../domain/producto";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";
import {
  CODIGO_PRODUCTO_DUPLICADO,
  ProductoDomainError,
} from "../domain/errors";

export interface CrearProductoInput {
  readonly categoriaId: number;
  /** Presentation unit (Libra, Unidad, Caja...). Optional: defaults to "". */
  readonly unidadMedida?: string;
  readonly codigo: string;
  readonly nombre: string;
  readonly descripcion?: string | null;
  readonly precioVenta: Prisma.Decimal;
  readonly itbisTasa: string;
  readonly itbisVigenteDesde: Date;
  readonly itbisVigenteHasta: Date | null;
  readonly itbisAplicaRetencionITBIS: boolean;
}

export interface ListarProductosQuery {
  readonly page: number;
  readonly limit: number;
  readonly descripcion?: string;
  readonly incluirInactivos?: boolean;
}

const productoSelect = {
  id: true,
  empresaId: true,
  categoriaId: true,
  codigo: true,
  nombre: true,
  descripcion: true,
  unidadMedida: true,
  precioVenta: true,
  margenPorcentaje: true,
  tasaItbis: true,
  itbisVigenteDesde: true,
  itbisVigenteHasta: true,
  itbisAplicaRetencionITBIS: true,
  activo: true,
} satisfies Prisma.ProductoSelect;

type ProductoRow = Prisma.ProductoGetPayload<{
  select: typeof productoSelect;
}>;

function toDomainProducto(row: ProductoRow): Producto {
  const tasaString = new Prisma.Decimal(row.tasaItbis).toString();
  // A stored rate is read as-is, even a retired one (S4: reads never crash).
  return {
    id: row.id,
    empresaId: row.empresaId,
    categoriaId: row.categoriaId,
    codigo: row.codigo,
    nombre: row.nombre,
    descripcion: row.descripcion,
    unidadMedida: row.unidadMedida,
    precioVenta: row.precioVenta,
    // Nullable Decimal(5,2): null stays null (no own margin), never coerced to 0.
    margenPorcentaje: row.margenPorcentaje,
    itbis: {
      tasa: tasaString,
      vigenteDesde: row.itbisVigenteDesde,
      vigenteHasta: row.itbisVigenteHasta,
      aplicaRetencionITBIS: row.itbisAplicaRetencionITBIS,
    },
    exento: tasaString === "0",
    activo: row.activo,
  };
}

function buildWhere(
  ctx: TenantCtx,
  query: ListarProductosQuery,
): Prisma.ProductoWhereInput {
  const where: Prisma.ProductoWhereInput = {
    empresaId: ctx.empresaId,
  };
  if (!query.incluirInactivos) {
    where.activo = true;
  }
  if (query.descripcion !== undefined && query.descripcion.trim().length > 0) {
    const term = query.descripcion.trim();
    where.OR = [
      { nombre: { contains: term, mode: "insensitive" } },
      { descripcion: { contains: term, mode: "insensitive" } },
    ];
  }
  return where;
}

/**
 * Filtered list/search read for the Productos screen (plan Step 2).
 *
 * One flat row shape (the projection the screen and the edit dialog consume)
 * plus the two paged reads and the category options. The state filter accepts
 * the screen's `estado` and, for old callers, the previous boolean
 * `incluirInactivos`; the use case normalizes one into the other, so this layer
 * only ever sees a resolved `estado`.
 */
export type EstadoProductoFiltro = "activos" | "inactivos" | "todos";

export interface ConsultarProductosQuery {
  readonly page: number;
  readonly limit: number;
  /** Matches nombre, descripcion or codigo (case-insensitive). */
  readonly busqueda?: string;
  readonly categoriaId?: number;
  /** Already resolved by the use case; omitted means "no state filter". */
  readonly estado?: EstadoProductoFiltro;
  /** Legacy switch kept for old callers (true -> estado "todos"). */
  readonly incluirInactivos?: boolean;
}

/** Flat projection row: Decimal stays Decimal here; the use case serializes it. */
export interface ProductoConsultaFila {
  readonly id: number;
  readonly codigo: string;
  readonly nombre: string;
  readonly descripcion: string | null;
  readonly categoriaId: number;
  readonly categoriaNombre: string;
  readonly unidadMedida: string;
  readonly precioVenta: Prisma.Decimal;
  readonly tasaItbis: Prisma.Decimal;
  readonly itbisVigenteDesde: Date;
  readonly itbisVigenteHasta: Date | null;
  readonly itbisAplicaRetencionITBIS: boolean;
  readonly activo: boolean;
  readonly version: number;
  readonly margenPorcentaje: Prisma.Decimal | null;
}

export interface CategoriaOpcion {
  readonly id: number;
  readonly nombre: string;
}

const productoConsultaSelect = {
  id: true,
  codigo: true,
  nombre: true,
  descripcion: true,
  categoriaId: true,
  unidadMedida: true,
  precioVenta: true,
  tasaItbis: true,
  itbisVigenteDesde: true,
  itbisVigenteHasta: true,
  itbisAplicaRetencionITBIS: true,
  activo: true,
  version: true,
  margenPorcentaje: true,
  categoria: { select: { nombre: true } },
} satisfies Prisma.ProductoSelect;

type ProductoConsultaRow = Prisma.ProductoGetPayload<{
  select: typeof productoConsultaSelect;
}>;

function toProductoConsultaFila(row: ProductoConsultaRow): ProductoConsultaFila {
  return {
    id: row.id,
    codigo: row.codigo,
    nombre: row.nombre,
    descripcion: row.descripcion,
    categoriaId: row.categoriaId,
    categoriaNombre: row.categoria.nombre,
    unidadMedida: row.unidadMedida,
    precioVenta: row.precioVenta,
    tasaItbis: row.tasaItbis,
    itbisVigenteDesde: row.itbisVigenteDesde,
    itbisVigenteHasta: row.itbisVigenteHasta,
    itbisAplicaRetencionITBIS: row.itbisAplicaRetencionITBIS,
    activo: row.activo,
    version: row.version,
    margenPorcentaje: row.margenPorcentaje,
  };
}

function buildConsultaWhere(
  ctx: TenantCtx,
  query: ConsultarProductosQuery,
): Prisma.ProductoWhereInput {
  const where: Prisma.ProductoWhereInput = { empresaId: ctx.empresaId };
  if (query.estado === "activos") where.activo = true;
  else if (query.estado === "inactivos") where.activo = false;
  if (query.categoriaId !== undefined) where.categoriaId = query.categoriaId;
  const term = query.busqueda?.trim() ?? "";
  if (term.length > 0) {
    where.OR = [
      { nombre: { contains: term, mode: "insensitive" } },
      { descripcion: { contains: term, mode: "insensitive" } },
      { codigo: { contains: term, mode: "insensitive" } },
    ];
  }
  return where;
}

/** One page of the filtered projection, ordered by codigo like the old listing. */
export async function consultarProductosEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ConsultarProductosQuery,
): Promise<ProductoConsultaFila[]> {
  const rows = await tx.producto.findMany({
    where: buildConsultaWhere(ctx, query),
    select: productoConsultaSelect,
    orderBy: { codigo: "asc" },
    skip: (query.page - 1) * query.limit,
    take: query.limit,
  });
  return rows.map(toProductoConsultaFila);
}

export async function contarConsultaProductosEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ConsultarProductosQuery,
): Promise<number> {
  return tx.producto.count({ where: buildConsultaWhere(ctx, query) });
}

/** Tenant-filtered single product with its projection and row version. */
export async function obtenerProductoDetalleEnTx(
  tx: PrismaTx,
  empresaId: number,
  id: number,
): Promise<ProductoConsultaFila | null> {
  const row = await tx.producto.findFirst({
    where: { id, empresaId },
    select: productoConsultaSelect,
  });
  return row === null ? null : toProductoConsultaFila(row);
}

/**
 * Average cost (Decimal(12,2), 0 = no cost yet) of ONE product of the company, for the suggested
 * sale price. A separate read on purpose: the list projection never selects the cost, and the
 * caller invokes this only for roles that manage products. Returns null for a missing or
 * foreign-tenant id.
 */
export async function obtenerCostoPromedioEnTx(
  tx: PrismaTx,
  empresaId: number,
  id: number,
): Promise<Prisma.Decimal | null> {
  const row = await tx.producto.findFirst({
    where: { id, empresaId },
    select: { costoPromedio: true },
  });
  return row === null ? null : row.costoPromedio;
}

/**
 * Active categories of the company, for the screen's category selector. Capped at 200 (same value
 * as the inventory category filter): it is a dropdown feed, not a list that must page.
 */
export async function listarCategoriasProductoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<CategoriaOpcion[]> {
  return tx.categoria.findMany({
    where: { empresaId: ctx.empresaId, activa: true },
    select: { id: true, nombre: true },
    orderBy: { nombre: "asc" },
    take: 200,
  });
}

export async function existeCodigoEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  codigo: string,
  excludeProductoId?: number,
): Promise<boolean> {
  const row = await tx.producto.findFirst({
    where: {
      empresaId,
      codigo,
      // On edit, the product's own row must not count as a duplicate.
      ...(excludeProductoId !== undefined
        ? { id: { not: excludeProductoId } }
        : {}),
    },
    select: { id: true },
  });
  return row !== null;
}

export interface ProductoConVersion {
  readonly producto: Producto;
  readonly version: number;
}

/**
 * Tenant-filtered single-product fetch for the edit/deactivate flows.
 * Returns the domain entity plus the row `version` (the domain entity itself
 * deliberately omits it — optimistic locking is infrastructure metadata).
 */
export async function obtenerProductoPorId(
  tx: PrismaTx,
  empresaId: number,
  id: number,
): Promise<ProductoConVersion | null> {
  const row = await tx.producto.findFirst({
    where: { id, empresaId },
    select: { ...productoSelect, version: true },
  });
  if (row === null) return null;
  return { producto: toDomainProducto(row), version: row.version };
}

export interface ActualizarProductoData {
  nombre?: string;
  unidadMedida?: string;
  descripcion?: string | null;
  precioVenta?: Prisma.Decimal;
  /** null clears the own margin; undefined leaves it untouched. */
  margenPorcentaje?: Prisma.Decimal | null;
  tasaItbis?: string;
  itbisVigenteDesde?: Date;
  itbisVigenteHasta?: Date | null;
  itbisAplicaRetencionITBIS?: boolean;
  codigo?: string;
  categoriaId?: number;
}

/**
 * Optimistic-lock partial update (REQ-PROD-011): `UPDATE ... WHERE id AND
 * empresaId AND version`. Zero affected rows means the caller's version is
 * stale → { updated: false }, mapped to CONCURRENCIA_CONFLICTO upstream.
 * `version` is incremented only by this statement, so concurrent writers
 * serialize on the row and at most one sees { updated: true }.
 */
export async function actualizarProductoEnTx(
  tx: PrismaTx,
  empresaId: number,
  id: number,
  version: number,
  data: ActualizarProductoData,
): Promise<{ updated: boolean; newVersion: number }> {
  const newVersion = version + 1;
  try {
    const result = await tx.producto.updateMany({
      // `activo: true` (audit PR-4): an inactive product is frozen, no edit lands after deactivation.
      where: { id, empresaId, version, activo: true },
      data: {
        ...data,
        // Column stores the rate as Decimal; the domain keeps it as string.
        ...(data.tasaItbis !== undefined
          ? { tasaItbis: new Prisma.Decimal(data.tasaItbis) }
          : {}),
        version: newVersion,
      },
    });
    if (result.count === 0) return { updated: false, newVersion: version };
    return { updated: true, newVersion };
  } catch (err) {
    // Same TOCTOU guard as create: the partial unique (empresaId, codigo) is
    // the real constraint; map a concurrent duplicate code to the domain error.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const target = err.meta?.target;
      const targetsCodigo =
        Array.isArray(target)
          ? target.includes("codigo")
          : String(target ?? "").includes("codigo");
      if (targetsCodigo) {
        throw new ProductoDomainError(CODIGO_PRODUCTO_DUPLICADO);
      }
    }
    throw err;
  }
}

/**
 * Soft deactivation (REQ-PROD-012): sets activo=false, never deletes.
 * `activo: true` in the WHERE makes the write idempotent — a concurrent
 * deactivation sees { deactivated: false } instead of double-firing audit.
 * The partial unique on (empresaId, codigo) releases the code automatically.
 */
export async function desactivarProductoEnTx(
  tx: PrismaTx,
  empresaId: number,
  id: number,
): Promise<{ deactivated: boolean }> {
  const result = await tx.producto.updateMany({
    where: { id, empresaId, activo: true },
    data: { activo: false, version: { increment: 1 } },
  });
  return { deactivated: result.count > 0 };
}

/**
 * Row lock on the tenant's PRODUCTO (`FOR UPDATE`), held to the end of the transaction.
 * Taken BEFORE the reference probe so a concurrent sale/purchase draft (which holds
 * `FOR KEY SHARE` on the row while it prepares its lines) serializes with the deactivation
 * (audit PR-4). Returns false when the id is not the tenant's.
 */
export async function bloquearProductoEnTx(
  tx: PrismaTx,
  empresaId: number,
  productoId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "PRODUCTO"
    WHERE "id" = ${productoId} AND "empresaId" = ${empresaId}
    FOR UPDATE`;
  return rows.length > 0;
}

/**
 * Explicit active-reference guard for deactivation (REQ-PROD-012).
 * Soft-delete is an UPDATE, so FK `onDelete: Restrict` never fires; the
 * project rule for "active reference" is any sale line under a Venta that is
 * not CANCELADA, or any purchase line under a Compra that is not CANCELADA
 * (cancelled documents have no fiscal effect per the frozen state enums).
 * Both counts stay tenant-scoped through the parent document's empresaId.
 */
export async function tieneMovimientosActivos(
  tx: PrismaTx,
  empresaId: number,
  productoId: number,
): Promise<boolean> {
  const [ventas, compras] = await Promise.all([
    tx.detalleVenta.count({
      where: {
        productoId,
        venta: { empresaId, estado: { not: EstadoVenta.CANCELADA } },
      },
    }),
    tx.detalleCompra.count({
      where: {
        productoId,
        compra: { empresaId, estado: { not: EstadoCompra.CANCELADA } },
      },
    }),
  ]);
  return ventas > 0 || compras > 0;
}

/**
 * Role-based authorization lookup for a Server Action (REQ-PROD-007).
 *
 * Prisma access is isolated here (infrastructure) so the HTTP adapter never
 * touches the ORM directly: the action supplies the active transaction and the
 * allowed role names, and only the boolean decision crosses back into `http/`.
 * The role set comes from USUARIO_ROL → ROL; an unknown user is denied.
 *
 * The lookup is scoped to the tenant: both the usuario id and the empresaId
 * must match, so a cross-tenant id collision can never authorize a role
 * (USUARIO.empresaId is 1:1 — a user belongs to exactly one company).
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

export async function crearProductoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: CrearProductoInput,
): Promise<Producto> {
  let row: ProductoRow;
  try {
    row = await tx.producto.create({
      data: {
        empresaId: ctx.empresaId,
        categoriaId: input.categoriaId,
        codigo: input.codigo,
        nombre: input.nombre,
        descripcion: input.descripcion ?? null,
        codigoBarras: "",
        unidadMedida: input.unidadMedida ?? "",
        unidadEmpaque: "",
        stockMinimo: 0,
        precioCompra: new Prisma.Decimal("0"),
        precioVenta: input.precioVenta,
        costoPromedio: new Prisma.Decimal("0"),
        tasaItbis: new Prisma.Decimal(input.itbisTasa),
        itbisVigenteDesde: input.itbisVigenteDesde,
        itbisVigenteHasta: input.itbisVigenteHasta,
        itbisAplicaRetencionITBIS: input.itbisAplicaRetencionITBIS,
        activo: true,
      },
      select: productoSelect,
    });
  } catch (err) {
    // Unique (empresaId, codigo) is the real guard against the check-then-insert
    // race; the pre-check in the application layer is only a fast path. Map the
    // constraint violation (P2002) to the domain duplicate-code error; any other
    // error is a defect and propagates untouched.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const target = err.meta?.target;
      const targetsCodigo =
        Array.isArray(target)
          ? target.includes("codigo")
          : String(target ?? "").includes("codigo");
      if (targetsCodigo) {
        throw new ProductoDomainError(CODIGO_PRODUCTO_DUPLICADO);
      }
    }
    throw err;
  }
  return toDomainProducto(row);
}

export async function contarProductos(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ListarProductosQuery,
): Promise<number> {
  return tx.producto.count({
    where: buildWhere(ctx, query),
  });
}

export async function listarProductosEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ListarProductosQuery,
): Promise<Producto[]> {
  const rows = await tx.producto.findMany({
    where: buildWhere(ctx, query),
    select: productoSelect,
    orderBy: { codigo: "asc" },
    skip: (query.page - 1) * query.limit,
    take: query.limit,
  });
  return rows.map(toDomainProducto);
}

/**
 * Append-only audit row for a created product (REQ-PROD-010).
 * Prisma access stays isolated in this infrastructure layer; the application
 * layer only orchestrates and calls this helper with the active transaction.
 */
export async function registrarProductoCreadoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  producto: Producto,
): Promise<void> {
  await registrarEventoAuditoriaEnTx(tx, ctx, {
    accion: AccionAuditoria.CREAR,
    entidad: "Producto",
    idEntidad: String(producto.id),
    valorAnterior: null,
    valorNuevo: JSON.stringify({
      codigo: producto.codigo,
      tasa: producto.itbis.tasa,
    }),
    motivo: null,
  });
}

/**
 * Append-only audit row for a product edit (REQ-PROD-014, event
 * `producto.updated`). Only the changed fields travel in old/new JSON.
 * Called inside the same transaction as the mutation: a rolled-back edit
 * rolls this row back with it.
 */
export async function registrarProductoActualizadoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  productoId: number,
  valoresAnteriores: Record<string, unknown>,
  valoresNuevos: Record<string, unknown>,
): Promise<void> {
  await registrarEventoAuditoriaEnTx(tx, ctx, {
    accion: AccionAuditoria.ACTUALIZAR,
    entidad: "Producto",
    idEntidad: String(productoId),
    valorAnterior: JSON.stringify(valoresAnteriores),
    valorNuevo: JSON.stringify(valoresNuevos),
    motivo: null,
  });
}

/**
 * Append-only audit row for a product soft-deactivation (REQ-PROD-014, event
 * `producto.deactivated`).
 *
 * DESIGN DEVIATION (documented in apply): tasks 1.7 named
 * `AccionAuditoria.ELIMINAR`, but the frozen DB enum has no such value and
 * adding one requires a migration, explicitly out of scope. `CANCELAR` is the
 * closest legal semantic (retire without destruction); the entity/ID payload
 * keeps the event distinguishable from a fiscal cancellation of a document.
 */
export async function registrarProductoDesactivadoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  productoId: number,
): Promise<void> {
  await registrarEventoAuditoriaEnTx(tx, ctx, {
    accion: AccionAuditoria.CANCELAR,
    entidad: "Producto",
    idEntidad: String(productoId),
    valorAnterior: JSON.stringify({ activo: true }),
    valorNuevo: JSON.stringify({ activo: false }),
    motivo: "producto.desactivado",
  });
}

/**
 * Append-only audit row for a product listing read (REQ-PROD-010), throttled
 * (M4, design D6): at most ONE `producto.listed` row per actor per rolling
 * 60-second window.
 *
 * The window check is a bounded `findFirst` over the existing
 * `MOVIMIENTO_AUDITORIA (empresaId, usuarioId, fechaHora, id)` composite index
 * (equality empresa+usuario+accion+entidad, range on fechaHora), comparing UTC
 * timestamptz instants — `fechaHora` is UTC per AGENTS.md, so the window is an
 * absolute-instant pair with no SD conversion. It runs INSIDE the caller's
 * listing transaction: a listing rollback aborts the audit row with it.
 *
 * When a row already exists inside the window NOTHING happens: no append, and
 * NO retro-merge (the open row is never updated or deleted — every audit row
 * is append-created only, REQ-PROD-010-C/D). The next row after a >=60s gap
 * opens a NEW window and records only its own read, whose payload
 * `{ count: total }` is the filtered total of THE read that opened the window.
 *
 * Accepted race (decided in design D6, do NOT add locking here): two parallel
 * same-actor listings may both miss the window read and each append once —
 * tolerated as one extra bounded row per race window; audit growth stays
 * ~x60 lower than one-row-per-render.
 */

/** The one-minute sliding window (ms) of REQ-PROD-010. */
export const VENTANA_PRODUCTO_LISTADO_MS = 60_000;

/**
 * The window's opening cut: rows with `fechaHora >= cut` mean "still inside
 * this listing's open window". Pure UTC-instant arithmetic (no SD calendar).
 */
export function corteVentanaProductoListado(
  ahora: Date,
  ventanaMs: number = VENTANA_PRODUCTO_LISTADO_MS,
): Date {
  return new Date(ahora.getTime() - ventanaMs);
}

export async function registrarProductoListadoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  page: number,
  total: number,
  ahora: Date = new Date(),
): Promise<void> {
  const ventanaAbierta = await tx.movimientoAuditoria.findFirst({
    where: {
      empresaId: ctx.empresaId,
      usuarioId: ctx.usuarioId,
      accion: AccionAuditoria.LEER,
      entidad: "Producto",
      fechaHora: { gte: corteVentanaProductoListado(ahora) },
    },
    orderBy: [{ fechaHora: "desc" }, { id: "desc" }],
    take: 1,
  });
  if (ventanaAbierta !== null) {
    return;
  }
  await registrarEventoAuditoriaEnTx(tx, ctx, {
    accion: AccionAuditoria.LEER,
    entidad: "Producto",
    idEntidad: String(page),
    valorAnterior: null,
    valorNuevo: JSON.stringify({ count: total }),
    motivo: null,
  });
}
