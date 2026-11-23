import {
  ANONIMIZADO_CAMPO,
  ANONIMIZADO_NOMBRE,
  MOTIVO_AUDITORIA_ANONIMIZACION,
  esAnonimizable,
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
});
