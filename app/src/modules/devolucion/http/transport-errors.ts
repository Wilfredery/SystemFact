/**
 * Devolucion transport error codes + messages — deliberately ZOD-FREE.
 *
 * `ReturnForm` (client, reached from the POS) imports these constants. They used
 * to share a file with the Zod schemas, which pulled the Zod runtime into the
 * first-load JS of `/venta` (refactor audit B1, odd/tasks/refactor-optimizacion.md).
 * `validations.ts` re-exports them so server code keeps one import path.
 */

/** Stable HTTP/transport codes (not part of the domain business catalog). */
export const VALIDATION_ERROR = "VALIDATION_ERROR";
export const SESION_INVALIDA = "SESION_INVALIDA";
export const NO_AUTORIZADO = "NO_AUTORIZADO";
/** Client-side only: the action call itself failed (network, server crash). */
export const CONEXION_FALLIDA = "CONEXION_FALLIDA";
/**
 * Client-side only: the submit call failed, so the credit note MAY have been
 * issued (the response, not the write, may have been lost).
 */
export const RESULTADO_INCIERTO = "RESULTADO_INCIERTO";

/** Client form text for `VALIDATION_ERROR` (the generic catalog text is too vague for a form). */
export const MENSAJE_FORMULARIO_INCOMPLETO =
  "Complete el motivo y una cantidad válida en al menos una línea.";

const MENSAJES_TRANSPORTE: Record<string, string> = {
  [VALIDATION_ERROR]: "Datos de entrada inválidos",
  [SESION_INVALIDA]: "Sesión no válida o expirada",
  [NO_AUTORIZADO]: "No tiene permisos para realizar esta acción",
  [CONEXION_FALLIDA]:
    "No se pudo completar la operación. Revise su conexión e intente de nuevo.",
  [RESULTADO_INCIERTO]:
    "No se pudo confirmar si la nota de crédito fue emitida. Revise las devoluciones de esta venta antes de reintentar.",
};

export function mensajeTransporte(code: string): string {
  return MENSAJES_TRANSPORTE[code] ?? "Error";
}
