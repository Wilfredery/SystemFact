import {
  Prisma,
  AccionAuditoria,
  EstadoVenta,
} from "@/generated/prisma/client";
import { Decimal } from "decimal.js";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { conSucursalAmpliadaEnTx } from "@/modules/tenant/infrastructure/widen-sucursal-guc";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";
import {
  CONSUMIDOR_FINAL,
  type Cliente,
  type TipoCliente,
} from "../domain/cliente";
import {
  ANONIMIZADO_CAMPO,
  type PatchAnonimizacion,
} from "../domain/anonimizacion";
import {
  CLIENTE_IDENTIFICACION_DUPLICADA,
  ClienteDomainError,
} from "../domain/errors";

/**
 * Tenant-filtered Prisma repository for Cliente — a faithful port of the
 * proveedor repository (ADR-013: Prisma lives only here). Every operation is
 * scoped by `empresaId`; updates are optimistic-locked on `version`; the DB
 * partial unique on `(empresaId, identificacionFiscal WHERE activo=true)` is the
 * real duplicate guard and its P2002 maps to the stable duplicate code. Money
 * (limiteCredito) crosses as a `Decimal(12,2)`-compatible string on write and a
 * `decimal.js` Decimal on read — never a float.
 */

/**
 * The screen's estado filter. `activos` / `inactivos` / `todos`; when it is
 * absent, the legacy `incluirInactivos` boolean keeps deciding, so callers
 * written before the Clientes screen keep their behavior.
 */
export type EstadoClientesFiltro = "activos" | "inactivos" | "todos";

export interface ListarClientesQuery {
  readonly page: number;
  readonly limit: number;
  readonly buscar?: string;
  readonly incluirInactivos?: boolean;
  /** Screen estado filter; wins over `incluirInactivos` when present. */
  readonly estado?: EstadoClientesFiltro;
  /**
   * Regular operator CRUD hides the per-empresa Consumidor Final row. Default
   * false (exclude); only internal provisioning reads set it true. This is the
   * repository-level expression of "CF rows excluded from write/read paths".
   */
  readonly incluirConsumidorFinal?: boolean;
}

export interface CrearClienteData {
  readonly nombre: string;
  readonly telefono: string;
  readonly direccion: string;
  readonly identificacionFiscal: string | null;
  readonly tipoCliente: TipoCliente;
  readonly esConsumidorFinal: boolean;
  readonly creditoHabilitado: boolean;
  /** `Decimal(12,2)`-compatible string; NEVER a float. */
  readonly limiteCredito: string;
  readonly plazoCreditoDias: number;
}

// Mutable, all-optional projection of CrearClienteData for optimistic patches.
export type ActualizarClientePatch = {
  -readonly [K in keyof CrearClienteData]?: CrearClienteData[K];
};

const clienteSelect = {
  id: true,
  empresaId: true,
  nombre: true,
  telefono: true,
  direccion: true,
  identificacionFiscal: true,
  tipoCliente: true,
  esConsumidorFinal: true,
  creditoHabilitado: true,
  limiteCredito: true,
  plazoCreditoDias: true,
  activo: true,
  version: true,
} satisfies Prisma.ClienteSelect;

type ClienteRow = Prisma.ClienteGetPayload<{ select: typeof clienteSelect }>;

function toDominioCliente(row: ClienteRow): Cliente {
  return {
    id: row.id,
    empresaId: row.empresaId,
    nombre: row.nombre,
    telefono: row.telefono,
    direccion: row.direccion,
    identificacionFiscal: row.identificacionFiscal,
    tipoCliente: row.tipoCliente,
    esConsumidorFinal: row.esConsumidorFinal,
    creditoHabilitado: row.creditoHabilitado,
    // Prisma hands back a Decimal; String()-normalize then a decimal.js Decimal
    // so the pure domain never sees a raw driver type and never a float.
    limiteCredito: new Decimal(String(row.limiteCredito)),
    plazoCreditoDias: row.plazoCreditoDias,
    activo: row.activo,
    version: row.version,
  };
}

/**
 * Shared list/count filter builder: always tenant-scoped. Active-only by default
 * and Consumidor-Final-excluded by default (operator CRUD). `buscar` matches the
 * name or the digits-only fiscal ID, mirroring the proveedor precedent so a
 * separator-typed term like `131-0456` still finds the stored `131045677`.
 */
function buildWhere(
  ctx: TenantCtx,
  query: ListarClientesQuery,
): Prisma.ClienteWhereInput {
  const where: Prisma.ClienteWhereInput = { empresaId: ctx.empresaId };
  if (query.estado === "activos") where.activo = true;
  else if (query.estado === "inactivos") where.activo = false;
  else if (query.estado !== "todos" && !query.incluirInactivos) where.activo = true;
  if (!query.incluirConsumidorFinal) where.esConsumidorFinal = false;
  if (query.buscar) {
    const or: Prisma.ClienteWhereInput[] = [
      { nombre: { contains: query.buscar, mode: "insensitive" } },
    ];
    const fiscalDigits = query.buscar.replace(/[\s.-]/g, "");
    if (/^\d+$/.test(fiscalDigits)) {
      or.push({ identificacionFiscal: { contains: fiscalDigits } });
    }
    where.OR = or;
  }
  return where;
}

/**
 * Fetch the per-empresa Consumidor Final row, if any. This is the one internal
 * read that INTENTIONALLY surfaces an `esConsumidorFinal=true` row (operator
 * list/detail hide it via `buildWhere`). It backs the reserved 5b get-or-create
 * seam and the idempotent seed: both key on `(empresaId, esConsumidorFinal)`,
 * which the DB partial unique `cliente_consumidor_final_uk` caps at one row.
 */
export async function consumidorFinalEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
): Promise<Cliente | null> {
  const row = await tx.cliente.findFirst({
    where: { empresaId, esConsumidorFinal: true },
    select: clienteSelect,
  });
  return row === null ? null : toDominioCliente(row);
}

/**
 * Insert the frozen Consumidor Final row for one empresa. Takes `empresaId`
 * directly (not a full TenantCtx) because the CF is a provisioning write that
 * has no acting-user semantics: the seed runs under a maintenance connection
 * and the reserved 5b sale seam runs inside an already-scoped transaction. The
 * DB partial unique `cliente_consumidor_final_uk` (empresaId WHERE
 * esConsumidorFinal) is the real guard; its P2002 maps to the duplicate code so
 * a concurrent caller collapses to "already exists" and the seam refetches.
 */
export async function crearConsumidorFinalEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<Cliente> {
  try {
    const row = await tx.cliente.create({
      data: {
        empresaId,
        nombre: CONSUMIDOR_FINAL.nombre,
        telefono: CONSUMIDOR_FINAL.telefono,
        direccion: CONSUMIDOR_FINAL.direccion,
        identificacionFiscal: CONSUMIDOR_FINAL.identificacionFiscal,
        tipoCliente: CONSUMIDOR_FINAL.tipoCliente,
        esConsumidorFinal: CONSUMIDOR_FINAL.esConsumidorFinal,
        creditoHabilitado: CONSUMIDOR_FINAL.creditoHabilitado,
        limiteCredito: CONSUMIDOR_FINAL.limiteCredito,
        plazoCreditoDias: CONSUMIDOR_FINAL.plazoCreditoDias,
        activo: true,
      },
      select: clienteSelect,
    });
    return toDominioCliente(row);
  } catch (err) {
    if (esDuplicadoFiscal(err)) {
      throw new ClienteDomainError(CLIENTE_IDENTIFICACION_DUPLICADA);
    }
    throw err;
  }
}

/**
 * Tenant-scoped single-client fetch. A foreign-tenant id is indistinguishable
 * from a missing one (no existence leakage, R1). It intentionally returns the
 * Consumidor Final row too, so the use case can detect and PROTECT it rather
 * than silently treating it as absent.
 */
export async function clienteByIdEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  id: number,
): Promise<Cliente | null> {
  const row = await tx.cliente.findFirst({
    where: { id, empresaId },
    select: clienteSelect,
  });
  return row === null ? null : toDominioCliente(row);
}

/**
 * Duplicate fiscal-ID probe over ACTIVE, non-CF rows only (mirrors the partial
 * unique). Null fiscal IDs are legitimately repeatable (multiple CF /
 * unverified rows), so the probe is skipped for null; on edit the row itself is
 * excluded.
 */
export async function existeIdentificacionFiscalEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  identificacionFiscal: string | null,
  excludeClienteId?: number,
): Promise<boolean> {
  if (identificacionFiscal === null) return false;
  const row = await tx.cliente.findFirst({
    where: {
      empresaId,
      identificacionFiscal,
      activo: true,
      ...(excludeClienteId !== undefined
        ? { id: { not: excludeClienteId } }
        : {}),
    },
    select: { id: true },
  });
  return row !== null;
}

/** The partial unique is the real TOCTOU guard; map its P2002 to the domain code. */
function esDuplicadoFiscal(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  );
}

export async function crearClienteEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  data: CrearClienteData,
): Promise<Cliente> {
  let row: ClienteRow;
  try {
    row = await tx.cliente.create({
      data: {
        empresaId: ctx.empresaId,
        nombre: data.nombre,
        telefono: data.telefono,
        direccion: data.direccion,
        identificacionFiscal: data.identificacionFiscal,
        tipoCliente: data.tipoCliente,
        esConsumidorFinal: data.esConsumidorFinal,
        creditoHabilitado: data.creditoHabilitado,
        limiteCredito: data.limiteCredito,
        plazoCreditoDias: data.plazoCreditoDias,
        activo: true,
      },
      select: clienteSelect,
    });
  } catch (err) {
    if (esDuplicadoFiscal(err)) {
      throw new ClienteDomainError(CLIENTE_IDENTIFICACION_DUPLICADA);
    }
    throw err;
  }
  return toDominioCliente(row);
}

/**
 * Optimistic-lock update: `UPDATE ... WHERE id AND empresaId AND version AND
 * activo`. Editing is for ACTIVE rows only (V2-4): without `activo=true` an edit
 * racing a deactivation could move a fiscal ID onto an inactive row. Zero
 * affected rows means a stale version, an inactive row → { updated: false } (mapped upstream to
 * CONCURRENCIA_CONFLICTO); on success `version` bumps atomically. A concurrent
 * write onto a taken fiscal ID maps its P2002 to the duplicate code.
 */
export async function actualizarClienteEnTx(
  tx: PrismaTx,
  empresaId: number,
  id: number,
  version: number,
  patch: ActualizarClientePatch,
): Promise<{ updated: boolean; newVersion: number }> {
  const newVersion = version + 1;
  try {
    const result = await tx.cliente.updateMany({
      where: { id, empresaId, version, activo: true },
      data: { ...patch, version: newVersion },
    });
    if (result.count === 0) return { updated: false, newVersion: version };
    return { updated: true, newVersion };
  } catch (err) {
    if (esDuplicadoFiscal(err)) {
      throw new ClienteDomainError(CLIENTE_IDENTIFICACION_DUPLICADA);
    }
    throw err;
  }
}

/**
 * Soft deactivation: sets activo=false, never deletes. `activo: true` in the
 * WHERE makes it idempotent (a concurrent deactivate sees { deactivated:
 * false }); the partial unique releases the fiscal ID for reuse automatically.
 * `version` is bumped (V2-4) so a reactivation lock taken on a stale view fails.
 */
export async function desactivarClienteEnTx(
  tx: PrismaTx,
  empresaId: number,
  id: number,
): Promise<{ deactivated: boolean }> {
  const result = await tx.cliente.updateMany({
    where: { id, empresaId, activo: true },
    data: { activo: false, version: { increment: 1 } },
  });
  return { deactivated: result.count > 0 };
}

/**
 * Reactivation write (V2-4): `WHERE id AND empresaId AND activo=false AND version
 * AND esConsumidorFinal=false`, setting activo=true and bumping `version`. Zero
 * rows means a stale version, an already-active row, the protected CF row or a
 * concurrent anonymization; the use case re-reads to tell them apart. A P2002 on
 * the partial unique (an active client took the fiscal ID meanwhile) maps to the
 * duplicate code; the caller must return immediately, the transaction is aborted.
 */
export async function reactivarClienteEnTx(
  tx: PrismaTx,
  empresaId: number,
  id: number,
  version: number,
): Promise<{ reactivado: boolean }> {
  try {
    const result = await tx.cliente.updateMany({
      where: {
        id,
        empresaId,
        activo: false,
        version,
        esConsumidorFinal: false,
        // Irreversible-data guard: an anonymized row is never revived, even
        // when the caller holds the post-anonymization version.
        NOT: { telefono: ANONIMIZADO_CAMPO, direccion: ANONIMIZADO_CAMPO },
      },
      data: { activo: true, version: version + 1 },
    });
    return { reactivado: result.count > 0 };
  } catch (err) {
    if (esDuplicadoFiscal(err)) {
      throw new ClienteDomainError(CLIENTE_IDENTIFICACION_DUPLICADA);
    }
    throw err;
  }
}

export async function contarClientesEnEmpresa(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ListarClientesQuery,
): Promise<number> {
  return tx.cliente.count({ where: buildWhere(ctx, query) });
}

/**
 * Deterministically ordered, tenant-scoped, paginated listing (default filters
 * out inactive rows and the Consumidor Final). The caller passes an already
 * bounded `limit` (cap 100) and a 1-based `page`.
 */
export async function listarClientesEnEmpresa(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ListarClientesQuery,
): Promise<Cliente[]> {
  const rows = await tx.cliente.findMany({
    where: buildWhere(ctx, query),
    select: clienteSelect,
    orderBy: [{ nombre: "asc" }, { id: "asc" }],
    skip: (query.page - 1) * query.limit,
    take: query.limit,
  });
  return rows.map(toDominioCliente);
}

/**
 * Real deactivation guard (R6): soft-delete is an UPDATE so the FK never fires;
 * the business rule is "any Venta not CANCELADA still references this client".
 * `Venta`/`EstadoVenta` already exist in the schema, so this is a genuine probe,
 * not a stub. It counts 0 today (no sales until 5b) — forward-looking integrity.
 */
export async function tieneVentasNoCanceladas(
  tx: PrismaTx,
  empresaId: number,
  clienteId: number,
): Promise<boolean> {
  const activas = await tx.venta.count({
    where: {
      clienteId,
      empresaId,
      estado: { not: EstadoVenta.CANCELADA },
    },
  });
  return activas > 0;
}

/**
 * Role-based authorization lookup for the Server Actions (Phase 2). Prisma
 * access stays in infrastructure; only the boolean decision crosses into `http/`.
 * Tenant-scoped: user id + empresaId must both match. (Same helper shape as the
 * categoria/producto/proveedor modules; centralization deferred as a refactor.)
 */
export async function tieneRolPermitidoEnTx(
  tx: PrismaTx,
  usuarioId: number,
  empresaId: number,
  rolesPermitidos: readonly string[],
): Promise<boolean> {
  const usuario = await tx.usuario.findUnique({
    where: { id: usuarioId, empresaId },
    select: { roles: { select: { rol: { select: { nombre: true } } } } },
  });
  if (usuario === null) return false;
  return usuario.roles.some((r) => rolesPermitidos.includes(r.rol.nombre));
}

/**
 * Ley 172-13 (data-lifecycle S3): audit payloads record WHICH fields changed,
 * never their values (nombre, telefono, direccion, identificacionFiscal are
 * personal data). Shape: `{"<campo>":null,...}`: keys are the field names, every
 * value is null. Rows written before this change hold real values and are left
 * as they are (append-only log); nothing reads client payload values.
 */
export function soloNombresDeCampos(
  valores: Record<string, unknown> | null,
): string | null {
  if (valores === null) return null;
  const nombres: Record<string, null> = {};
  for (const campo of Object.keys(valores)) nombres[campo] = null;
  return JSON.stringify(nombres);
}

/**
 * Append-only audit row for a client mutation, run inside the same tenant
 * transaction so a rollback drops it with the write. Entity "Cliente" reuses the
 * frozen AccionAuditoria enum (CREAR / ACTUALIZAR / CANCELAR): no migration.
 */
export async function registrarAuditClienteEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  accion: AccionAuditoria,
  clienteId: number,
  valoresAnteriores: Record<string, unknown> | null,
  valoresNuevos: Record<string, unknown> | null,
  motivo: string | null = null,
): Promise<void> {
  await registrarEventoAuditoriaEnTx(tx, ctx, {
    accion,
    entidad: "Cliente",
    idEntidad: String(clienteId),
    valorAnterior: soloNombresDeCampos(valoresAnteriores),
    valorNuevo: soloNombresDeCampos(valoresNuevos),
    motivo,
  });
}

/**
 * Row lock on the tenant's CLIENTE (`FOR UPDATE`), held to the end of the
 * transaction. Taken BEFORE the fiscal-document probe (anonymization) and BEFORE the
 * sale probe (deactivation, audit PR-4) so a concurrent sale create/edit (`FOR SHARE`)
 * or credit gate (`FOR NO KEY UPDATE`) on the same row serializes with them.
 * Returns false when the id is not the tenant's.
 */
export async function bloquearClienteEnTx(
  tx: PrismaTx,
  empresaId: number,
  clienteId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "CLIENTE"
    WHERE "id" = ${clienteId} AND "empresaId" = ${empresaId}
    FOR UPDATE`;
  return rows.length > 0;
}

/**
 * Ley 172-13: does ANY fiscal document reference this client, in any state?
 * Venta, Factura, NotaCredito and NotaDebito, all filtered by empresaId; no
 * estado filter on purpose (a cancelled or voided document is still a record).
 * Sequential with early exit (same transaction client).
 */
export async function tieneDocumentosFiscalesEnTx(
  tx: PrismaTx,
  empresaId: number,
  clienteId: number,
): Promise<boolean> {
  const where = { clienteId, empresaId };
  if ((await tx.venta.count({ where })) > 0) return true;
  if ((await tx.factura.count({ where })) > 0) return true;
  if ((await tx.notaCredito.count({ where })) > 0) return true;
  return (await tx.notaDebito.count({ where })) > 0;
}

export type { PatchAnonimizacion };

/**
 * Optimistic anonymization write: `WHERE id AND empresaId AND version AND
 * esConsumidorFinal=false`, bumping `version`. Zero rows means a concurrent
 * change (or the protected CF row) and nothing was written.
 */
export async function anonimizarClienteEnTx(
  tx: PrismaTx,
  empresaId: number,
  id: number,
  version: number,
  patch: PatchAnonimizacion,
): Promise<{ anonimizado: boolean }> {
  const result = await tx.cliente.updateMany({
    where: { id, empresaId, version, esConsumidorFinal: false },
    data: { ...patch, version: version + 1 },
  });
  return { anonimizado: result.count > 0 };
}

/**
 * Ley 172-13 export (data-lifecycle S5). Every read below is filtered by
 * `empresaId`, uses an explicit `select`, and is bounded by a `take` the caller
 * sets to `cap + 1` so a truncated result can be detected without counting.
 * Money leaves as a fixed 2-decimal string.
 */
export const clienteExportSelect = {
  id: true,
  nombre: true,
  telefono: true,
  direccion: true,
  identificacionFiscal: true,
  tipoCliente: true,
  esConsumidorFinal: true,
  creditoHabilitado: true,
  limiteCredito: true,
  plazoCreditoDias: true,
  activo: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ClienteSelect;

const ventaExportSelect = {
  id: true,
  fecha: true,
  estado: true,
  subtotal: true,
  descuento: true,
  itbis: true,
  total: true,
} satisfies Prisma.VentaSelect;

const facturaExportSelect = {
  id: true,
  ncf: true,
  tipoNcf: true,
  fechaEmision: true,
  estado: true,
  subtotalGravado: true,
  subtotalExento: true,
  descuento: true,
  itbis: true,
  total: true,
} satisfies Prisma.FacturaSelect;

const notaExportSelect = {
  id: true,
  ncf: true,
  fechaEmision: true,
  estado: true,
  monto: true,
  itbis: true,
} satisfies Prisma.NotaCreditoSelect;

const auditoriaExportSelect = {
  id: true,
  accion: true,
  fechaHora: true,
  valorAnterior: true,
  valorNuevo: true,
  motivo: true,
} satisfies Prisma.MovimientoAuditoriaSelect;

function dinero(valor: unknown): string {
  return new Decimal(String(valor)).toFixed(2);
}

export interface ClienteParaExportar {
  readonly id: number;
  readonly esConsumidorFinal: boolean;
  readonly nombre: string;
  readonly telefono: string;
  readonly direccion: string;
  readonly identificacionFiscal: string | null;
  readonly tipoCliente: TipoCliente;
  readonly creditoHabilitado: boolean;
  readonly limiteCredito: string;
  readonly plazoCreditoDias: number;
  readonly activo: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface DocumentoParaExportar {
  readonly tipo: "VENTA" | "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO";
  readonly id: number;
  readonly ncf: string | null;
  readonly tipoNcf: string | null;
  readonly fecha: Date;
  readonly estado: string;
  readonly subtotal: string | null;
  readonly itbis: string;
  readonly descuento: string | null;
  readonly total: string;
}

export interface AuditoriaParaExportar {
  readonly id: number;
  readonly accion: string;
  readonly fechaHora: Date;
  readonly valorAnterior: string | null;
  readonly valorNuevo: string | null;
  readonly motivo: string | null;
}

export async function clienteParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  id: number,
): Promise<ClienteParaExportar | null> {
  const row = await tx.cliente.findFirst({
    where: { id, empresaId },
    select: clienteExportSelect,
  });
  if (row === null) return null;
  return { ...row, limiteCredito: dinero(row.limiteCredito) };
}

function notaADocumento(
  tipo: "NOTA_CREDITO" | "NOTA_DEBITO",
  n: Prisma.NotaCreditoGetPayload<{ select: typeof notaExportSelect }>,
): DocumentoParaExportar {
  return {
    tipo,
    id: n.id,
    ncf: n.ncf,
    tipoNcf: null,
    fecha: n.fechaEmision,
    estado: n.estado,
    subtotal: null,
    itbis: dinero(n.itbis),
    descuento: null,
    total: dinero(n.monto),
  };
}

/** The role name that grants the admin verdict (same as `buildTenantContext`). */
const ROL_ADMINISTRADOR = "Administrador";

/**
 * REAL admin verdict of the session user (`USUARIO_ROL → ROL.nombre`), pinned to the
 * tenant. `false` on unknown/foreign/unset session user (deny-by-default); never fabricated.
 */
async function esAdminDeSesionEnTx(
  tx: PrismaTx,
  empresaId: number,
  usuarioId: number,
): Promise<boolean> {
  if (!Number.isInteger(usuarioId) || usuarioId <= 0) return false;
  const usuario = await tx.usuario.findFirst({
    where: { id: usuarioId, empresaId },
    select: { roles: { select: { rol: { select: { nombre: true } } } } },
  });
  if (usuario === null) return false;
  return usuario.roles.some((r) => r.rol.nombre === ROL_ADMINISTRADOR);
}

/**
 * L8 / W2-2: run a READ-ONLY export query company-wide over the pinned empresa, so the
 * Ley 172-13 access file also lists documents issued in OTHER branches. The export
 * callers hand over only `(tx, empresaId, ...)`, so the acting branch to restore and the
 * acting user are read back from the session GUCs (they ARE `ctx.sucursalId` /
 * `ctx.usuarioId`, set by `withTenantTransaction`). The admin flag is derived from the
 * session user's real DB roles. An empty/unset branch GUC means the session is already
 * company-wide: read as-is. Never used on a write path (see `widen-sucursal-guc`: no
 * nesting, nothing else on the tx while widened).
 */
async function leerEnEmpresaCompletaEnTx<T>(
  tx: PrismaTx,
  empresaId: number,
  lectura: (tx: PrismaTx) => Promise<T>,
): Promise<T> {
  const filas = await tx.$queryRaw<
    { sucursal: string | null; usuario?: string | null }[]
  >`SELECT current_setting('app.current_sucursal_id', true) AS sucursal,
           current_setting('app.current_usuario_id', true) AS usuario`;
  const sucursalId = Number(filas[0]?.sucursal ?? "");
  if (!Number.isInteger(sucursalId) || sucursalId <= 0) return lectura(tx);
  const usuarioId = Number(filas[0]?.usuario ?? "");
  const usuarioSesion = Number.isInteger(usuarioId) && usuarioId > 0 ? usuarioId : 0;
  const esAdmin = await esAdminDeSesionEnTx(tx, empresaId, usuarioSesion);
  const ctxLectura: TenantCtx = {
    empresaId,
    sucursalId,
    usuarioId: usuarioSesion,
    esAdmin,
  };
  return conSucursalAmpliadaEnTx(tx, ctxLectura, lectura);
}

/** Newest first, at most `take` rows per kind (caller passes cap + 1). Company-wide read (L8). */
export async function documentosParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  clienteId: number,
  take: number,
): Promise<{
  readonly ventas: DocumentoParaExportar[];
  readonly facturas: DocumentoParaExportar[];
  readonly notasCredito: DocumentoParaExportar[];
  readonly notasDebito: DocumentoParaExportar[];
}> {
  const where = { clienteId, empresaId };
  return leerEnEmpresaCompletaEnTx(tx, empresaId, (txAmplia) =>
    leerDocumentosParaExportar(txAmplia, where, take),
  );
}

async function leerDocumentosParaExportar(
  tx: PrismaTx,
  where: { readonly clienteId: number; readonly empresaId: number },
  take: number,
): Promise<{
  readonly ventas: DocumentoParaExportar[];
  readonly facturas: DocumentoParaExportar[];
  readonly notasCredito: DocumentoParaExportar[];
  readonly notasDebito: DocumentoParaExportar[];
}> {
  // Sequential on purpose: one transaction client.
  const ventas = await tx.venta.findMany({
    where,
    select: ventaExportSelect,
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    take,
  });
  const facturas = await tx.factura.findMany({
    where,
    select: facturaExportSelect,
    orderBy: [{ fechaEmision: "desc" }, { id: "desc" }],
    take,
  });
  const notasCredito = await tx.notaCredito.findMany({
    where,
    select: notaExportSelect,
    orderBy: [{ fechaEmision: "desc" }, { id: "desc" }],
    take,
  });
  const notasDebito = await tx.notaDebito.findMany({
    where,
    select: notaExportSelect,
    orderBy: [{ fechaEmision: "desc" }, { id: "desc" }],
    take,
  });
  return {
    ventas: ventas.map((v) => ({
      tipo: "VENTA" as const,
      id: v.id,
      ncf: null,
      tipoNcf: null,
      fecha: v.fecha,
      estado: v.estado,
      subtotal: dinero(v.subtotal),
      itbis: dinero(v.itbis),
      descuento: dinero(v.descuento),
      total: dinero(v.total),
    })),
    facturas: facturas.map((f) => ({
      tipo: "FACTURA" as const,
      id: f.id,
      ncf: f.ncf,
      tipoNcf: f.tipoNcf,
      fecha: f.fechaEmision,
      estado: f.estado,
      subtotal: new Decimal(String(f.subtotalGravado))
        .plus(String(f.subtotalExento))
        .toFixed(2),
      itbis: dinero(f.itbis),
      descuento: dinero(f.descuento),
      total: dinero(f.total),
    })),
    notasCredito: notasCredito.map((n) => notaADocumento("NOTA_CREDITO", n)),
    notasDebito: notasDebito.map((n) => notaADocumento("NOTA_DEBITO", n)),
  };
}

/** Audit rows about one client (entidad Cliente), newest first, `take` rows. Company-wide read (L8). */
export async function auditoriaParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  clienteId: number,
  take: number,
): Promise<AuditoriaParaExportar[]> {
  return leerEnEmpresaCompletaEnTx(tx, empresaId, (txAmplia) =>
    txAmplia.movimientoAuditoria.findMany({
      where: { empresaId, entidad: "Cliente", idEntidad: String(clienteId) },
      select: auditoriaExportSelect,
      orderBy: [{ fechaHora: "desc" }, { id: "desc" }],
      take,
    }),
  );
}
