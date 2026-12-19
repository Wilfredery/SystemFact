/**
 * Cobros transport error codes + messages — deliberately ZOD-FREE.
 *
 * Client screens import these constants. They used to live next to the Zod
 * schemas in `validations.ts`, which dragged the whole Zod runtime (~89 KB gzip)
 * into the first-load JS of every cobros screen (refactor audit B1,
 * odd/tasks/refactor-optimizacion.md). `validations.ts` re-exports them so server
 * code keeps one import path.
 */

/** Stable transport codes (not part of the domain business catalog). */
export const VALIDATION_ERROR = "VALIDATION_ERROR";
export const SESION_INVALIDA = "SESION_INVALIDA";
/** Client-side only: the action call itself failed (network, server crash). Same
 *  boundary convention as the devolucion/venta transport catalogs. */
export const CONEXION_FALLIDA = "CONEXION_FALLIDA";

const MENSAJES_TRANSPORTE: Record<string, string> = {
  [VALIDATION_ERROR]: "Datos de entrada inválidos",
  [SESION_INVALIDA]: "Sesión no válida o expirada",
  [CONEXION_FALLIDA]:
    "No se pudo cargar la información. Revise su conexión e intente de nuevo.",
};

export function mensajeTransporte(code: string): string {
  return MENSAJES_TRANSPORTE[code] ?? "Error";
}
