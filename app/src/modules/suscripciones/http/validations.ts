/** Stable transport codes (NOT business-catalog codes), mirroring the sibling modules. */
export const SESION_INVALIDA = "SESION_INVALIDA";
export const SUSCRIPCION_NO_AUTORIZADO = "SUSCRIPCION_NO_AUTORIZADO";

const MENSAJES_TRANSPORTE: Record<string, string> = {
  [SESION_INVALIDA]: "Sesión no válida o expirada",
  [SUSCRIPCION_NO_AUTORIZADO]:
    "No tienes permisos para ver la suscripción de la empresa.",
};

export function mensajeTransporte(code: string): string {
  return MENSAJES_TRANSPORTE[code] ?? "Error";
}
