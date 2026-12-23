import { DIAS_VIGENCIA_ENLACE, evaluarValidezEnlace } from "./factura-enlace-validez";

const emision = new Date("2026-12-01T15:30:00.000Z");
const MS_DIA = 24 * 60 * 60 * 1000;
const base = {
  fechaEmision: emision,
  ahora: emision,
  estadoFactura: "VIGENTE" as const,
  empresaActiva: true,
  clienteAnonimizado: false,
  revocadoPorAdmin: false,
};

describe("evaluarValidezEnlace", () => {
  it("DIAS_VIGENCIA_ENLACE is 30 (S2 owner decision)", () => {
    expect(DIAS_VIGENCIA_ENLACE).toBe(30);
  });

  it("is valid at emission", () => {
    expect(evaluarValidezEnlace(base)).toEqual({ valido: true });
  });

  it("is valid at exactly emission + 30 days", () => {
    const ahora = new Date(emision.getTime() + 30 * MS_DIA);
    expect(evaluarValidezEnlace({ ...base, ahora })).toEqual({ valido: true });
  });

  it("is invalid 1 ms after emission + 30 days", () => {
    const ahora = new Date(emision.getTime() + 30 * MS_DIA + 1);
    expect(evaluarValidezEnlace({ ...base, ahora })).toEqual({ valido: false });
  });

  it("is invalid when now is before emission (clock skew, fail-closed)", () => {
    const ahora = new Date(emision.getTime() - 1);
    expect(evaluarValidezEnlace({ ...base, ahora })).toEqual({ valido: false });
  });

  it("rejects CANCELADA and ANULADA", () => {
    expect(evaluarValidezEnlace({ ...base, estadoFactura: "CANCELADA" })).toEqual({ valido: false });
    expect(evaluarValidezEnlace({ ...base, estadoFactura: "ANULADA" })).toEqual({ valido: false });
  });

  it("rejects inactive company, anonymized client and admin revoke", () => {
    expect(evaluarValidezEnlace({ ...base, empresaActiva: false })).toEqual({ valido: false });
    expect(evaluarValidezEnlace({ ...base, clienteAnonimizado: true })).toEqual({ valido: false });
    expect(evaluarValidezEnlace({ ...base, revocadoPorAdmin: true })).toEqual({ valido: false });
  });

  it("fails closed on invalid dates and unknown state", () => {
    expect(evaluarValidezEnlace({ ...base, ahora: new Date("x") })).toEqual({ valido: false });
    expect(evaluarValidezEnlace({ ...base, fechaEmision: new Date("x") })).toEqual({ valido: false });
    expect(
      evaluarValidezEnlace({ ...base, estadoFactura: "OTRO" as unknown as "VIGENTE" }),
    ).toEqual({ valido: false });
  });

  it("returns only { valido } (no reason)", () => {
    expect(Object.keys(evaluarValidezEnlace({ ...base, revocadoPorAdmin: true }))).toEqual(["valido"]);
  });
});
