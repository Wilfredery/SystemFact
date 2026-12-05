/**
 * Terms acceptance after login (data-lifecycle S4). Pure domain: no Next.js, React, Prisma or
 * Supabase. Decides WHICH legal documents a user still owes and WHERE the gate sends them.
 */

import {
  LEGAL_DOCUMENTS,
  isLegalPath,
  type LegalDocumentKey,
} from "@/modules/legal/domain/legal-documents";
import type { AuthErrorCode } from "./errors";

export const ACEPTAR_TERMINOS_PATH = "/aceptar-terminos";
/** Request header the proxy sets (pathname + search) so the `(app)` layout can gate on the server. */
export const RUTA_SOLICITUD_HEADER = "x-sf-path";
export const DESTINO_POR_DEFECTO = "/dashboard";

export interface DocumentoAceptable {
  readonly documento: LegalDocumentKey;
  readonly version: string;
}

export type AceptacionResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: AuthErrorCode; readonly message: string };

export function esDocumentoLegal(valor: string): valor is LegalDocumentKey {
  return Object.prototype.hasOwnProperty.call(LEGAL_DOCUMENTS, valor);
}

/** Every document at its CURRENT version: what a fully up-to-date user has accepted. */
export function documentosVigentes(): readonly DocumentoAceptable[] {
  return (Object.keys(LEGAL_DOCUMENTS) as LegalDocumentKey[]).map((documento) => ({
    documento,
    version: LEGAL_DOCUMENTS[documento].version,
  }));
}

/** Current documents (document + version) that `aceptadas` does not contain. */
export function calcularPendientes(
  aceptadas: readonly DocumentoAceptable[],
): readonly DocumentoAceptable[] {
  const hechas = new Set(aceptadas.map((a) => `${a.documento}@${a.version}`));
  return documentosVigentes().filter(
    (d) => !hechas.has(`${d.documento}@${d.version}`),
  );
}

/** Paths the gate never redirects: login, the legal pages and the acceptance page itself. */
export function esRutaSinGate(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    isLegalPath(pathname) ||
    pathname === ACEPTAR_TERMINOS_PATH ||
    pathname.startsWith(`${ACEPTAR_TERMINOS_PATH}/`)
  );
}

/**
 * A post-acceptance destination is only ever a same-site absolute path. Anything else (another
 * origin, protocol-relative `//host`, backslashes, a gate-exempt path that would bounce the
 * user back) falls back to the dashboard: an open redirect is never the price of a gate.
 */
export function sanearDestino(destino: string | null | undefined): string {
  if (typeof destino !== "string" || destino.length === 0 || destino.length > 512) {
    return DESTINO_POR_DEFECTO;
  }
  if (!destino.startsWith("/") || destino.startsWith("//") || destino.includes("\\")) {
    return DESTINO_POR_DEFECTO;
  }
  if (/[\u0000-\u001f]/.test(destino)) return DESTINO_POR_DEFECTO;
  const ruta = destino.split(/[?#]/)[0] ?? "";
  if (esRutaSinGate(ruta)) return DESTINO_POR_DEFECTO;
  return destino;
}

/**
 * The gate's whole decision as a pure function: the URL to redirect to, or `null` to let the
 * request through. Never redirects exempt paths, never redirects without pending documents.
 */
export function decidirGateAceptacion(entrada: {
  readonly pathname: string;
  readonly search?: string;
  readonly pendientes: readonly DocumentoAceptable[];
}): string | null {
  if (entrada.pendientes.length === 0) return null;
  if (esRutaSinGate(entrada.pathname)) return null;
  const destino = sanearDestino(`${entrada.pathname}${entrada.search ?? ""}`);
  return `${ACEPTAR_TERMINOS_PATH}?next=${encodeURIComponent(destino)}`;
}
