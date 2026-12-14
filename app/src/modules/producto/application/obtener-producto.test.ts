import { Decimal } from "decimal.js";
import { obtenerProductoDetalle } from "./obtener-producto";
import {
  obtenerCostoPromedioEnTx,
  obtenerProductoDetalleEnTx,
} from "../infrastructure/producto-repository";
import { leerMargenGlobalEnTx } from "@/shared/infrastructure/margen-global-config";
import {
  PRODUCTO_NO_ENCONTRADO,
  VALIDATION_ERROR,
} from "../domain/errors";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/producto-repository", () => ({
  obtenerProductoDetalleEnTx: jest.fn(),
  obtenerCostoPromedioEnTx: jest.fn(),
}));

jest.mock("@/shared/infrastructure/margen-global-config", () => ({
  leerMargenGlobalEnTx: jest.fn(),
}));

const TASAS = ["18", "16", "0"];

const ctx: TenantCtx = {
  empresaId: 1,
  sucursalId: 1,
  usuarioId: 1,
  esAdmin: false,
};

function makeTx(): PrismaTx {
  return {} as unknown as PrismaTx;
}

function fila() {
  return {
    id: 10,
    codigo: "LAP-001",
    nombre: "Laptop",
    descripcion: null as string | null,
    categoriaId: 2,
    categoriaNombre: "Equipos",
    unidadMedida: "Unidad",
    precioVenta: new Decimal("55000.00"),
    tasaItbis: new Decimal("18"),
    itbisVigenteDesde: new Date("2026-01-01T00:00:00.000Z"),
    itbisVigenteHasta: null as Date | null,
    itbisAplicaRetencionITBIS: false,
    activo: true,
    version: 7,
    margenPorcentaje: null as Decimal | null,
  };
}

describe("obtenerProductoDetalle", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("S1: returns the full detail including the row version for the edit dialog", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue(fila());

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, false);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.producto).toEqual({
      id: 10,
      codigo: "LAP-001",
      nombre: "Laptop",
      descripcion: null,
      categoriaId: 2,
      categoria: "Equipos",
      unidadMedida: "Unidad",
      precioVenta: "55000.00",
      tasaItbis: "18",
      tasaVigente: true,
      itbisVigenteDesde: "2026-01-01T00:00:00.000Z",
      itbisVigenteHasta: null,
      itbisAplicaRetencionITBIS: false,
      activo: true,
      version: 7,
      margenPorcentaje: null,
    });
    // Tenant scoping: the lookup carries the caller's company, never a bare id.
    expect(obtenerProductoDetalleEnTx).toHaveBeenCalledWith(expect.anything(), 1, 10);
  });

  it("S4: a stored rate outside the list is returned, not thrown, with tasaVigente false", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue({ ...fila(), tasaItbis: new Decimal("7") });

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, false);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.producto).toMatchObject({ tasaItbis: "7", tasaVigente: false });
  });

  it("S4: a missing or foreign-tenant id is PRODUCTO_NO_ENCONTRADO", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue(null);

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 99 }, TASAS, true);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PRODUCTO_NO_ENCONTRADO);
  });

  it("S4: rejects a non-positive id before any database access", async () => {
    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 0 }, TASAS, true);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(VALIDATION_ERROR);
    expect(obtenerProductoDetalleEnTx).not.toHaveBeenCalled();
  });
});
describe("obtenerProductoDetalle — suggested price (pricing-margin S1, S4, S5, S6, S7)", () => {
  function conCostoYMargen(costo: string | null, margenGlobal: string | null) {
    (obtenerCostoPromedioEnTx as jest.Mock).mockResolvedValue(
      costo === null ? null : new Decimal(costo),
    );
    (leerMargenGlobalEnTx as jest.Mock).mockResolvedValue(margenGlobal);
  }

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("S1/S2/S7: a manager gets the net suggestion from the average cost and the product's own margin (own wins over global)", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue({
      ...fila(),
      margenPorcentaje: new Decimal("30.00"),
    });
    conCostoYMargen("100.00", "50.00");

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, true);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.precioSugerido).toEqual({
      ok: true,
      margenAplicado: "30.00",
      origenMargen: "PRODUCTO",
      precioVentaSugerido: "130.00",
      itbisUnitario: "23.40",
      precioConItbis: "153.40",
    });
    // Tenant scoping: both extra reads carry the caller's company.
    expect(obtenerCostoPromedioEnTx).toHaveBeenCalledWith(expect.anything(), 1, 10);
    expect(leerMargenGlobalEnTx).toHaveBeenCalledWith(expect.anything(), 1);
  });

  // Audit PR-3 (S4): the SAME `puedeGestionar` flag that withholds the suggested
  // price also blanks the product's own margin in the returned projection — the
  // two are one capability, so a single flag must not leave one of them open.
  it("S4: a non-manager's projection carries no own margin, and the manager's keeps both the margin and the suggestion", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue({
      ...fila(),
      margenPorcentaje: new Decimal("30.00"),
    });
    conCostoYMargen("100.00", "50.00");

    const restringido = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, false);
    expect(restringido.ok).toBe(true);
    if (restringido.ok) {
      expect(restringido.producto.margenPorcentaje).toBeNull();
      expect(restringido.precioSugerido).toBeNull();
    }

    const gestor = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, true);
    expect(gestor.ok).toBe(true);
    if (gestor.ok) {
      expect(gestor.producto.margenPorcentaje).toBe("30.00");
      expect(gestor.precioSugerido).toMatchObject({
        ok: true,
        margenAplicado: "30.00",
        origenMargen: "PRODUCTO",
      });
    }
  });

  it("S2/S3: a product with no own margin uses the global margin", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue(fila());
    conCostoYMargen("100.00", "50.00");

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, true);

    expect(result.ok && result.precioSugerido).toMatchObject({
      ok: true,
      margenAplicado: "50.00",
      origenMargen: "GLOBAL",
      precioVentaSugerido: "150.00",
    });
  });

  it("S1: an exempt product (rate 0) gets no ITBIS added", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue({
      ...fila(),
      tasaItbis: new Decimal("0"),
      margenPorcentaje: new Decimal("10.00"),
    });
    conCostoYMargen("200.00", null);

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, true);

    expect(result.ok && result.precioSugerido).toMatchObject({
      ok: true,
      precioVentaSugerido: "220.00",
      itbisUnitario: "0.00",
      precioConItbis: "220.00",
    });
  });

  it.each([["0.00"], [null]])("S6: cost %s gives SIN_COSTO", async (costo) => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue({
      ...fila(),
      margenPorcentaje: new Decimal("30.00"),
    });
    conCostoYMargen(costo, "50.00");

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, true);

    expect(result.ok && result.precioSugerido).toEqual({ ok: false, motivo: "SIN_COSTO" });
  });

  it("S6: no own margin and no global margin gives SIN_MARGEN", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue(fila());
    conCostoYMargen("100.00", null);

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, true);

    expect(result.ok && result.precioSugerido).toEqual({ ok: false, motivo: "SIN_MARGEN" });
  });

  it("S5: a non-manager gets null and cost, margin and global readers are never called", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue({
      ...fila(),
      margenPorcentaje: new Decimal("30.00"),
    });

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 10 }, TASAS, false);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.precioSugerido).toBeNull();
    expect(obtenerCostoPromedioEnTx).not.toHaveBeenCalled();
    expect(leerMargenGlobalEnTx).not.toHaveBeenCalled();
    // The product DTO is the same list projection: no cost, no suggestion key.
    expect(Object.keys(result.producto)).not.toContain("costoPromedio");
    expect(Object.keys(result.producto)).not.toContain("precioSugerido");
  });

  it("S4: a missing product never reaches the cost or global readers", async () => {
    (obtenerProductoDetalleEnTx as jest.Mock).mockResolvedValue(null);

    const result = await obtenerProductoDetalle(makeTx(), ctx, { id: 99 }, TASAS, true);

    expect(result.ok).toBe(false);
    expect(obtenerCostoPromedioEnTx).not.toHaveBeenCalled();
    expect(leerMargenGlobalEnTx).not.toHaveBeenCalled();
  });
});

