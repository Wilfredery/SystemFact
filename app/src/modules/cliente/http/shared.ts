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
 * cannot round-trip it through a float. Credit fields are carried so 5b/5c/6
 * read them without re-plumbing (listing/detail projection requirement).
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
  limiteCredito: string;
  plazoCreditoDias: number;
  activo: boolean;
  /** Ley 172-13: derived (inactive + placeholder telefono/direccion); no column. */
  anonimizado: boolean;
  version: number;
};

export function toDto(c: Cliente): ClienteDto {
  return {
    id: c.id,
    nombre: c.nombre,
    telefono: c.telefono,
    direccion: c.direccion,
    identificacionFiscal: c.identificacionFiscal,
    tipoCliente: c.tipoCliente,
    esConsumidorFinal: c.esConsumidorFinal,
    creditoHabilitado: c.creditoHabilitado,
    limiteCredito: c.limiteCredito.toFixed(2),
    plazoCreditoDias: c.plazoCreditoDias,
    activo: c.activo,
    anonimizado: estaAnonimizado(c),
    version: c.version,
  };
}
