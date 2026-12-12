import {
  ANONIMIZADO_CAMPO,
  ANONIMIZADO_NOMBRE,
  MOTIVO_AUDITORIA_ANONIMIZACION,
  coincideConfirmacionNombre,
  esAnonimizable,
  esMarcadorAnonimizacion,
  estaAnonimizado,
  planificarAnonimizacion,
} from "./anonimizacion";

describe("cliente/domain/anonimizacion (Ley 172-13)", () => {
  it("S2(a): no fiscal documents → COMPLETA, every personal field replaced, RNC slot freed, inactive", () => {
    const plan = planificarAnonimizacion(false);
    expect(plan.modo).toBe("COMPLETA");
    expect(plan.patch).toMatchObject({
      nombre: ANONIMIZADO_NOMBRE,
      telefono: ANONIMIZADO_CAMPO,
      direccion: ANONIMIZADO_CAMPO,
      identificacionFiscal: null,
      activo: false,
      creditoHabilitado: false,
      limiteCredito: "0.00",
      tipoCliente: "MINORISTA",
    });
    expect(plan.conservados).toEqual([]);
  });

  it("S2(b): with fiscal documents → PARCIAL keeps nombre and identificacionFiscal", () => {
    const plan = planificarAnonimizacion(true);
    expect(plan.modo).toBe("PARCIAL");
    expect(plan.patch).toEqual({
      telefono: ANONIMIZADO_CAMPO,
      direccion: ANONIMIZADO_CAMPO,
      activo: false,
    });
    expect(plan.patch).not.toHaveProperty("nombre");
    expect(plan.patch).not.toHaveProperty("identificacionFiscal");
    expect(plan.conservados).toEqual(["nombre", "identificacionFiscal"]);
  });

  it("placeholders and the audit reason carry no personal data", () => {
    expect(ANONIMIZADO_NOMBRE).not.toMatch(/\d/);
    expect(MOTIVO_AUDITORIA_ANONIMIZACION).toBe("cliente.anonimizado.ley-172-13");
  });

  it("S2(c): Consumidor Final is not anonymizable", () => {
    expect(esAnonimizable({ esConsumidorFinal: true })).toBe(false);
    expect(esAnonimizable({ esConsumidorFinal: false })).toBe(true);
  });

  it("S2(d): an inactive row with placeholder telefono/direccion is already anonymized (both modes)", () => {
    const base = { activo: false, telefono: ANONIMIZADO_CAMPO, direccion: ANONIMIZADO_CAMPO };
    expect(estaAnonimizado(base)).toBe(true);
    expect(estaAnonimizado({ ...base, activo: true })).toBe(false);
    expect(estaAnonimizado({ ...base, telefono: "809-555-0000" })).toBe(false);
    expect(estaAnonimizado({ ...base, direccion: "Av. 1" })).toBe(false);
  });

  it("V2-1: an ACTIVE row that holds the literal is NOT classified anonymized", () => {
    expect(
      estaAnonimizado({ activo: true, telefono: ANONIMIZADO_CAMPO, direccion: ANONIMIZADO_CAMPO }),
    ).toBe(false);
  });

  describe("esMarcadorAnonimizacion (V2-1: reserved literal)", () => {
    it.each(["ANONIMIZADO", "anonimizado", "  Anonimizado  ", "ANONIMIZADÓ", "anonimizadó\t"])(
      "%j is the reserved placeholder",
      (valor) => {
        expect(esMarcadorAnonimizacion(valor)).toBe(true);
      },
    );
    it.each(["809-555-0000", "Av. 1", "anonimizados", "no anonimizado", ""])(
      "%j is an ordinary value",
      (valor) => {
        expect(esMarcadorAnonimizacion(valor)).toBe(false);
      },
    );
  });

  describe("coincideConfirmacionNombre (V2-6: typed confirmation)", () => {
    it("matches case-insensitively", () => {
      expect(coincideConfirmacionNombre("acme srl", "Acme SRL")).toBe(true);
    });
    it("matches accent-insensitively, in both directions", () => {
      expect(coincideConfirmacionNombre("jose perez", "José Pérez")).toBe(true);
      expect(coincideConfirmacionNombre("José Pérez", "jose perez")).toBe(true);
    });
    it("treats NFC and NFD forms as the same text", () => {
      const nfd = "Jose\u0301 Pe\u0301rez";
      const nfc = "José Pérez";
      expect(coincideConfirmacionNombre(nfd, nfc)).toBe(true);
      expect(coincideConfirmacionNombre(nfc, nfd)).toBe(true);
    });
    it("trims and collapses repeated whitespace", () => {
      expect(coincideConfirmacionNombre("  Acme   SRL ", "Acme SRL")).toBe(true);
      expect(coincideConfirmacionNombre("Acme SRL", "Acme    SRL")).toBe(true);
    });
    it("a name made only of accented letters still needs the right letters", () => {
      expect(coincideConfirmacionNombre("aeiou", "áéíóú")).toBe(true);
      expect(coincideConfirmacionNombre("aeiuo", "áéíóú")).toBe(false);
    });
    it("a different or partial name does not match", () => {
      expect(coincideConfirmacionNombre("Acme", "Acme SRL")).toBe(false);
      expect(coincideConfirmacionNombre("Acme SRL 2", "Acme SRL")).toBe(false);
    });
    it("empty or blank typed text never matches, even for a blank name", () => {
      expect(coincideConfirmacionNombre("", "Acme SRL")).toBe(false);
      expect(coincideConfirmacionNombre("   ", "Acme SRL")).toBe(false);
      expect(coincideConfirmacionNombre("", "")).toBe(false);
      expect(coincideConfirmacionNombre("  ", "  ")).toBe(false);
    });
  });
});
