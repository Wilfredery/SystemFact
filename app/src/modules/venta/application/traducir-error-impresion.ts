/**
 * Frontera de errores de impresion TCP (audit M6, decision del dueno 2026-12-24).
 *
 * Los cuatro codigos del adaptador (`TARGET_INVALIDO`, `TARGET_BLOQUEADO`,
 * `TIMEOUT_CONEXION`, `ERROR_TRANSPORTE`) son INTERNOS al adaptador
 * `recibo80-tcp.ts` y NUNCA deben filtrarse a resultados de casos de uso: un
 * fallo de transporte es un solo resultado de negocio ("impresora no
 * disponible"). Esta funcion pura es la unica frontera: cualquier fallo se
 * traduce a `IMPRESION_NO_DISPONIBLE` con el mensaje del catalogo. El codigo y
 * el mensaje del adaptador se descartan a proposito (pueden contener datos del
 * host); un llamador futuro puede registrarlos en el log, nunca mostrarlos.
 *
 * Aun no hay llamador en produccion: este mapper es la frontera lista.
 */
import {
  IMPRESION_NO_DISPONIBLE,
  messageFor,
  type VentaResult,
} from "../domain/errors";
import type { ResultadoEnvio } from "../infrastructure/recibo80-tcp";

export function traducirErrorImpresionTcp(
  resultado: ResultadoEnvio,
): VentaResult<void> {
  if (resultado.ok) return { ok: true, data: undefined };
  return {
    ok: false,
    code: IMPRESION_NO_DISPONIBLE,
    message: messageFor(IMPRESION_NO_DISPONIBLE),
  };
}
