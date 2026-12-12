/**
 * Ley 172-13 anonymization rule for Cliente (data-lifecycle S2). Pure: no
 * Prisma, Next.js, React or Supabase imports (ADR-013).
 *
 * Personal fields of Cliente: nombre, telefono, direccion, identificacionFiscal
 * (the table has no other personal column; there is no `contacto`).
 *
 *  - COMPLETA: the client has NO fiscal document (no Venta, Factura,
 *    NotaCredito or NotaDebito, in any state). Every personal field is replaced
 *    by a neutral placeholder, the fiscal ID is nulled (frees the unique
 *    RNC/cedula slot), the row is inactive and its credit profile is reset so the
 *    "credit requires fiscal ID" invariant (R5) still holds.
 *  - PARCIAL: the client HAS fiscal documents. `nombre` and `identificacionFiscal`
 *    stay: invoice print, sale/payment lists and the 607/608 SQL read them live
 *    (see README "Anonymization"). `telefono` and `direccion` are read by no
 *    fiscal output and are replaced. The row becomes inactive.
 *
 * Idempotency has no extra column: an inactive row whose telefono and direccion
 * are the placeholder is "already anonymized" (inactive rows cannot be edited).
 */

import { TIPO_CLIENTE, type Cliente, type TipoCliente } from "./cliente";

export const ANONIMIZADO_NOMBRE = "Cliente anonimizado";
export const ANONIMIZADO_CAMPO = "ANONIMIZADO";

/** Fixed audit reason: never carries personal data (S3). */
export const MOTIVO_AUDITORIA_ANONIMIZACION = "cliente.anonimizado.ley-172-13";

export type ModoAnonimizacion = "COMPLETA" | "PARCIAL";

export type CampoAnonimizable =
  | "nombre"
  | "telefono"
  | "direccion"
  | "identificacionFiscal";

export type PatchAnonimizacion = {
  readonly nombre?: string;
  readonly telefono: string;
  readonly direccion: string;
  readonly identificacionFiscal?: null;
  readonly activo: false;
  readonly creditoHabilitado?: false;
  readonly limiteCredito?: string;
  readonly tipoCliente?: TipoCliente;
};

export type PlanAnonimizacion = {
  readonly modo: ModoAnonimizacion;
  readonly patch: PatchAnonimizacion;
  /** Field names touched, for the audit row (never values). */
  readonly campos: readonly string[];
  /** Personal fields deliberately kept (fiscal documents read them). */
  readonly conservados: readonly CampoAnonimizable[];
};

/** Consumidor Final is the fiscal anchor of the empresa: never anonymized. */
export function esAnonimizable(cliente: Pick<Cliente, "esConsumidorFinal">): boolean {
  return !cliente.esConsumidorFinal;
}

/**
 * Fold for comparisons of user text: NFD, strip combining marks, Spanish
 * lower-casing, trim, collapse whitespace runs. Local on purpose (never imports
 * another module's normalizer).
 */
function plegarTexto(valor: string): string {
  return valor
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("es")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * V2-1: the reserved placeholder literal (case-, accent- and trim-insensitive).
 * `estaAnonimizado` reads this literal as the "already anonymized" marker, so no
 * user-entered telefono/direccion may ever hold it.
 */
export function esMarcadorAnonimizacion(valor: string): boolean {
  return plegarTexto(valor) === plegarTexto(ANONIMIZADO_CAMPO);
}

/**
 * V2-6: typed confirmation for Anonimizar. True when the text the admin typed
 * names the client (case, accent, NFC/NFD, outer and repeated spaces ignored).
 * Blank never matches. UX safeguard only; the server action stays the authority.
 */
export function coincideConfirmacionNombre(typed: string, nombre: string): boolean {
  const escrito = plegarTexto(typed);
  return escrito.length > 0 && escrito === plegarTexto(nombre);
}

export function estaAnonimizado(
  cliente: Pick<Cliente, "activo" | "telefono" | "direccion">,
): boolean {
  return (
    !cliente.activo &&
    cliente.telefono === ANONIMIZADO_CAMPO &&
    cliente.direccion === ANONIMIZADO_CAMPO
  );
}

export function planificarAnonimizacion(
  tieneDocumentosFiscales: boolean,
): PlanAnonimizacion {
  if (tieneDocumentosFiscales) {
    return {
      modo: "PARCIAL",
      patch: {
        telefono: ANONIMIZADO_CAMPO,
        direccion: ANONIMIZADO_CAMPO,
        activo: false,
      },
      campos: ["telefono", "direccion", "activo"],
      conservados: ["nombre", "identificacionFiscal"],
    };
  }
  return {
    modo: "COMPLETA",
    patch: {
      nombre: ANONIMIZADO_NOMBRE,
      telefono: ANONIMIZADO_CAMPO,
      direccion: ANONIMIZADO_CAMPO,
      identificacionFiscal: null,
      activo: false,
      creditoHabilitado: false,
      limiteCredito: "0.00",
      tipoCliente: TIPO_CLIENTE.MINORISTA,
    },
    campos: [
      "nombre",
      "telefono",
      "direccion",
      "identificacionFiscal",
      "activo",
      "creditoHabilitado",
      "limiteCredito",
      "tipoCliente",
    ],
    conservados: [],
  };
}
