/**
 * Ajustes error catalog — stable codes versioned with the domain
 * (odd/tasks/ui-identity-arc.md S2/S3; AGENTS.md "Errors").
 *
 * Pure TypeScript. The HTTP adapters and use cases never inline a code; the
 * pure personalizacion module's HEX_INVALIDO/CONTRASTE_INSUFICIENTE map onto
 * the two catalog codes below. Prisma/DB errors never cross the action
 * boundary and are not catalog entries.
 */

export const AJUSTES_SESION_INVALIDA = "AJUSTES_SESION_INVALIDA";
export const AJUSTES_NO_AUTORIZADO = "AJUSTES_NO_AUTORIZADO";
export const AJUSTES_VALIDACION = "AJUSTES_VALIDACION";
export const AJUSTES_HEX_INVALIDO = "AJUSTES_HEX_INVALIDO";
export const AJUSTES_CONTRASTE_INSUFICIENTE = "AJUSTES_CONTRASTE_INSUFICIENTE";
export const AJUSTES_CONFLICTO_VERSION = "AJUSTES_CONFLICTO_VERSION";

export type AjustesErrorCode =
  | typeof AJUSTES_SESION_INVALIDA
  | typeof AJUSTES_NO_AUTORIZADO
  | typeof AJUSTES_VALIDACION
  | typeof AJUSTES_HEX_INVALIDO
  | typeof AJUSTES_CONTRASTE_INSUFICIENTE
  | typeof AJUSTES_CONFLICTO_VERSION;

export const AJUSTES_ERROR_CODES: readonly AjustesErrorCode[] = [
  AJUSTES_SESION_INVALIDA,
  AJUSTES_NO_AUTORIZADO,
  AJUSTES_VALIDACION,
  AJUSTES_HEX_INVALIDO,
  AJUSTES_CONTRASTE_INSUFICIENTE,
  AJUSTES_CONFLICTO_VERSION,
];

const MENSAJES: Readonly<Record<AjustesErrorCode, string>> = {
  [AJUSTES_SESION_INVALIDA]: "Sesión no válida",
  [AJUSTES_NO_AUTORIZADO]: "Solo un administrador puede cambiar el color de la empresa",
  [AJUSTES_VALIDACION]: "Los datos de Ajustes no son válidos",
  [AJUSTES_HEX_INVALIDO]: "El color debe ser un HEX válido (#RGB o #RRGGBB).",
  [AJUSTES_CONTRASTE_INSUFICIENTE]:
    "El color no alcanza el contraste mínimo de 4.5:1 para el texto previsto en esta zona.",
  [AJUSTES_CONFLICTO_VERSION]:
    "El color fue modificado por otro administrador; recargue e intente de nuevo.",
};

export function messageFor(code: AjustesErrorCode): string {
  return MENSAJES[code];
}

/** Application-layer result: typed success/error, never a thrown business outcome. */
export type ResultadoAjustes<T> =
  | { readonly ok: true; readonly valor: T }
  | {
      readonly ok: false;
      readonly codigo: AjustesErrorCode;
      readonly mensaje: string;
    };
