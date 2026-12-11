import { createHmac } from "node:crypto";
import { verificarFirmaPaddle, extraerFirmaPaddle } from "./firma-paddle";

/**
 * odd/tasks/billing-feature.md v4 A3: the webhook route processes ONLY events whose
 * Paddle-Signature verifies (HMAC-SHA256 over `ts:<rawBody>` with the webhook secret).
 * Pure domain: the caller supplies the raw body, header and secret; no fetch, no DB.
 */

const SECRETO = "pdl_ntfset_test_secret";

function firmaValida(cuerpo: string, ts: string, secreto = SECRETO): string {
  return createHmac("sha256", secreto).update(`${ts}:${cuerpo}`).digest("hex");
}

const CUERPO = '{"event_type":"subscription_activated"}';

describe("extraerFirmaPaddle", () => {
  it("parses the h1=..;ts=.. header shape", () => {
    expect(
      extraerFirmaPaddle(`h1=${firmaValida(CUERPO, "1700000000")};ts=1700000000`),
    ).toEqual({ firma: firmaValida(CUERPO, "1700000000"), ts: "1700000000" });
  });

  it("returns null on a malformed header", () => {
    expect(extraerFirmaPaddle("not-a-signature")).toBeNull();
    expect(extraerFirmaPaddle("h1=abc")).toBeNull();
  });
});

describe("verificarFirmaPaddle", () => {
  it("accepts a correctly signed event", () => {
    const resultado = verificarFirmaPaddle({
      cuerpo: CUERPO,
      firmaHeader: `h1=${firmaValida(CUERPO, "1700000000")};ts=1700000000`,
      secreto: SECRETO,
      ahoraMs: 1_700_000_300_000,
    });
    expect(resultado.ok).toBe(true);
  });

  it("refuses a signature computed with a different secret", () => {
    const resultado = verificarFirmaPaddle({
      cuerpo: CUERPO,
      firmaHeader: `h1=${firmaValida(CUERPO, "1700000000", "otro-secreto")};ts=1700000000`,
      secreto: SECRETO,
      ahoraMs: 1_700_000_300_000,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.code).toBe("SUSCRIPCION_FIRMA_INVALIDA");
  });

  it("refuses an event older than the replay window (replay protection)", () => {
    const resultado = verificarFirmaPaddle({
      cuerpo: CUERPO,
      firmaHeader: `h1=${firmaValida(CUERPO, "1699990000")};ts=1699990000`,
      secreto: SECRETO,
      ahoraMs: 1_700_000_300_000,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.code).toBe("SUSCRIPCION_FIRMA_EXPIRADA");
  });

  it("refuses a malformed header", () => {
    const resultado = verificarFirmaPaddle({
      cuerpo: CUERPO,
      firmaHeader: "garbage",
      secreto: SECRETO,
      ahoraMs: 1_700_000_300_000,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.code).toBe("SUSCRIPCION_FIRMA_INVALIDA");
  });
});
