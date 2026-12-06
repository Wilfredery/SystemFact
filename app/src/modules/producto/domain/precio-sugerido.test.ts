/**
 * DB-free unit tests for the suggested sale price (pricing-margin T1, specs S1-S2, S6-S8).
 * `precioVenta` is stored NET of ITBIS (ITBIS is added per line at sale), so the
 * suggestion is net too; the ITBIS figures are a preview on top of it.
 */

import { calcularPrecioSugerido } from "./precio-sugerido";

describe("calcularPrecioSugerido", () => {
  it("S1: net price = average cost x (1 + margin%), ITBIS added after the margin", () => {
    const r = calcularPrecioSugerido({
      costoPromedio: "100.00",
      margenProducto: null,
      margenGlobal: "30",
      tasaItbis: "18",
    });
    expect(r).toEqual({
      ok: true,
      margenAplicado: "30",
      origenMargen: "GLOBAL",
      precioVentaSugerido: "130.00",
      itbisUnitario: "23.40",
      precioConItbis: "153.40",
    });
  });

  it("S1: rounds half-up to 2 decimals (cost 10.05 x 1.333 style cases)", () => {
    const r = calcularPrecioSugerido({
      costoPromedio: "33.33",
      margenProducto: "15",
      margenGlobal: null,
      tasaItbis: "16",
    });
    // 33.33 x 1.15 = 38.3295 -> 38.33; ITBIS 38.33 x 0.16 = 6.1328 -> 6.13
    expect(r).toMatchObject({
      ok: true,
      precioVentaSugerido: "38.33",
      itbisUnitario: "6.13",
      precioConItbis: "44.46",
    });
  });

  it("S1: an exempt product (tasa 0) gets no tax added", () => {
    const r = calcularPrecioSugerido({
      costoPromedio: "50.00",
      margenProducto: "20",
      margenGlobal: null,
      tasaItbis: "0",
    });
    expect(r).toMatchObject({
      ok: true,
      precioVentaSugerido: "60.00",
      itbisUnitario: "0.00",
      precioConItbis: "60.00",
    });
  });

  it("S2: the product's own margin overrides the global margin", () => {
    const r = calcularPrecioSugerido({
      costoPromedio: "100.00",
      margenProducto: "30",
      margenGlobal: "40",
      tasaItbis: "18",
    });
    expect(r).toMatchObject({
      ok: true,
      origenMargen: "PRODUCTO",
      margenAplicado: "30",
      precioVentaSugerido: "130.00",
    });
  });

  it("S2: a product margin of 0 is a real margin and still overrides the global one", () => {
    const r = calcularPrecioSugerido({
      costoPromedio: "100.00",
      margenProducto: "0",
      margenGlobal: "40",
      tasaItbis: "18",
    });
    expect(r).toMatchObject({
      ok: true,
      origenMargen: "PRODUCTO",
      precioVentaSugerido: "100.00",
    });
  });

  it("S6: no cost (null or zero) gives no suggestion", () => {
    for (const costoPromedio of [null, "0", "0.00"]) {
      expect(
        calcularPrecioSugerido({
          costoPromedio,
          margenProducto: "30",
          margenGlobal: "40",
          tasaItbis: "18",
        }),
      ).toEqual({ ok: false, motivo: "SIN_COSTO" });
    }
  });

  it("S6: no own margin and no global margin gives no suggestion", () => {
    expect(
      calcularPrecioSugerido({
        costoPromedio: "100.00",
        margenProducto: null,
        margenGlobal: null,
        tasaItbis: "18",
      }),
    ).toEqual({ ok: false, motivo: "SIN_MARGEN" });
  });

  it("S8: a negative margin is rejected, never applied", () => {
    expect(
      calcularPrecioSugerido({
        costoPromedio: "100.00",
        margenProducto: "-5",
        margenGlobal: "40",
        tasaItbis: "18",
      }),
    ).toEqual({ ok: false, motivo: "MARGEN_INVALIDO" });
  });
});
