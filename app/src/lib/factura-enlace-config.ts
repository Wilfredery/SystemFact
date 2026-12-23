/**
 * Public invoice link config (factura-pdf-qr S4/S11/S13c).
 *
 * Environment variables (server-only, never in the repo; documented in the CHANGELOG and here,
 * the example env file is intentionally not touched by this change):
 *
 * - `FACTURA_PDF_PUBLICO`            feature flag; ONLY the exact string "true" enables it.
 *                                    Default OFF: the `/f/<segmento>` route answers the generic 404.
 * - `FACTURA_LINK_KEY_VERSION`       id of the CURRENT signing key, /^[a-z0-9]{1,8}$/ (e.g. "v1").
 * - `FACTURA_LINK_KEY_<ID>`          base64url secret (>= 32 bytes once decoded) for that id, where
 *                                    <ID> is the id in UPPER case (e.g. `FACTURA_LINK_KEY_V1`).
 * - `FACTURA_LINK_KEY_PREVIOUS_VERSION` optional id of the PREVIOUS key (rotation window); its secret
 *                                    lives in its own `FACTURA_LINK_KEY_<ID>`. Rotating without a
 *                                    previous key = kill switch for every printed link.
 *
 * - `APP_PUBLIC_ORIGIN`             canonical public ORIGIN of the app (T6), e.g. `https://systemfact.vercel.app`.
 *                                    Server-only; the receipt QR link is minted on it (never on the
 *                                    client's `window.location.origin`). https only (http only for
 *                                    localhost), no path/query/credentials. Missing or invalid = the
 *                                    receipt keeps the old authenticated QR (fail closed).
 *
 * Flag ON with a missing/short/undecodable key (or an inconsistent previous key) is reported as
 * `mal_configurado` with a closed `motivo` code: the route answers the generic 404 and logs ONE
 * line carrying the code only — never a secret value. This loader never throws.
 */

import { LONGITUD_MINIMA_CLAVE } from "@/modules/venta/domain/factura-enlace";

export type MotivoConfigEnlace =
  | "version_invalida"
  | "clave_actual_invalida"
  | "version_previa_invalida"
  | "clave_previa_invalida";

export type ConfigEnlace =
  | { readonly estado: "desactivado" }
  | { readonly estado: "mal_configurado"; readonly motivo: MotivoConfigEnlace }
  | {
      readonly estado: "activo";
      readonly claves: ReadonlyMap<string, Uint8Array>;
      /** Id of the CURRENT signing key (the one new links are minted with). */
      readonly versionActual: string;
    };

type EntornoLectura = Readonly<Record<string, string | undefined>>;

const RE_VERSION = /^[a-z0-9]{1,8}$/;
const RE_BASE64URL = /^[A-Za-z0-9_-]+$/;

function decodificarClave(valor: string | undefined): Uint8Array | null {
  if (valor === undefined || !RE_BASE64URL.test(valor)) return null;
  const bytes = Buffer.from(valor, "base64url");
  if (bytes.length < LONGITUD_MINIMA_CLAVE) return null;
  return new Uint8Array(bytes);
}

function nombreVariableClave(version: string): string {
  return `FACTURA_LINK_KEY_${version.toUpperCase()}`;
}

export function cargarConfigEnlace(entorno: EntornoLectura = process.env): ConfigEnlace {
  if (entorno.FACTURA_PDF_PUBLICO !== "true") return { estado: "desactivado" };

  const version = entorno.FACTURA_LINK_KEY_VERSION;
  if (version === undefined || !RE_VERSION.test(version)) {
    return { estado: "mal_configurado", motivo: "version_invalida" };
  }
  const actual = decodificarClave(entorno[nombreVariableClave(version)]);
  if (actual === null) return { estado: "mal_configurado", motivo: "clave_actual_invalida" };

  const claves = new Map<string, Uint8Array>([[version, actual]]);

  const previa = entorno.FACTURA_LINK_KEY_PREVIOUS_VERSION;
  if (previa !== undefined && previa !== "") {
    if (!RE_VERSION.test(previa) || previa === version) {
      return { estado: "mal_configurado", motivo: "version_previa_invalida" };
    }
    const clavePrevia = decodificarClave(entorno[nombreVariableClave(previa)]);
    if (clavePrevia === null) {
      return { estado: "mal_configurado", motivo: "clave_previa_invalida" };
    }
    claves.set(previa, clavePrevia);
  }

  return { estado: "activo", claves, versionActual: version };
}

/**
 * Normalizes a candidate public origin to `scheme://host[:port]` (no trailing slash), or `null`.
 * Accepts https, or http only for localhost / 127.0.0.1; rejects paths, queries, fragments and
 * credentials. Pure; never throws.
 */
export function normalizarOrigenPublico(valor: string | null | undefined): string | null {
  if (typeof valor !== "string" || valor === "") return null;
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.search !== "" || url.hash !== "" || (url.pathname !== "/" && url.pathname !== "")) return null;
  return url.origin;
}

export function cargarOrigenPublico(entorno: EntornoLectura = process.env): string | null {
  return normalizarOrigenPublico(entorno.APP_PUBLIC_ORIGIN);
}
