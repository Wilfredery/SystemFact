import type { AjustesErrorCode } from "../domain/errores";
import type { PersonalizacionEmpresaDto } from "../application/ajustes";

export type ActionResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly error: { readonly code: AjustesErrorCode; readonly message: string };
    };

export function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function error(
  code: AjustesErrorCode,
  message: string,
): ActionResult<never> {
  return { ok: false, error: { code, message } };
}

export type { PersonalizacionEmpresaDto };
