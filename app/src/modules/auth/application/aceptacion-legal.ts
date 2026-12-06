import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { LEGAL_DOCUMENTS } from "@/modules/legal/domain/legal-documents";
import {
  calcularPendientes,
  esDocumentoLegal,
  type AceptacionResult,
  type DocumentoAceptable,
} from "../domain/aceptacion-legal";
import { messageFor, type AuthErrorCode } from "../domain/errors";
import {
  aceptacionesDeUsuarioEnTx,
  insertarAceptacionEnTx,
  insertarAceptacionesEnTx,
} from "../infrastructure/aceptacion-repository";

function fallo(code: AuthErrorCode): { ok: false; code: AuthErrorCode; message: string } {
  return { ok: false, code, message: messageFor(code) };
}

/** `null` when `input` is a known document at its current version; otherwise the typed error. */
function validarDocumentoAceptable(
  input: RegistrarAceptacionLegalInput,
): ReturnType<typeof fallo> | null {
  if (!esDocumentoLegal(input.documento)) {
    return fallo("AUTH_ACEPTACION_DOCUMENTO_INVALIDO");
  }
  if (input.version !== LEGAL_DOCUMENTS[input.documento].version) {
    return fallo("AUTH_ACEPTACION_VERSION_DESACTUALIZADA");
  }
  return null;
}

export interface RegistrarAceptacionLegalInput {
  readonly documento: string;
  readonly version: string;
}

export interface RegistrarAceptacionLegalOutput {
  readonly documento: DocumentoAceptable["documento"];
  readonly version: string;
  /** `true` when this exact document+version was already on record (no-op, nothing written). */
  readonly yaAceptado: boolean;
}

/**
 * Records that the calling user accepted `documento` at `version` (S4). Idempotent: a second
 * call for the same pair writes nothing and answers `yaAceptado: true`. Only the current
 * version of a known document can be recorded. Runs inside the caller's `withTenantTransaction`.
 */
export async function registrarAceptacionLegal(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: RegistrarAceptacionLegalInput,
): Promise<AceptacionResult<RegistrarAceptacionLegalOutput>> {
  const invalido = validarDocumentoAceptable(input);
  if (invalido !== null) return invalido;
  if (!esDocumentoLegal(input.documento)) return fallo("AUTH_ACEPTACION_DOCUMENTO_INVALIDO");
  const escrito = await insertarAceptacionEnTx(
    tx,
    ctx.empresaId,
    ctx.usuarioId,
    input.documento,
    input.version,
  );
  return {
    ok: true,
    data: { documento: input.documento, version: input.version, yaAceptado: !escrito },
  };
}

/** Which current documents (and versions) the calling user has not accepted yet. */
export async function aceptacionLegalPendiente(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<AceptacionResult<{ readonly pendientes: readonly DocumentoAceptable[] }>> {
  const aceptadas = await aceptacionesDeUsuarioEnTx(tx, ctx.empresaId, ctx.usuarioId);
  return { ok: true, data: { pendientes: calcularPendientes(aceptadas) } };
}

export interface AceptarDocumentosPendientesOutput {
  /** How many documents this call recorded (0 when nothing was pending: a no-op). */
  readonly registrados: number;
}

/**
 * The "Acepto" flow: records EVERY document still pending at its CURRENT version. The server
 * decides what is pending (the client sends nothing), so it cannot accept a document that is not
 * owed or at a stale version. Every pending document is validated first (nothing is written if
 * any is invalid), then all are inserted with ONE repository call. Idempotent: with nothing
 * pending it writes nothing. Runs inside the caller's `withTenantTransaction`.
 */
export async function aceptarDocumentosPendientes(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<AceptacionResult<AceptarDocumentosPendientesOutput>> {
  const pendiente = await aceptacionLegalPendiente(tx, ctx);
  if (!pendiente.ok) return pendiente;
  const { pendientes } = pendiente.data;
  for (const doc of pendientes) {
    const invalido = validarDocumentoAceptable(doc);
    if (invalido !== null) return invalido;
  }
  const registrados = await insertarAceptacionesEnTx(tx, ctx.empresaId, ctx.usuarioId, pendientes);
  return { ok: true, data: { registrados } };
}
