/**
 * Tenant read adapter — the Configuración tab's data, COMPOSED from the already
 * existing tenant readers (screens plan Step 7, S4). No new query and no new
 * business rule: this file exists so `application/` and `http/` never import
 * another module's infrastructure directly and never touch Prisma themselves.
 *
 * What it can honestly expose today, and why:
 *   - Retentions: compra's `leerTasasRetencionEnTx` (the retention reader). That
 *     reader HARD-FAILS with `CONFIG_RETENCION_FALTANTE` when a required key is
 *     missing/expired/non-numeric, which is the right behaviour before a
 *     purchase but wrong for a read-only view — here the gap is translated to
 *     `null` ("no configurada"), never to an invented 0%.
 *   - NCF sequences: the ncf module's only read, `bloquearSecuenciaActivaEnTx`.
 *     It takes a `FOR UPDATE` row lock because a sale consumes the sequence
 *     under that lock; reusing it keeps ONE reading of `NCF_SECUENCIA` instead
 *     of a second copy of the query in this module. The lock lives only for the
 *     duration of this read-only transaction (released at commit).
 *   - ITBIS rates IN USE: ONE `groupBy` over the empresa's ACTIVE products by
 *     `tasaItbis` + validity window (`venta` validates the per-product rate the
 *     same way; the allowed SET lives in the TASA_ITBIS config key since the
 *     itbis-tasas-config feature). Pure SQL aggregation, no per-product loop;
 *     the rate stays a string (administracion-itbis S2/S3).
 */

import type { Prisma } from "@/generated/prisma/client";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { RetentionRates } from "@/modules/compra/domain/compra";
import { CLAVE_TASA_ITBIS } from "@/shared/domain/tasas-itbis";
import { CLAVE_MARGEN_GLOBAL } from "@/shared/domain/margen-porcentaje";
import { RETENCION_CLAVES } from "@/modules/compra/domain/calculators";
import {
  CONFIG_RETENCION_FALTANTE,
  CompraDomainError,
} from "@/modules/compra/domain/errors";
import { leerTasasRetencionEnTx } from "@/modules/compra/infrastructure/configuracion-repository";
import type { TasaItbisEnUsoLeida } from "@/modules/tenant/domain/itbis-en-uso";
import type { TipoNcf } from "@/modules/ncf/domain/ncf-rules";
import { bloquearSecuenciaActivaEnTx } from "@/modules/ncf/infrastructure/ncf-repository";

/**
 * The sequence types the Configuración tab shows (S2c: B01/B02/B04). The
 * element type is the ncf domain union, so a rename/add on that side breaks
 * this list at compile time; B03/B11 are simply not part of the wireframe.
 */
export const TIPOS_NCF_ADMINISTRACION = [
  "B01",
  "B02",
  "B04",
] as const satisfies readonly TipoNcf[];

/** Every retention key, in one place: the compra domain's own catalog. */
const CLAVES_RETENCION = Object.values(RETENCION_CLAVES);

/** One active NCF sequence row, exactly as the ncf reader returns it. */
export interface SecuenciaNcfLeida {
  readonly tipo: TipoNcf;
  readonly rangoInicio: bigint;
  readonly rangoFin: bigint;
  readonly secuenciaActual: bigint;
  readonly vigenciaFin: Date;
}

/** Raw read of the Configuración tab; formatting belongs to the use case. */
export interface ConfiguracionAdministracionLeida {
  readonly retenciones: RetentionRates | null;
  readonly secuenciasNcf: readonly SecuenciaNcfLeida[];
  readonly tasasItbis: readonly TasaItbisEnUsoLeida[];
}

/**
 * The distinct ITBIS rate + validity window groups of the empresa's ACTIVE
 * products with their product count. `empresaId` is pinned explicitly on top of
 * RLS; the Decimal is rendered with the stored `Decimal(12,2)` scale.
 */
export async function leerTasasItbisEnUsoEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<TasaItbisEnUsoLeida[]> {
  const grupos = await tx.producto.groupBy({
    by: ["tasaItbis", "itbisVigenteDesde", "itbisVigenteHasta"],
    where: { empresaId, activo: true },
    _count: { _all: true },
  });
  return grupos.map((g) => ({
    tasaItbis: g.tasaItbis.toFixed(2),
    vigenteDesde: g.itbisVigenteDesde,
    vigenteHasta: g.itbisVigenteHasta,
    productos: g._count._all,
  }));
}

/**
 * The retention rates, or `null` when the tenant has not configured them (the
 * compra reader's stable `CONFIG_RETENCION_FALTANTE` signal). Any other error is
 * a defect and propagates untouched.
 */
async function leerRetenciones(
  tx: PrismaTx,
  empresaId: number,
): Promise<RetentionRates | null> {
  try {
    return await leerTasasRetencionEnTx(tx, empresaId, CLAVES_RETENCION);
  } catch (err) {
    if (err instanceof CompraDomainError && err.code === CONFIG_RETENCION_FALTANTE) {
      return null;
    }
    throw err;
  }
}

/**
 * Reads the whole Configuración view inside the caller's `withTenantTransaction`
 * (RLS in force; `empresaId` from the session context only). A type without an
 * ACTIVE sequence is simply absent from `secuenciasNcf` — the screen shows the
 * types that exist, never a fabricated range.
 */
export async function leerConfiguracionAdministracionEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<ConfiguracionAdministracionLeida> {
  const retenciones = await leerRetenciones(tx, empresaId);

  const secuenciasNcf: SecuenciaNcfLeida[] = [];
  for (const tipo of TIPOS_NCF_ADMINISTRACION) {
    const fila = await bloquearSecuenciaActivaEnTx(tx, empresaId, tipo);
    if (fila === null) continue;
    secuenciasNcf.push({
      tipo,
      rangoInicio: fila.rangoInicio,
      rangoFin: fila.rangoFin,
      secuenciaActual: fila.secuenciaActual,
      vigenciaFin: fila.vigenciaFin,
    });
  }

  const tasasItbis = await leerTasasItbisEnUsoEnTx(tx, empresaId);

  return { retenciones, secuenciasNcf, tasasItbis };
}

// ---------------------------------------------------------------------------
// TASA_ITBIS config row (feature itbis-tasas-edit): full-row read for the
// Configuración screen and the edit use case. `leerConfigActivaEnTx` (the
// shared seam) returns only {clave, valor}; the screen needs the window and
// the optimistic-locking version.
// ---------------------------------------------------------------------------

export interface FilaTasaItbisConfig {
  readonly id: number;
  readonly valor: string;
  readonly vigenciaInicio: Date;
  readonly vigenciaFin: Date;
  readonly version: number;
}

/** The empresa's current active TASA_ITBIS row, or `null` when unconfigured. */
export async function leerTasaItbisConfigEnTx(
  tx: PrismaTx,
  empresaId: number,
  ahora: Date = new Date(),
): Promise<FilaTasaItbisConfig | null> {
  return tx.configuracionEmpresa.findFirst({
    where: {
      empresaId,
      clave: CLAVE_TASA_ITBIS,
      activa: true,
      vigenciaInicio: { lte: ahora },
      vigenciaFin: { gte: ahora },
    },
    orderBy: { vigenciaInicio: "desc" },
    select: {
      id: true,
      valor: true,
      vigenciaInicio: true,
      vigenciaFin: true,
      version: true,
    },
  });
}

// ---------------------------------------------------------------------------
// MARGEN_GLOBAL_PCT config row (feature pricing-margin T3, S3): full-row read for
// the Configuración screen and the set/clear use case (id + optimistic-locking
// version; the shared seam returns only {clave, valor}). No row = no margin.
// ---------------------------------------------------------------------------

export type ResultadoCierreTasaItbis = "cerrada" | "no_autorizado" | "conflicto";

/**
 * Close the current TASA_ITBIS row's window at `ahora` under the optimistic
 * lock (`id` + `empresaId` + `version`), keeping the application layer off
 * Prisma (ADR-013). A zero-row update is either a lost race (the row changed:
 * "conflicto") or an RLS denial (the row is still there UNCHANGED:
 * "no_autorizado").
 */
export async function cerrarVentanaTasaItbisEnTx(
  tx: PrismaTx,
  empresaId: number,
  fila: { readonly id: number; readonly version: number },
  ahora: Date,
): Promise<ResultadoCierreTasaItbis> {
  const cerrado = await tx.configuracionEmpresa.updateMany({
    where: { id: fila.id, empresaId, version: fila.version },
    data: { vigenciaFin: ahora, version: { increment: 1 } },
  });
  if (cerrado.count > 0) return "cerrada";
  const aun = await tx.configuracionEmpresa.findFirst({
    where: { id: fila.id, empresaId },
    select: { version: true },
  });
  return aun !== null && aun.version === fila.version ? "no_autorizado" : "conflicto";
}

/**
 * First `vigenciaInicio` >= `deseado` that no TASA_ITBIS row of the empresa
 * occupies (two saves in the same millisecond must not violate the compound
 * unique). ONE query — step 1 ms past the latest start at or after `deseado`,
 * the same shape `vigenciaInicioLibreMargenGlobalEnTx` uses.
 */
export async function vigenciaInicioLibreTasaItbisEnTx(
  tx: PrismaTx,
  empresaId: number,
  deseado: Date,
): Promise<Date> {
  const ultimo = await tx.configuracionEmpresa.findFirst({
    where: { empresaId, clave: CLAVE_TASA_ITBIS, vigenciaInicio: { gte: deseado } },
    orderBy: { vigenciaInicio: "desc" },
    select: { vigenciaInicio: true },
  });
  return ultimo === null ? deseado : new Date(ultimo.vigenciaInicio.getTime() + 1);
}

/**
 * Open the NEW active TASA_ITBIS row from `vigenciaInicio` (far-future
 * `vigenciaFin`, per the seed convention). The P2002 catch stays with the
 * caller: mapping a raw duplicate into a business code is an application
 * decision, not an infrastructure one.
 */
export async function crearFilaTasaItbisEnTx(
  tx: PrismaTx,
  empresaId: number,
  valor: string,
  vigenciaInicio: Date,
): Promise<{ id: number }> {
  return tx.configuracionEmpresa.create({
    data: {
      empresaId,
      clave: CLAVE_TASA_ITBIS,
      valor,
      vigenciaInicio,
      vigenciaFin: VIGENCIA_FIN_LEJANO,
      activa: true,
    },
    select: { id: true },
  });
}

export type FilaMargenGlobalConfig = Prisma.ConfiguracionEmpresaGetPayload<{
  select: {
    id: true;
    valor: true;
    vigenciaInicio: true;
    vigenciaFin: true;
    version: true;
  };
}>;

/** The empresa's current active MARGEN_GLOBAL_PCT row, or `null` when there is none. */
export async function leerMargenGlobalConfigEnTx(
  tx: PrismaTx,
  empresaId: number,
  ahora: Date = new Date(),
): Promise<FilaMargenGlobalConfig | null> {
  return tx.configuracionEmpresa.findFirst({
    where: {
      empresaId,
      clave: CLAVE_MARGEN_GLOBAL,
      activa: true,
      vigenciaInicio: { lte: ahora },
      vigenciaFin: { gte: ahora },
    },
    orderBy: { vigenciaInicio: "desc" },
    select: {
      id: true,
      valor: true,
      vigenciaInicio: true,
      vigenciaFin: true,
      version: true,
    },
  });
}

/**
 * Write-path read: the NEWEST active MARGEN_GLOBAL_PCT row of the empresa with
 * NO validity bound. Called after the advisory lock, so it must see a row that
 * a writer with a later `ahora` just committed (a read bounded by the
 * caller's earlier `ahora` would miss it and open a second active row).
 * A set keeps the closed row `activa`, but a newer row always exists then, so
 * the newest active row is the one in force. After a CLEAR that newer row is
 * inactive and the older closed rows are still `activa`: a row whose window
 * already ended at `ahora` is closed history, never "the current margin", so
 * it is ignored (otherwise set -> change -> clear -> set sees the stale row and
 * fails the version check forever). A row closed LATER than `ahora` (another
 * writer committed with a later instant) still counts: its successor is newer.
 */
export async function leerMargenGlobalVigenteParaEscrituraEnTx(
  tx: PrismaTx,
  empresaId: number,
  ahora: Date = new Date(),
): Promise<FilaMargenGlobalConfig | null> {
  return tx.configuracionEmpresa.findFirst({
    where: {
      empresaId,
      clave: CLAVE_MARGEN_GLOBAL,
      activa: true,
      vigenciaFin: { gt: ahora },
    },
    orderBy: { vigenciaInicio: "desc" },
    select: {
      id: true,
      valor: true,
      vigenciaInicio: true,
      vigenciaFin: true,
      version: true,
    },
  });
}

export type ResultadoCierreMargenGlobal = "cerrada" | "no_autorizado" | "conflicto";

/**
 * Close the active MARGEN_GLOBAL_PCT row's window at `ahora` under the
 * optimistic lock (`id` + `empresaId` + `version`). `inactivar` also marks it
 * `activa: false` (clear path) so the shared active-window reader no longer
 * returns it at the closing instant.
 *
 * A zero-row update is either a lost race (the row changed: "conflicto") or an
 * RLS denial (the row is still there UNCHANGED: "no_autorizado").
 */
export async function cerrarVentanaMargenGlobalEnTx(
  tx: PrismaTx,
  empresaId: number,
  fila: { readonly id: number; readonly version: number },
  ahora: Date,
  inactivar: boolean,
): Promise<ResultadoCierreMargenGlobal> {
  const cerrado = await tx.configuracionEmpresa.updateMany({
    where: { id: fila.id, empresaId, version: fila.version },
    data: inactivar
      ? { vigenciaFin: ahora, activa: false, version: { increment: 1 } }
      : { vigenciaFin: ahora, version: { increment: 1 } },
  });
  if (cerrado.count > 0) return "cerrada";
  const aun = await tx.configuracionEmpresa.findFirst({
    where: { id: fila.id, empresaId },
    select: { version: true },
  });
  return aun !== null && aun.version === fila.version ? "no_autorizado" : "conflicto";
}

/**
 * First `vigenciaInicio` >= `deseado` that no MARGEN_GLOBAL_PCT row of the
 * empresa occupies (two saves in the same millisecond must not violate the
 * compound unique). One query: step 1 ms past the latest start at or after
 * `deseado`.
 */
export async function vigenciaInicioLibreMargenGlobalEnTx(
  tx: PrismaTx,
  empresaId: number,
  deseado: Date,
): Promise<Date> {
  const ultimo = await tx.configuracionEmpresa.findFirst({
    where: { empresaId, clave: CLAVE_MARGEN_GLOBAL, vigenciaInicio: { gte: deseado } },
    orderBy: { vigenciaInicio: "desc" },
    select: { vigenciaInicio: true },
  });
  return ultimo === null ? deseado : new Date(ultimo.vigenciaInicio.getTime() + 1);
}

/**
 * Serialize concurrent MARGEN_GLOBAL_PCT writers of one empresa for the rest of
 * the transaction (transaction-scoped advisory lock). The first-save case has
 * no row to lock, so without this two admins could both see "no margin" and
 * open two active rows. The loser waits, then re-reads the committed state and
 * fails the version check.
 */
export async function bloquearMargenGlobalEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${empresaId}::int, hashtext(${CLAVE_MARGEN_GLOBAL}))`;
}

/**
 * Version for a NEW MARGEN_GLOBAL_PCT row: one past the highest version any
 * row of the key ever had (closed and inactive rows included). Versions keep
 * growing across rows, so the version an old screen loaded can never match a
 * later row (a fresh row at the column default of 1 would let it).
 */
export async function siguienteVersionMargenGlobalEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<number> {
  const ultima = await tx.configuracionEmpresa.findFirst({
    where: { empresaId, clave: CLAVE_MARGEN_GLOBAL },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  return ultima === null ? 1 : ultima.version + 1;
}

/** Far-future end the seed uses; the new row is open-ended in practice. */
const VIGENCIA_FIN_LEJANO = new Date("2099-12-31T23:59:59.000Z");

/**
 * Open a new active MARGEN_GLOBAL_PCT row from `vigenciaInicio`. A raw unique
 * violation (P2002) never reaches the caller as a Prisma error: it returns
 * `"duplicada"`.
 */
export async function crearFilaMargenGlobalEnTx(
  tx: PrismaTx,
  empresaId: number,
  valor: string,
  vigenciaInicio: Date,
  version: number,
): Promise<{ readonly id: number } | "duplicada"> {
  try {
    return await tx.configuracionEmpresa.create({
      data: {
        empresaId,
        clave: CLAVE_MARGEN_GLOBAL,
        valor,
        vigenciaInicio,
        vigenciaFin: VIGENCIA_FIN_LEJANO,
        activa: true,
        version,
      },
      select: { id: true },
    });
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      return "duplicada";
    }
    throw err;
  }
}
