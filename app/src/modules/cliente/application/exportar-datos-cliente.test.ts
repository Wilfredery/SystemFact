import { exportarDatosCliente } from "./exportar-datos-cliente";
import {
  auditoriaParaExportarEnEmpresa,
  clienteParaExportarEnEmpresa,
  documentosParaExportarEnEmpresa,
  type DocumentoParaExportar,
} from "../infrastructure/cliente-repository";
import {
  LIMITE_AUDITORIA_EXPORTACION,
  LIMITE_DOCUMENTOS_EXPORTACION,
} from "../domain/exportacion-datos";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/cliente-repository", () => ({
  clienteParaExportarEnEmpresa: jest.fn(),
  documentosParaExportarEnEmpresa: jest.fn(),
  auditoriaParaExportarEnEmpresa: jest.fn(),
}));

const ctx: TenantCtx = { empresaId: 9, sucursalId: 1, usuarioId: 1, esAdmin: true };
const tx = {} as unknown as PrismaTx;
const AHORA = new Date("2026-11-22T12:00:00.000Z");

function cliente(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    esConsumidorFinal: false,
    nombre: "Acme SRL",
    telefono: "809-555-0000",
    direccion: "Av. 1",
    identificacionFiscal: "131045677",
    tipoCliente: "MAYORISTA",
    creditoHabilitado: true,
    limiteCredito: "20000.00",
    plazoCreditoDias: 30,
    activo: true,
    createdAt: new Date("2026-01-02T03:04:05.000Z"),
    updatedAt: new Date("2026-02-03T04:05:06.000Z"),
    ...overrides,
  };
}

function doc(tipo: DocumentoParaExportar["tipo"], id: number): DocumentoParaExportar {
  return {
    tipo,
    id,
    ncf: tipo === "VENTA" ? null : `B010000000${id}`,
    tipoNcf: tipo === "FACTURA" ? "B01" : null,
    fecha: new Date("2026-03-04T05:06:07.000Z"),
    estado: "VIGENTE",
    subtotal: tipo === "NOTA_CREDITO" ? null : "100.00",
    itbis: "18.00",
    descuento: null,
    total: "118.00",
  };
}

const vacio = { ventas: [], facturas: [], notasCredito: [], notasDebito: [] };

beforeEach(() => {
  jest.resetAllMocks();
  (clienteParaExportarEnEmpresa as jest.Mock).mockResolvedValue(cliente());
  (documentosParaExportarEnEmpresa as jest.Mock).mockResolvedValue(vacio);
  (auditoriaParaExportarEnEmpresa as jest.Mock).mockResolvedValue([]);
});

describe("exportarDatosCliente", () => {
  it("returns the client row with UTC ISO dates and money as strings", async () => {
    const r = await exportarDatosCliente(tx, ctx, { id: 5 }, AHORA);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.formato).toBe("systemfact.cliente-datos-personales");
    expect(r.data.version).toBe(1);
    expect(r.data.generadoEn).toBe("2026-11-22T12:00:00.000Z");
    expect(r.data.cliente).toEqual({
      id: 5,
      nombre: "Acme SRL",
      telefono: "809-555-0000",
      direccion: "Av. 1",
      identificacionFiscal: "131045677",
      tipoCliente: "MAYORISTA",
      creditoHabilitado: true,
      limiteCredito: "20000.00",
      plazoCreditoDias: 30,
      activo: true,
      creadoEn: "2026-01-02T03:04:05.000Z",
      actualizadoEn: "2026-02-03T04:05:06.000Z",
    });
    expect(r.data.limites).toEqual({
      documentosPorTipo: LIMITE_DOCUMENTOS_EXPORTACION,
      auditoria: LIMITE_AUDITORIA_EXPORTACION,
    });
    expect(Object.values(r.data.truncado)).toEqual([false, false, false, false, false]);
  });

  it("scopes every read to the empresa and asks for cap + 1 rows", async () => {
    await exportarDatosCliente(tx, ctx, { id: 5 }, AHORA);
    expect(clienteParaExportarEnEmpresa).toHaveBeenCalledWith(tx, 9, 5);
    expect(documentosParaExportarEnEmpresa).toHaveBeenCalledWith(
      tx,
      9,
      5,
      LIMITE_DOCUMENTOS_EXPORTACION + 1,
    );
    expect(auditoriaParaExportarEnEmpresa).toHaveBeenCalledWith(
      tx,
      9,
      5,
      LIMITE_AUDITORIA_EXPORTACION + 1,
    );
  });

  it("lists the four kinds of fiscal document and the audit field names only", async () => {
    (documentosParaExportarEnEmpresa as jest.Mock).mockResolvedValue({
      ventas: [doc("VENTA", 1)],
      facturas: [doc("FACTURA", 2)],
      notasCredito: [doc("NOTA_CREDITO", 3)],
      notasDebito: [doc("NOTA_DEBITO", 4)],
    });
    (auditoriaParaExportarEnEmpresa as jest.Mock).mockResolvedValue([
      {
        id: 70,
        accion: "ACTUALIZAR",
        fechaHora: new Date("2026-04-05T06:07:08.000Z"),
        valorAnterior: '{"telefono":null,"direccion":null}',
        valorNuevo: '{"telefono":null,"direccion":null}',
        motivo: "cliente.anonimizado.ley-172-13",
      },
      {
        id: 60,
        accion: "ACTUALIZAR",
        fechaHora: new Date("2026-03-05T06:07:08.000Z"),
        valorAnterior: '{"nombre":"Persona Real"}',
        valorNuevo: null,
        motivo: null,
      },
    ]);
    const r = await exportarDatosCliente(tx, ctx, { id: 5 }, AHORA);
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.documentos.map((d) => d.tipo)).toEqual([
      "VENTA",
      "FACTURA",
      "NOTA_CREDITO",
      "NOTA_DEBITO",
    ]);
    expect(r.data.documentos[1]).toEqual({
      tipo: "FACTURA",
      id: 2,
      ncf: "B0100000002",
      tipoNcf: "B01",
      fecha: "2026-03-04T05:06:07.000Z",
      estado: "VIGENTE",
      subtotal: "100.00",
      itbis: "18.00",
      descuento: null,
      total: "118.00",
    });
    expect(r.data.auditoria).toEqual([
      {
        id: 70,
        accion: "ACTUALIZAR",
        fecha: "2026-04-05T06:07:08.000Z",
        campos: ["telefono", "direccion"],
        motivo: "cliente.anonimizado.ley-172-13",
      },
      {
        id: 60,
        accion: "ACTUALIZAR",
        fecha: "2026-03-05T06:07:08.000Z",
        campos: ["nombre"],
        motivo: null,
      },
    ]);
    expect(JSON.stringify(r.data.auditoria)).not.toContain("Persona Real");
  });

  it("keeps the newest rows and flags truncation when more than the cap exist", async () => {
    const muchas = Array.from({ length: LIMITE_DOCUMENTOS_EXPORTACION + 1 }, (_, i) =>
      doc("VENTA", i + 1),
    );
    (documentosParaExportarEnEmpresa as jest.Mock).mockResolvedValue({
      ...vacio,
      ventas: muchas,
    });
    const r = await exportarDatosCliente(tx, ctx, { id: 5 }, AHORA);
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.documentos).toHaveLength(LIMITE_DOCUMENTOS_EXPORTACION);
    expect(r.data.truncado.ventas).toBe(true);
    expect(r.data.truncado.facturas).toBe(false);
  });

  it("flags audit truncation and exactly-at-cap is not truncated", async () => {
    const filas = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: i + 1,
        accion: "ACTUALIZAR",
        fechaHora: new Date("2026-04-05T06:07:08.000Z"),
        valorAnterior: null,
        valorNuevo: null,
        motivo: null,
      }));
    (auditoriaParaExportarEnEmpresa as jest.Mock).mockResolvedValueOnce(
      filas(LIMITE_AUDITORIA_EXPORTACION),
    );
    const justo = await exportarDatosCliente(tx, ctx, { id: 5 }, AHORA);
    if (!justo.ok) throw new Error("expected ok");
    expect(justo.data.truncado.auditoria).toBe(false);

    (auditoriaParaExportarEnEmpresa as jest.Mock).mockResolvedValueOnce(
      filas(LIMITE_AUDITORIA_EXPORTACION + 1),
    );
    const mas = await exportarDatosCliente(tx, ctx, { id: 5 }, AHORA);
    if (!mas.ok) throw new Error("expected ok");
    expect(mas.data.auditoria).toHaveLength(LIMITE_AUDITORIA_EXPORTACION);
    expect(mas.data.truncado.auditoria).toBe(true);
  });

  it("answers CLIENTE_NO_ENCONTRADO for a foreign or missing id and reads nothing else", async () => {
    (clienteParaExportarEnEmpresa as jest.Mock).mockResolvedValue(null);
    const r = await exportarDatosCliente(tx, ctx, { id: 99 }, AHORA);
    expect(r).toEqual({
      ok: false,
      code: "CLIENTE_NO_ENCONTRADO",
      message: "El cliente no existe en la empresa",
    });
    expect(documentosParaExportarEnEmpresa).not.toHaveBeenCalled();
    expect(auditoriaParaExportarEnEmpresa).not.toHaveBeenCalled();
  });

  it("treats Consumidor Final as not found", async () => {
    (clienteParaExportarEnEmpresa as jest.Mock).mockResolvedValue(
      cliente({ esConsumidorFinal: true }),
    );
    const r = await exportarDatosCliente(tx, ctx, { id: 5 }, AHORA);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CLIENTE_NO_ENCONTRADO");
    expect(documentosParaExportarEnEmpresa).not.toHaveBeenCalled();
  });
});
