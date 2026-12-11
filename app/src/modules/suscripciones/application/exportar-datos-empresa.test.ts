/**
 * Unit — `exportarDatosEmpresa` (billing PR3b). The repository is mocked; the tests
 * pin the use-case contract: every capped helper is asked for cap+1 rows, trimming
 * exposes honest `truncado` flags, the manifest carries counts, and every query is
 * scoped to the session's empresaId.
 */

import * as repoMod from "../infrastructure/exportar-empresa-repository";
import { exportarDatosEmpresa } from "./exportar-datos-empresa";
import {
  FORMATO_EXPORTACION_EMPRESA,
  LIMITE_EXPORTACION_EMPRESA,
  VERSION_EXPORTACION_EMPRESA,
} from "../domain/exportar-empresa";

jest.mock("../infrastructure/exportar-empresa-repository", () => ({
  empresaParaExportarEnEmpresa: jest.fn(),
  sucursalesParaExportarEnEmpresa: jest.fn(),
  usuariosParaExportarEnEmpresa: jest.fn(),
  clientesParaExportarEnEmpresa: jest.fn(),
  proveedoresParaExportarEnEmpresa: jest.fn(),
  productosParaExportarEnEmpresa: jest.fn(),
  categoriasParaExportarEnEmpresa: jest.fn(),
  ventasParaExportarEnEmpresa: jest.fn(),
  detallesVentaParaExportarEnEmpresa: jest.fn(),
  facturasParaExportarEnEmpresa: jest.fn(),
  notasCreditoParaExportarEnEmpresa: jest.fn(),
  notasDebitoParaExportarEnEmpresa: jest.fn(),
  inventarioParaExportarEnEmpresa: jest.fn(),
  cobrosParaExportarEnEmpresa: jest.fn(),
  comprasParaExportarEnEmpresa: jest.fn(),
  movimientosParaExportarEnEmpresa: jest.fn(),
  auditoriaParaExportarEnEmpresa: jest.fn(),
  suscripcionesParaExportarEnEmpresa: jest.fn(),
  eventosPaddleParaExportarEnEmpresa: jest.fn(),
}));

const repo = repoMod as unknown as Record<string, jest.Mock>;

const CAPPED = [
  "usuariosParaExportarEnEmpresa",
  "clientesParaExportarEnEmpresa",
  "proveedoresParaExportarEnEmpresa",
  "productosParaExportarEnEmpresa",
  "categoriasParaExportarEnEmpresa",
  "ventasParaExportarEnEmpresa",
  "detallesVentaParaExportarEnEmpresa",
  "facturasParaExportarEnEmpresa",
  "notasCreditoParaExportarEnEmpresa",
  "notasDebitoParaExportarEnEmpresa",
  "inventarioParaExportarEnEmpresa",
  "cobrosParaExportarEnEmpresa",
  "comprasParaExportarEnEmpresa",
  "movimientosParaExportarEnEmpresa",
  "auditoriaParaExportarEnEmpresa",
  "suscripcionesParaExportarEnEmpresa",
  "eventosPaddleParaExportarEnEmpresa",
] as const;

const ctx = { empresaId: 7, sucursalId: 3, usuarioId: 11, esAdmin: true };

const empresa = {
  id: 7,
  nombreComercial: "Ferretería Ñ",
  rnc: "130123456",
  codigo: "EMP007",
  razonSocial: "Ferretería Ñ SRL",
  direccionFiscal: "Av. 27 de Febrero",
  telefono: "809-555-0001",
  correo: "hola@ferreteria.do",
  regimenFiscal: "COMUN",
  activa: true,
  facturaAutomatica: true,
  creadoEn: "2025-01-01T00:00:00.000Z",
};

function filas(n: number) {
  return Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
}

beforeEach(() => {
  jest.clearAllMocks();
  repo.empresaParaExportarEnEmpresa.mockResolvedValue(empresa);
  for (const helper of CAPPED) {
    repo[helper].mockResolvedValue(filas(2));
  }
});

describe("exportarDatosEmpresa", () => {
  it("reads the company's own rows only, asking every capped dataset for cap+1", async () => {
    const ahora = new Date("2026-12-11T03:00:00.000Z");
    const r = await exportarDatosEmpresa({} as never, ctx, ahora);

    expect(repo.empresaParaExportarEnEmpresa).toHaveBeenCalledWith({}, 7);
    expect(repo.sucursalesParaExportarEnEmpresa).toHaveBeenCalledWith({}, 7);
    for (const helper of CAPPED) {
      expect(repo[helper]).toHaveBeenCalledWith({}, 7, LIMITE_EXPORTACION_EMPRESA + 1);
    }

    expect(r.manifest.formato).toBe(FORMATO_EXPORTACION_EMPRESA);
    expect(r.manifest.version).toBe(VERSION_EXPORTACION_EMPRESA);
    expect(r.manifest.generadoEn).toBe(ahora.toISOString());
    expect(r.manifest.empresaId).toBe(7);
    expect(r.manifest.limitePorDataset).toBe(LIMITE_EXPORTACION_EMPRESA);
    expect(r.manifest.truncado.clientes).toBe(false);
    expect(r.manifest.conteos.clientes).toBe(2);
    expect(Object.keys(r.manifest.truncado)).toHaveLength(CAPPED.length);
    expect(r.datasets.empresa).toEqual(empresa);
  });

  it("trims capped datasets to the limit and flags them truncado", async () => {
    repo.clientesParaExportarEnEmpresa.mockResolvedValue(
      filas(LIMITE_EXPORTACION_EMPRESA + 1),
    );
    repo.ventasParaExportarEnEmpresa.mockResolvedValue([]);
    const r = await exportarDatosEmpresa({} as never, ctx, new Date());

    expect(r.datasets.clientes).toHaveLength(LIMITE_EXPORTACION_EMPRESA);
    expect(r.manifest.truncado.clientes).toBe(true);
    expect(r.manifest.conteos.clientes).toBe(LIMITE_EXPORTACION_EMPRESA);
    expect(r.datasets.ventas).toHaveLength(0);
    expect(r.manifest.truncado.ventas).toBe(false);
    expect(r.manifest.conteos.ventas).toBe(0);
  });
});
