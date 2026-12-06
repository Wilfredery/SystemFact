import { MENSAJE_MARGEN_INVALIDO, esMargenValido } from "./productos-filtros";

describe("esMargenValido", () => {
  it.each(["", "  ", "0", "30", "999.99", "0.5", " 12.5 "])("accepts %j", (v) => {
    expect(esMargenValido(v)).toBe(true);
  });

  it.each(["-1", "1000", "12.345", "abc", "1.", "1,5", "999.995"])("rejects %j", (v) => {
    expect(esMargenValido(v)).toBe(false);
  });

  it("explains the rule in Spanish", () => {
    expect(MENSAJE_MARGEN_INVALIDO).toBe(
      "Margen inválido: de 0 a 999.99 con hasta 2 decimales",
    );
  });
});
