/**
 * Application use case — set or clear the empresa's ONE global margin
 * percentage (feature pricing-margin T3, S3/S8).
 *
 * Stored as `CONFIGURACION_EMPRESA` key `MARGEN_GLOBAL_PCT` (Decimal string).
 * An absent row means "no global margin": no migration, no seed.
 *
 * Same history-preserving window pattern as `guardarTasasItbis`:
 *   - SET: the current row's window is closed at the change instant and a new
 *     row opens from it (`vigenciaFin` far-future). With no current row it only
 *     opens one.
 *   - CLEAR (`valor === null`): the current row is only CLOSED (and marked
 *     inactive, so the shared active-window reader no longer returns it at
 *     the closing instant); nothing is opened.
 *   - Idempotent: setting the active value again, or clearing when absent, is
 *     a no-op (no row, no audit).
 *
 * Concurrency: the close is a version-checked `updateMany`; a lost race
 * returns `TEN_MARGEN_GLOBAL_CONFLICTO` so the UI reloads and the user decides.
 * The caller also passes the version its screen loaded (`versionEsperada`,
 * null = no row); any mismatch with the state read here is that same conflict
 * and nothing is written.
 *
 * Authorization: Administrador only, enforced by the HTTP action and
 * independently by the RLS policy `configempresa_insert/update`.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "../domain/tenant";
import {
  TEN_MARGEN_GLOBAL_CONFLICTO,
  TEN_MARGEN_GLOBAL_INVALIDO,
  TEN_OPS_NO_AUTORIZADO,
  messageFor,
  type TenantErrorCode,
} from "../domain/errors";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";
import { ACCION_AUDITORIA } from "@/modules/auditoria/domain/auditoria";
import { parsearMargenPorcentaje } from "@/shared/domain/margen-porcentaje";
import {
  bloquearMargenGlobalEnTx,
  cerrarVentanaMargenGlobalEnTx,
  crearFilaMargenGlobalEnTx,
  leerMargenGlobalVigenteParaEscrituraEnTx,
  siguienteVersionMargenGlobalEnTx,
  vigenciaInicioLibreMargenGlobalEnTx,
} from "../infrastructure/administracion-config-repository";

export interface MargenGlobalGuardado {
  /** The margin in force after the call; `null` when there is none. */
  readonly valor: string | null;
  readonly cambioAplicado: boolean;
}

export type GuardarMargenGlobalResultado =
  | { readonly ok: true; readonly data: MargenGlobalGuardado }
  | { readonly ok: false; readonly code: TenantErrorCode; readonly message: string };

function refusal(code: TenantErrorCode): GuardarMargenGlobalResultado {
  return { ok: false, code, message: messageFor(code) };
}

/** Map a refused close to its typed result. */
function rechazoDeCierre(
  resultado: "no_autorizado" | "conflicto",
): GuardarMargenGlobalResultado {
  return refusal(
    resultado === "no_autorizado" ? TEN_OPS_NO_AUTORIZADO : TEN_MARGEN_GLOBAL_CONFLICTO,
  );
}

/**
 * Set (`valor` = text typed by the administrator) or clear (`valor` = null) the
 * empresa's global margin. The text goes through the shared parser and is
 * stored in its canonical spelling.
 */
export async function guardarMargenGlobal(
  tx: PrismaTx,
  ctx: TenantCtx,
  valor: string | null,
  versionEsperada: number | null,
  ahora: Date = new Date(),
): Promise<GuardarMargenGlobalResultado> {
  let valorNuevo: string | null = null;
  if (valor !== null) {
    const parseo = parsearMargenPorcentaje(valor);
    if (!parseo.ok) return refusal(TEN_MARGEN_GLOBAL_INVALIDO);
    valorNuevo = parseo.valor;
  }

  // Serialize concurrent writers BEFORE reading (the first save has no row to
  // lock); the loser re-reads the committed state and fails the version check.
  await bloquearMargenGlobalEnTx(tx, ctx.empresaId);
  const actual = await leerMargenGlobalVigenteParaEscrituraEnTx(tx, ctx.empresaId, ahora);
  // `ahora` was captured before the lock wait: never close a row before it
  // started, nor open a new one before it.
  const cambioEn =
    actual !== null && actual.vigenciaInicio > ahora ? actual.vigenciaInicio : ahora;

  // Optimistic lock against the screen the person saw: absent row only
  // proceeds with `versionEsperada === null`; a present row only with its
  // exact version. Checked BEFORE the idempotent no-ops. Nothing is written.
  if ((actual === null ? null : actual.version) !== versionEsperada) {
    return refusal(TEN_MARGEN_GLOBAL_CONFLICTO);
  }

  const auditar = (idEntidad: number, nuevo: string | null) =>
    registrarEventoAuditoriaEnTx(tx, ctx, {
      accion: ACCION_AUDITORIA.ACTUALIZAR,
      entidad: "ConfiguracionEmpresa",
      idEntidad: String(idEntidad),
      sucursalId: null,
      valorAnterior: actual === null ? null : actual.valor,
      valorNuevo: nuevo,
    });

  // CLEAR: only close the active window; nothing is opened.
  if (valorNuevo === null) {
    // Idempotent no-op: there is no global margin to clear.
    if (actual === null) return { ok: true, data: { valor: null, cambioAplicado: false } };
    const cierre = await cerrarVentanaMargenGlobalEnTx(tx, ctx.empresaId, actual, cambioEn, true);
    if (cierre !== "cerrada") return rechazoDeCierre(cierre);
    await auditar(actual.id, null);
    return { ok: true, data: { valor: null, cambioAplicado: true } };
  }

  // SET. Idempotent no-op: the same value is already active.
  if (actual !== null) {
    const parseoActual = parsearMargenPorcentaje(actual.valor);
    if (parseoActual.ok && parseoActual.valor === valorNuevo) {
      return { ok: true, data: { valor: valorNuevo, cambioAplicado: false } };
    }
    // 1. Close the current row's window at the change instant.
    const cierre = await cerrarVentanaMargenGlobalEnTx(tx, ctx.empresaId, actual, cambioEn, false);
    if (cierre !== "cerrada") return rechazoDeCierre(cierre);
  }

  // 2. Open the new row from the change instant.
  const vigenciaInicio = await vigenciaInicioLibreMargenGlobalEnTx(tx, ctx.empresaId, cambioEn);
  const version = await siguienteVersionMargenGlobalEnTx(tx, ctx.empresaId);
  const creada = await crearFilaMargenGlobalEnTx(
    tx,
    ctx.empresaId,
    valorNuevo,
    vigenciaInicio,
    version,
  );
  if (creada === "duplicada") return refusal(TEN_MARGEN_GLOBAL_CONFLICTO);

  // 3. One audit row for the change (company-wide).
  await auditar(creada.id, valorNuevo);
  return { ok: true, data: { valor: valorNuevo, cambioAplicado: true } };
}
