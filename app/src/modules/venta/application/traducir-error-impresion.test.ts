/**
 * Mapper unit tests (audit M6): every adapter failure becomes the ONE catalog
 * code IMPRESION_NO_DISPONIBLE; adapter code/message never reach the result.
 */
import { messageFor } from "../domain/errors";
import type {
  ReciboTcpErrorCode,
  ResultadoEnvio,
} from "../infrastructure/recibo80-tcp";
import { traducirErrorImpresionTcp } from "./traducir-error-impresion";

const CODIGOS: readonly ReciboTcpErrorCode[] = [
  "TARGET_INVALIDO",
  "TARGET_BLOQUEADO",
  "TIMEOUT_CONEXION",
  "ERROR_TRANSPORTE",
];

describe("traducirErrorImpresionTcp", () => {
  it("passes a successful send through as ok", () => {
    const entrada: ResultadoEnvio = { ok: true, bytesEscritos: 42 };
    expect(traducirErrorImpresionTcp(entrada)).toEqual({ ok: true, data: undefined });
  });

  it.each(CODIGOS)("maps adapter code %s to IMPRESION_NO_DISPONIBLE", (code) => {
    const r = traducirErrorImpresionTcp({
      ok: false,
      code,
      message: "fallo con 192.168.1.50:9100",
    });
    expect(r).toEqual({
      ok: false,
      code: "IMPRESION_NO_DISPONIBLE",
      message: messageFor("IMPRESION_NO_DISPONIBLE"),
    });
  });

  it.each(CODIGOS)("never leaks the adapter message or code (%s)", (code) => {
    const r = traducirErrorImpresionTcp({
      ok: false,
      code,
      message: "no se pudo conectar a 192.168.1.50",
    });
    const texto = JSON.stringify(r);
    expect(texto).not.toContain("192.168.1.50");
    expect(texto).not.toContain("no se pudo conectar");
    expect(texto).not.toContain(code);
  });
});
