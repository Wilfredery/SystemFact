import {
  AJUSTES_CONTRASTE_INSUFICIENTE,
  AJUSTES_ERROR_CODES,
  AJUSTES_HEX_INVALIDO,
  AJUSTES_NO_AUTORIZADO,
  AJUSTES_SESION_INVALIDA,
  AJUSTES_VALIDACION,
  AJUSTES_CONFLICTO_VERSION,
  messageFor,
} from "./errores";

describe("ajustes error catalog", () => {
  it("every published code resolves to a non-empty stable Spanish message", () => {
    expect(AJUSTES_ERROR_CODES).toEqual([
      AJUSTES_SESION_INVALIDA,
      AJUSTES_NO_AUTORIZADO,
      AJUSTES_VALIDACION,
      AJUSTES_HEX_INVALIDO,
      AJUSTES_CONTRASTE_INSUFICIENTE,
      AJUSTES_CONFLICTO_VERSION,
    ]);
    for (const code of AJUSTES_ERROR_CODES) {
      const mensaje = messageFor(code);
      expect(mensaje.length).toBeGreaterThan(0);
      expect(mensaje).not.toMatch(/at .*\.ts|Prisma|P2002|Error:/);
    }
  });
});
