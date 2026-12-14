import { Decimal } from "decimal.js";
import { mapearProductoConsulta } from "./producto-consulta-projection";
import type { ProductoConsultaFila } from "../infrastructure/producto-repository";

function fila(tasa: string, margen: Decimal | null = null): ProductoConsultaFila {
  return {
    id: 7,
    codigo: "P-007",
    nombre: "Arroz",
    descripcion: null,
    categoriaId: 3,
    categoriaNombre: "Granos",
    unidadMedida: "Libra",
    precioVenta: new Decimal("125.50"),
    tasaItbis: new Decimal(tasa),
    itbisVigenteDesde: new Date("2026-01-01T00:00:00.000Z"),
    itbisVigenteHasta: null,
    itbisAplicaRetencionITBIS: false,
    activo: true,
    version: 1,
    margenPorcentaje: margen,
  };
}

describe("mapearProductoConsulta", () => {
  const lista = ["18", "16", "0"];

  it("S4: a stored rate outside the list maps without throwing and is not current", () => {
    const item = mapearProductoConsulta(fila("7"), lista, true);
    expect(item.tasaItbis).toBe("7");
    expect(item.tasaVigente).toBe(false);
  });

  it("a stored rate in the list is current, compared numerically", () => {
    expect(mapearProductoConsulta(fila("18.00"), lista, true)).toMatchObject({
      tasaItbis: "18",
      tasaVigente: true,
    });
    expect(mapearProductoConsulta(fila("0"), lista, true).tasaVigente).toBe(true);
  });

  it("narrowing the list makes the rate not current", () => {
    expect(mapearProductoConsulta(fila("18"), ["16", "0"], true).tasaVigente).toBe(false);
  });

  it("S2: a product with no own margin maps to null (not \"0.00\")", () => {
    expect(mapearProductoConsulta(fila("18"), lista, true).margenPorcentaje).toBeNull();
  });

  it("S2: an own margin maps to a 2-decimal string, and 0 is a real margin", () => {
    expect(mapearProductoConsulta(fila("18", new Decimal("30")), lista, true).margenPorcentaje).toBe("30.00");
    expect(mapearProductoConsulta(fila("18", new Decimal("0")), lista, true).margenPorcentaje).toBe("0.00");
  });

  // Audit PR-3 (S4): the product's own margin is admin-only. A restricted caller
  // gets the SAME row without the margin, never the real figure, and never a
  // synthesised "0.00" (that would read as a real margin of zero).
  it("S4: verMargen false withholds a real own margin, and the manager keeps the exact 2-decimal string", () => {
    expect(
      mapearProductoConsulta(fila("18", new Decimal("30")), lista, false).margenPorcentaje,
    ).toBeNull();
    expect(
      mapearProductoConsulta(fila("18", new Decimal("30")), lista, true).margenPorcentaje,
    ).toBe("30.00");
  });
});
