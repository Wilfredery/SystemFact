import type { Cliente } from "../domain/cliente";
import { estaAnonimizado } from "../domain/anonimizacion";
import { type ClienteErrorCode } from "../domain/errors";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ClienteErrorCode; message: string } };

// One named group per capability (owner L9: Operador and Despachador are
// view-only, Administrador manages), so a future change of who may do what is a
// one-line edit here. Screens and actions read these groups, never a literal
// role name.
//
// View: list and read clients. Operador and Despachador sell and collect, so
// they must see the client list even though they cannot change it.
export const ROLES_VER_CLIENTES = ["Administrador", "Operador", "Despachador"];

// Manage: create and edit the ordinary fields (owner L9 / screens plan Step 3).
export const ROLES_GESTION_CLIENTES = ["Administrador"];

// Credit fields (creditoHabilitado, limiteCredito, plazoCreditoDias,
// tipoCliente) are Administrador-only even in view mode, and enforced
// SERVER-SIDE inside the transaction — never by hiding UI controls.
export const ROLES_GESTION_CREDITO = ["Administrador"];

// Deactivation is a lifecycle decision with fiscal history consequences.
// Single source now lives in the tenant module (billing PR3b); re-exported so the
// per-client export's import stays stable.
export { ROLES_ADMIN_ONLY } from "@/modules/tenant/http/shared";

export function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function error(code: ClienteErrorCode, message: string): ActionResult<never> {
  return { ok: false, error: { code, message } };
}

/**
 * Explicit read DTO — Prisma models and the raw `decimal.js` Decimal never
 * cross the HTTP boundary. Money serializes as a fixed-point STRING so a client
 * cannot round-trip it through a float. `creditoHabilitado` and `tipoCliente`
 * cross for every view role (the POS derives the sale form from the type), but
 * the credit TERMS are Administrador-only: both are NULLABLE and are null
 * whenever the caller lacks `ROLES_GESTION_CREDITO`. Nullable — not optional —
 * so an authorized caller cannot produce an `undefined` row by omission.
 */
export type ClienteDto = {
  id: number;
  nombre: string;
  telefono: string;
  direccion: string;
  identificacionFiscal: string | null;
  tipoCliente: string;
  esConsumidorFinal: boolean;
  creditoHabilitado: boolean;
  /** Fixed-point money string, or null when the caller may not see credit terms. */
  limiteCredito: string | null;
  /** Credit term in days, or null when the caller may not see credit terms. */
  plazoCreditoDias: number | null;
  activo: boolean;
  /** Ley 172-13: derived (inactive + placeholder telefono/direccion); no column. */
  anonimizado: boolean;
  version: number;
};

/**
 * `verCredito` is REQUIRED and has no default: the projection must fail closed.
 * It is decided by `ROLES_GESTION_CREDITO` inside the caller's own transaction
 * (read AND write paths), never by "the operation succeeded" and never by a
 * literal `true` — either would re-open the credit-term leak the moment a role
 * group widens.
 */
export function toDto(c: Cliente, verCredito: boolean): ClienteDto {
  return {
    id: c.id,
    nombre: c.nombre,
    telefono: c.telefono,
    direccion: c.direccion,
    identificacionFiscal: c.identificacionFiscal,
    tipoCliente: c.tipoCliente,
    esConsumidorFinal: c.esConsumidorFinal,
    creditoHabilitado: c.creditoHabilitado,
    limiteCredito: verCredito ? c.limiteCredito.toFixed(2) : null,
    plazoCreditoDias: verCredito ? c.plazoCreditoDias : null,
    activo: c.activo,
    anonimizado: estaAnonimizado(c),
    version: c.version,
  };
}
