/** Stable transport codes (NOT business-catalog codes), mirroring the sibling modules. */
export const SESION_INVALIDA = "SESION_INVALIDA";
export const SUSCRIPCION_NO_AUTORIZADO = "SUSCRIPCION_NO_AUTORIZADO";
export const EXPORTAR_DATOS_NO_AUTORIZADO = "EXPORTAR_DATOS_NO_AUTORIZADO";
export const EXPORTACION_FALLIDA = "EXPORTACION_FALLIDA";

const MENSAJES_TRANSPORTE: Record<string, string> = {
  [SESION_INVALIDA]: "Sesión no válida o expirada",
  [SUSCRIPCION_NO_AUTORIZADO]:
    "No tienes permisos para ver la suscripción de la empresa.",
  [EXPORTAR_DATOS_NO_AUTORIZADO]:
    "Solo el administrador de la empresa puede descargar los datos.",
  [EXPORTACION_FALLIDA]:
    "No se pudo generar la exportación. Intenta de nuevo; si sigue fallando, contacta a soporte.",
};

export function mensajeTransporte(code: string): string {
  return MENSAJES_TRANSPORTE[code] ?? "Error";
}
