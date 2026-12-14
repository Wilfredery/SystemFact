/**
 * Unit — audit PR-7 S4: every CSV export needs desde+hasta (at most 366 days), checked AFTER
 * the role gate so a refused role still gets REPORTE_NO_AUTORIZADO. In-range requests reach
 * the family exporter untouched. No DB: roles and exporters are mocked.
 */

import { REPORTE_ID } from "../domain/catalogo";
import { normalizarFiltro } from "../domain/reporte-filtro";
import { REPORTE_EXPORTACION_RANGO, REPORTE_NO_AUTORIZADO } from "../domain/errors";
import { generarCsvReporte } from "./exportar";
import { generarCsvOperativo } from "./exportar-operativos";
import { generarCsvFinanciero } from "./exportar-financieros";
import { generarCsvRentabilidad } from "./exportar-rentabilidad";
import { generarCsvFiscal } from "./exportar-fiscales";
import { leerRolesUsuarioEnTx } from "../infrastructure/roles-repository";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";

jest.mock("../infrastructure/roles-repository", () => ({ leerRolesUsuarioEnTx: jest.fn() }));
jest.mock("./exportar-operativos", () => ({ generarCsvOperativo: jest.fn() }));
jest.mock("./exportar-financieros", () => ({ generarCsvFinanciero: jest.fn() }));
jest.mock("./exportar-rentabilidad", () => ({ generarCsvRentabilidad: jest.fn() }));
jest.mock("./exportar-fiscales", () => ({ generarCsvFiscal: jest.fn() }));

const tx = {} as unknown as PrismaTx;
const ctx: TenantCtx = { empresaId: 1, sucursalId: 1, usuarioId: 1, esAdmin: true };
const CSV_OK = { ok: true, data: { filename: "x.csv", csv: "h\r\n" } };

beforeEach(() => {
  jest.resetAllMocks();
  (leerRolesUsuarioEnTx as jest.Mock).mockResolvedValue(["Administrador"]);
  for (const f of [
    generarCsvOperativo,
    generarCsvFinanciero,
    generarCsvRentabilidad,
    generarCsvFiscal,
  ]) {
    (f as jest.Mock).mockResolvedValue(CSV_OK);
  }
});

const ventanaOk = normalizarFiltro({ desde: "2026-04-01", hasta: "2026-04-30" });

describe("generarCsvReporte range rule", () => {
  it.each([
    [REPORTE_ID.VENTAS, generarCsvOperativo],
    [REPORTE_ID.PRODUCTOS, generarCsvOperativo],
    [REPORTE_ID.FACTURAS, generarCsvOperativo],
    [REPORTE_ID.CXP, generarCsvFinanciero],
    [REPORTE_ID.COMPARATIVA, generarCsvFinanciero],
    [REPORTE_ID.RENTABILIDAD, generarCsvRentabilidad],
    [REPORTE_ID.ITBIS, generarCsvFiscal],
    [REPORTE_ID.IT1, generarCsvFiscal],
  ])("%s without desde/hasta is refused and no exporter runs", async (id, exportador) => {
    const r = await generarCsvReporte(tx, ctx, id, normalizarFiltro({}));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe(REPORTE_EXPORTACION_RANGO);
    expect(r.message).toMatch(/366/);
    expect(exportador).not.toHaveBeenCalled();
  });

  it("refuses 367 days and accepts 366", async () => {
    const largo = normalizarFiltro({ desde: "2024-01-01", hasta: "2025-01-01" });
    const r = await generarCsvReporte(tx, ctx, REPORTE_ID.VENTAS, largo);
    expect(!r.ok && r.code).toBe(REPORTE_EXPORTACION_RANGO);
    expect(generarCsvOperativo).not.toHaveBeenCalled();

    const justo = normalizarFiltro({ desde: "2024-01-01", hasta: "2024-12-31" });
    const ok = await generarCsvReporte(tx, ctx, REPORTE_ID.VENTAS, justo);
    expect(ok).toEqual(CSV_OK);
  });

  it("an in-range request reaches the exporter with the same filter", async () => {
    const r = await generarCsvReporte(tx, ctx, REPORTE_ID.CXP, ventanaOk);
    expect(r).toEqual(CSV_OK);
    expect(generarCsvFinanciero).toHaveBeenCalledWith(tx, ctx, REPORTE_ID.CXP, ventanaOk);
  });

  it("snapshot reports (inventario, cxc) ignore the window and keep working without dates", async () => {
    const sinFechas = normalizarFiltro({});
    expect(await generarCsvReporte(tx, ctx, REPORTE_ID.INVENTARIO, sinFechas)).toEqual(CSV_OK);
    expect(await generarCsvReporte(tx, ctx, REPORTE_ID.CXC, sinFechas)).toEqual(CSV_OK);
  });

  it("a refused role still gets REPORTE_NO_AUTORIZADO, not the range error", async () => {
    (leerRolesUsuarioEnTx as jest.Mock).mockResolvedValue(["Cobrador"]);
    const r = await generarCsvReporte(tx, ctx, REPORTE_ID.CXP, normalizarFiltro({}));
    expect(!r.ok && r.code).toBe(REPORTE_NO_AUTORIZADO);
  });

  it("an id with no exporter keeps REPORTE_NO_AUTORIZADO", async () => {
    const r = await generarCsvReporte(tx, ctx, REPORTE_ID.DASHBOARD, normalizarFiltro({}));
    expect(!r.ok && r.code).toBe(REPORTE_NO_AUTORIZADO);
  });
});
