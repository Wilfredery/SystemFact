/**
 * Pure parser of the per-company global margin percentage (feature
 * pricing-margin, S3/S8): 0..999.99, up to 2 decimals, Decimal text only.
 */

import { CLAVE_MARGEN_GLOBAL, parsearMargenPorcentaje } from "./margen-porcentaje";

describe("CLAVE_MARGEN_GLOBAL", () => {
  it("is the ConfiguracionEmpresa key of the global margin", () => {
    expect(CLAVE_MARGEN_GLOBAL).toBe("MARGEN_GLOBAL_PCT");
  });
});

describe("parsearMargenPorcentaje", () => {
  it.each([
    ["0", "0"],
    ["30", "30"],
    ["30.5", "30.5"],
    ["30.50", "30.5"],
    ["0.5", "0.5"],
    ["999.99", "999.99"],
    ["  25  ", "25"],
    ["007", "7"],
  ])("accepts %j as canonical %j", (texto, valor) => {
    expect(parsearMargenPorcentaje(texto)).toEqual({ ok: true, valor });
  });

  it.each(["", "   ", "-1", "1000", "12.345", "abc", "1.", ".5", "1,5", "1e2", "+5", "1 0"])(
    "rejects %j",
    (texto) => {
      expect(parsearMargenPorcentaje(texto)).toEqual({ ok: false });
    },
  );
});
