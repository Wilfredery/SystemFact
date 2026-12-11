/**
 * Stable business error codes for the cancellation flow (billing PR4, D5), mirroring
 * the cliente module's catalog shape: codes are versioned with the domain, user
 * messages are Spanish UI copy, and no adapter invents ad-hoc strings.
 */

export type CancelacionErrorCode =
  | "SUSCRIPCION_NO_ENCONTRADA"
  | "CANCELACION_YA_PROGRAMADA"
  | "CANCELACION_YA_FINALIZADA"
  | "CANCELACION_NO_PROGRAMADA"
  | "CANCELACION_VENTANA_CERRADA"
  | "CONFIGURACION_INCOMPLETA";

const MENSAJES: Record<CancelacionErrorCode, string> = {
  SUSCRIPCION_NO_ENCONTRADA:
    "No se encontró la suscripción de tu empresa; contacta a soporte.",
  CANCELACION_YA_PROGRAMADA: "Tu cancelación ya está programada.",
  CANCELACION_YA_FINALIZADA: "Tu suscripción ya está cancelada.",
  CANCELACION_NO_PROGRAMADA: "No tienes una cancelación programada.",
  CANCELACION_VENTANA_CERRADA:
    "La cancelación ya es efectiva; contacta a soporte.",
  CONFIGURACION_INCOMPLETA:
    "La configuración del servicio está incompleta; contacta a soporte.",
};

export function mensajeCancelacionPara(code: CancelacionErrorCode): string {
  return MENSAJES[code];
}
