/**
 * Signed public invoice link (factura-pdf-qr S4/S13). Pure domain: only
 * `node:crypto`; keys are PARAMETERS (the caller reads env, never this file).
 *
 * Segment: `<version>.<empresaId>.<sucursalId>.<facturaId>.<mac>` where
 * `mac = base64url(HMAC-SHA256(key_version, "factura-pdf:v1|e|s|f"))`.
 * `version` is the key id and is NOT part of the MAC input.
 *
 * Key policy (documented choice): a key shorter than 32 bytes is a
 * configuration defect. Building THROWS {@link FacturaEnlaceClaveCortaError};
 * verifying treats such a key as "not found" (`{ ok: false }`, never a throw),
 * so a public request can never crash the route.
 *
 * Verification is strict and runs entirely BEFORE any database access.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const PREFIJO_MAC_ENLACE = "factura-pdf:v1|";
export const LONGITUD_MAXIMA_SEGMENTO = 120;
export const LONGITUD_MINIMA_CLAVE = 32;
const LONGITUD_MAC = 43;
const MAX_ID = 2147483647;

const RE_VERSION = /^[a-z0-9]{1,8}$/;
const RE_ID = /^[1-9][0-9]{0,9}$/;
const RE_MAC = /^[A-Za-z0-9_-]{43}$/;

export class FacturaEnlaceClaveCortaError extends Error {
  constructor() {
    super("FACTURA_ENLACE_CLAVE_CORTA");
    this.name = "FacturaEnlaceClaveCortaError";
  }
}

export class FacturaEnlaceDatosInvalidosError extends Error {
  constructor() {
    super("FACTURA_ENLACE_DATOS_INVALIDOS");
    this.name = "FacturaEnlaceDatosInvalidosError";
  }
}

export interface DatosEnlace {
  readonly version: string;
  readonly empresaId: number;
  readonly sucursalId: number;
  readonly facturaId: number;
}

export type ResultadoVerificacionEnlace =
  | {
      readonly ok: true;
      readonly empresaId: number;
      readonly sucursalId: number;
      readonly facturaId: number;
    }
  | { readonly ok: false };

function calcularMac(
  clave: Uint8Array,
  empresaId: number | string,
  sucursalId: number | string,
  facturaId: number | string,
): string {
  return createHmac("sha256", clave)
    .update(`${PREFIJO_MAC_ENLACE}${empresaId}|${sucursalId}|${facturaId}`)
    .digest("base64url");
}

function idCanonico(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= MAX_ID;
}

export function construirSegmentoEnlace(datos: DatosEnlace, clave: Uint8Array): string {
  if (clave.length < LONGITUD_MINIMA_CLAVE) throw new FacturaEnlaceClaveCortaError();
  if (
    !RE_VERSION.test(datos.version) ||
    !idCanonico(datos.empresaId) ||
    !idCanonico(datos.sucursalId) ||
    !idCanonico(datos.facturaId)
  ) {
    throw new FacturaEnlaceDatosInvalidosError();
  }
  const mac = calcularMac(clave, datos.empresaId, datos.sucursalId, datos.facturaId);
  return `${datos.version}.${datos.empresaId}.${datos.sucursalId}.${datos.facturaId}.${mac}`;
}

export function construirRutaEnlace(segmento: string): string {
  return `/f/${segmento}`;
}

const FALLO: ResultadoVerificacionEnlace = { ok: false };

export function verificarSegmentoEnlace(
  segmento: string,
  claves: ReadonlyMap<string, Uint8Array>,
): ResultadoVerificacionEnlace {
  if (typeof segmento !== "string" || segmento.length > LONGITUD_MAXIMA_SEGMENTO) return FALLO;
  const partes = segmento.split(".");
  if (partes.length !== 5) return FALLO;
  const [version, e, s, f, mac] = partes;
  if (!RE_VERSION.test(version)) return FALLO;
  if (!RE_ID.test(e) || !RE_ID.test(s) || !RE_ID.test(f)) return FALLO;
  const empresaId = Number(e);
  const sucursalId = Number(s);
  const facturaId = Number(f);
  if (empresaId > MAX_ID || sucursalId > MAX_ID || facturaId > MAX_ID) return FALLO;
  if (mac.length !== LONGITUD_MAC || !RE_MAC.test(mac)) return FALLO;

  const clave = claves.get(version);
  if (clave === undefined || clave.length < LONGITUD_MINIMA_CLAVE) return FALLO;

  // Compare the canonical text forms (also rejects non-canonical trailing
  // base64url bits), on equal-length buffers.
  const esperado = Buffer.from(calcularMac(clave, empresaId, sucursalId, facturaId), "utf8");
  const recibido = Buffer.from(mac, "utf8");
  if (esperado.length !== recibido.length || !timingSafeEqual(esperado, recibido)) return FALLO;
  return { ok: true, empresaId, sucursalId, facturaId };
}
