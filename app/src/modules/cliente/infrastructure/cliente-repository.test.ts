import {
  clienteByIdEnEmpresa,
  existeIdentificacionFiscalEnEmpresa,
  crearClienteEnTx,
  actualizarClienteEnTx,
  desactivarClienteEnTx,
  reactivarClienteEnTx,
  anonimizarClienteEnTx,
  tieneDocumentosFiscalesEnTx,
  bloquearClienteEnTx,
  listarClientesEnEmpresa,
  tieneVentasNoCanceladas,
  registrarAuditClienteEnTx,
  soloNombresDeCampos,
  clienteParaExportarEnEmpresa,
  documentosParaExportarEnEmpresa,
  auditoriaParaExportarEnEmpresa,
} from "./cliente-repository";
import { CLIENTE_IDENTIFICACION_DUPLICADA } from "../domain/errors";
import { ANONIMIZADO_CAMPO } from "../domain/anonimizacion";
import { Decimal } from "decimal.js";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import * as widenSucursal from "@/modules/tenant/infrastructure/widen-sucursal-guc";

// The generated Prisma client is ESM-only; tests replace it with the minimal
// runtime surface the repository actually touches (proveedor precedent).
jest.mock("@/generated/prisma/client", () => ({
  Prisma: {
    PrismaClientKnownRequestError: class PrismaClientKnownRequestError {
      code: string;
      meta?: Record<string, unknown>;
      constructor(
        message: string,
        args: { code: string; meta?: Record<string, unknown> },
      ) {
        this.code = args.code;
        this.meta = args.meta;
      }
    },
  },
  AccionAuditoria: {
    CREAR: "CREAR",
    ACTUALIZAR: "ACTUALIZAR",
    CANCELAR: "CANCELAR",
  },
  EstadoVenta: {
    BORRADOR: "BORRADOR",
    CONFIRMADA: "CONFIRMADA",
    CANCELADA: "CANCELADA",
  },
}));

import { Prisma } from "@/generated/prisma/client";

const ctx: TenantCtx = {
  empresaId: 1,
  sucursalId: 1,
  usuarioId: 1,
  esAdmin: true,
};

function makeTx(overrides: Record<string, unknown> = {}): PrismaTx {
  return {
    cliente: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    venta: { count: jest.fn().mockResolvedValue(0) },
    factura: { count: jest.fn().mockResolvedValue(0) },
    notaCredito: { count: jest.fn().mockResolvedValue(0) },
    notaDebito: { count: jest.fn().mockResolvedValue(0) },
    movimientoAuditoria: { create: jest.fn().mockResolvedValue({}) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as PrismaTx;
}

const filaCliente = {
  id: 3,
  empresaId: 1,
  nombre: "Ferretería del Valle",
  telefono: "809-555-1212",
  direccion: "Av. Central 100",
  identificacionFiscal: "131045677",
  tipoCliente: "MAYORISTA",
  esConsumidorFinal: false,
  creditoHabilitado: true,
  limiteCredito: new Decimal("5000.00"),
  plazoCreditoDias: 30,
  activo: true,
  version: 2,
};

describe("cliente-repository", () => {
  describe("clienteByIdEnEmpresa", () => {
    it("CLT-ISO-A: filters by empresaId and treats a foreign id as null", async () => {
      const tx = makeTx();
      const result = await clienteByIdEnEmpresa(tx, 999, 1);
      expect(result).toBeNull();
      expect(tx.cliente.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 1, empresaId: 999 }),
        }),
      );
    });

    it("maps a tenant-owned row to the domain entity with a decimal.js limit", async () => {
      const tx = makeTx();
      (tx.cliente.findFirst as jest.Mock).mockResolvedValue(filaCliente);
      const cliente = await clienteByIdEnEmpresa(tx, 1, 3);
      expect(cliente).not.toBeNull();
      expect(cliente?.id).toBe(3);
      expect(cliente?.limiteCredito).toBeInstanceOf(Decimal);
      // decimal.js is value-normalized (trailing zeros are not part of the
      // value); assert scale-2 presentation, which is how the DTO renders it.
      expect(cliente?.limiteCredito.toFixed(2)).toBe("5000.00");
    });
  });

  describe("existeIdentificacionFiscalEnEmpresa", () => {
    it("CLT-DUP-A: active-only, non-CF probe blocks reuse of a taken fiscal id", async () => {
      const tx = makeTx();
      (tx.cliente.findFirst as jest.Mock).mockResolvedValue({ id: 7 });
      expect(
        await existeIdentificacionFiscalEnEmpresa(tx, 1, "131045677"),
      ).toBe(true);
      expect(tx.cliente.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            empresaId: 1,
            identificacionFiscal: "131045677",
            activo: true,
          }),
        }),
      );
    });

    it("CLT-DUP-B: a null fiscal id skips the probe (CF / unverified repeat freely)", async () => {
      const tx = makeTx();
      expect(await existeIdentificacionFiscalEnEmpresa(tx, 1, null)).toBe(false);
      expect(tx.cliente.findFirst).not.toHaveBeenCalled();
    });

    it("excludes the edited row when an id is given", async () => {
      const tx = makeTx();
      await existeIdentificacionFiscalEnEmpresa(tx, 1, "131045677", 5);
      expect(tx.cliente.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: { not: 5 } }),
        }),
      );
    });
  });

  describe("crearClienteEnTx", () => {
    it("CLT-DUP-C: maps a P2002 on the partial fiscal UK to the duplicate code", async () => {
      const tx = makeTx();
      (tx.cliente.create as jest.Mock).mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          meta: { target: ["identificacionFiscal"] },
          clientVersion: "0.0.0-test",
        }),
      );
      await expect(
        crearClienteEnTx(tx, ctx, {
          nombre: "Ferretería del Valle",
          telefono: "809-555-1212",
          direccion: "Av. Central 100",
          identificacionFiscal: "131045677",
          tipoCliente: "MAYORISTA",
          esConsumidorFinal: false,
          creditoHabilitado: true,
          limiteCredito: "5000.00",
          plazoCreditoDias: 30,
        }),
      ).rejects.toMatchObject({ code: CLIENTE_IDENTIFICACION_DUPLICADA });
    });

    it("writes the fiscal limit as a Decimal string, never a float, active at defaults", async () => {
      const tx = makeTx();
      (tx.cliente.create as jest.Mock).mockResolvedValue(filaCliente);
      await crearClienteEnTx(tx, ctx, {
        nombre: "Ferretería del Valle",
        telefono: "809-555-1212",
        direccion: "Av. Central 100",
        identificacionFiscal: "131045677",
        tipoCliente: "MAYORISTA",
        esConsumidorFinal: false,
        creditoHabilitado: true,
        limiteCredito: "5000.00",
        plazoCreditoDias: 30,
      });
      const arg = (tx.cliente.create as jest.Mock).mock.calls[0][0];
      expect(arg.data.limiteCredito).toBe("5000.00");
      expect(typeof arg.data.limiteCredito).toBe("string");
      expect(arg.data.empresaId).toBe(1);
      expect(arg.data.activo).toBe(true);
    });
  });

  describe("actualizarClienteEnTx", () => {
    it("CLT-OPT-A: zero affected rows on a stale version → { updated: false }", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
      const res = await actualizarClienteEnTx(tx, 1, 3, 2, { nombre: "X" });
      expect(res).toEqual({ updated: false, newVersion: 2 });
      expect(tx.cliente.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 3, empresaId: 1, version: 2, activo: true },
        }),
      );
    });

    it("CLT-OPT-B: on a matching version it bumps version and reports updated", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      const res = await actualizarClienteEnTx(tx, 1, 3, 2, {
        limiteCredito: "6000.00",
      });
      expect(res).toEqual({ updated: true, newVersion: 3 });
      const arg = (tx.cliente.updateMany as jest.Mock).mock.calls[0][0];
      expect(arg.data).toEqual({ limiteCredito: "6000.00", version: 3 });
    });

    it("CLT-DUP-D: a P2002 during update maps to the duplicate code", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          meta: { target: ["identificacionFiscal"] },
          clientVersion: "0.0.0-test",
        }),
      );
      await expect(
        actualizarClienteEnTx(tx, 1, 3, 2, { identificacionFiscal: "999999999" }),
      ).rejects.toMatchObject({ code: CLIENTE_IDENTIFICACION_DUPLICADA });
    });
  });

  describe("desactivarClienteEnTx", () => {
    it("CLT-DEACT-A: soft write scoped to active rows makes it idempotent", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
      const res = await desactivarClienteEnTx(tx, 1, 3);
      expect(res).toEqual({ deactivated: false });
      expect(tx.cliente.updateMany).toHaveBeenCalledWith({
        where: { id: 3, empresaId: 1, activo: true },
        data: { activo: false, version: { increment: 1 } },
      });
    });

    it("V2-4: deactivating bumps version so a reactivation lock is meaningful", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      await desactivarClienteEnTx(tx, 1, 3);
      const arg = (tx.cliente.updateMany as jest.Mock).mock.calls[0][0];
      expect(arg.data.version).toEqual({ increment: 1 });
    });

    it("returns deactivated=true when a row flips", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      expect(await desactivarClienteEnTx(tx, 1, 3)).toEqual({
        deactivated: true,
      });
    });
  });

  describe("actualizarClienteEnTx (V2-4 activo guard)", () => {
    it("edits only ACTIVE rows: activo=true is part of the WHERE, so an edit cannot land on a deactivated row", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
      const res = await actualizarClienteEnTx(tx, 1, 3, 2, { identificacionFiscal: "131045677" });
      expect(res).toEqual({ updated: false, newVersion: 2 });
      const arg = (tx.cliente.updateMany as jest.Mock).mock.calls[0][0];
      expect(arg.where).toEqual({ id: 3, empresaId: 1, version: 2, activo: true });
    });
  });

  describe("reactivarClienteEnTx (V2-4)", () => {
    it("write is scoped by empresaId, inactive state, version and non-CF, and bumps version", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      expect(await reactivarClienteEnTx(tx, 1, 3, 7)).toEqual({ reactivado: true });
      expect(tx.cliente.updateMany).toHaveBeenCalledWith({
        where: {
          id: 3,
          empresaId: 1,
          activo: false,
          version: 7,
          esConsumidorFinal: false,
          NOT: { telefono: ANONIMIZADO_CAMPO, direccion: ANONIMIZADO_CAMPO },
        },
        data: { activo: true, version: 8 },
      });
    });

    it("zero rows (stale version, already active, CF) → reactivado=false", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
      expect(await reactivarClienteEnTx(tx, 1, 3, 7)).toEqual({ reactivado: false });
    });

    it("a P2002 on the partial unique maps to the duplicate code (race backstop)", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          meta: { target: ["identificacionFiscal"] },
          clientVersion: "0.0.0-test",
        }),
      );
      await expect(reactivarClienteEnTx(tx, 1, 3, 7)).rejects.toMatchObject({
        code: CLIENTE_IDENTIFICACION_DUPLICADA,
      });
    });

    it("any other database error is not swallowed", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockRejectedValue(new Error("boom"));
      await expect(reactivarClienteEnTx(tx, 1, 3, 7)).rejects.toThrow("boom");
    });
  });

  describe("anonimizarClienteEnTx / tieneDocumentosFiscalesEnTx (Ley 172-13)", () => {
    type Contador = Record<string, { count: jest.Mock }>;
    it("write is scoped by empresaId, version and non-CF, and bumps version", async () => {
      const tx = makeTx();
      (tx.cliente.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      const patch = { telefono: "ANONIMIZADO", direccion: "ANONIMIZADO", activo: false as const };
      expect(await anonimizarClienteEnTx(tx, 1, 3, 7, patch)).toEqual({ anonimizado: true });
      expect(tx.cliente.updateMany).toHaveBeenCalledWith({
        where: { id: 3, empresaId: 1, version: 7, esConsumidorFinal: false },
        data: { ...patch, version: 8 },
      });
    });
    it("stale version / CF → anonimizado=false", async () => {
      const tx = makeTx();
      expect(
        await anonimizarClienteEnTx(tx, 1, 3, 7, { telefono: "x", direccion: "y", activo: false }),
      ).toEqual({ anonimizado: false });
    });
    it.each(["venta", "factura", "notaCredito", "notaDebito"])(
      "a %s in any state counts as a fiscal document, filtered by empresaId and clienteId",
      async (modelo) => {
        const tx = makeTx();
        const contador = (tx as unknown as Contador)[modelo].count;
        contador.mockResolvedValue(1);
        expect(await tieneDocumentosFiscalesEnTx(tx, 1, 3)).toBe(true);
        expect(contador).toHaveBeenCalledWith({ where: { clienteId: 3, empresaId: 1 } });
      },
    );
    it("FOR UPDATE lock on the tenant's CLIENTE row; true only when a row exists", async () => {
      const tx = makeTx();
      expect(await bloquearClienteEnTx(tx, 1, 3)).toBe(false);
      (tx.$queryRaw as jest.Mock).mockResolvedValue([{ id: 3 }]);
      expect(await bloquearClienteEnTx(tx, 1, 3)).toBe(true);
      const [strings, ...values] = (tx.$queryRaw as jest.Mock).mock.calls[0];
      const sql = (strings as string[]).join("?");
      expect(sql).toContain('FROM "CLIENTE"');
      expect(sql).toContain('"empresaId"');
      expect(sql).toMatch(/FOR UPDATE\s*$/);
      expect(values).toEqual([3, 1]);
    });
    it("no documents anywhere → false", async () => {
      expect(await tieneDocumentosFiscalesEnTx(makeTx(), 1, 3)).toBe(false);
    });
  });

  describe("listarClientesEnEmpresa", () => {
    it("CLT-LIST-A: defaults active-only, CF-excluded, deterministic, tenant-scoped", async () => {
      const tx = makeTx();
      await listarClientesEnEmpresa(tx, ctx, { page: 2, limit: 25 });
      const arg = (tx.cliente.findMany as jest.Mock).mock.calls[0][0];
      expect(arg.where).toEqual({
        empresaId: 1,
        activo: true,
        esConsumidorFinal: false,
      });
      expect(arg.orderBy).toEqual([{ nombre: "asc" }, { id: "asc" }]);
      expect(arg.skip).toBe(25);
      expect(arg.take).toBe(25);
    });

    it("CLT-LIST-B: buscar matches nombre or digits-only fiscal id; CF+inactives opt-in", async () => {
      const tx = makeTx();
      await listarClientesEnEmpresa(tx, ctx, {
        page: 1,
        limit: 25,
        buscar: "131-0456",
        incluirInactivos: true,
        incluirConsumidorFinal: true,
      });
      const arg = (tx.cliente.findMany as jest.Mock).mock.calls[0][0];
      expect(arg.where).toEqual({
        empresaId: 1,
        OR: [
          { nombre: { contains: "131-0456", mode: "insensitive" } },
          { identificacionFiscal: { contains: "1310456" } },
        ],
      });
    });
  });

  describe("listarClientesEnEmpresa — estado filter (Clientes screen S1)", () => {
    it("estado activos keeps the active-only default", async () => {
      const tx = makeTx();
      await listarClientesEnEmpresa(tx, ctx, { page: 1, limit: 25, estado: "activos" });
      const arg = (tx.cliente.findMany as jest.Mock).mock.calls[0][0];
      expect(arg.where).toEqual({ empresaId: 1, activo: true, esConsumidorFinal: false });
    });

    it("estado inactivos lists only the retired rows, still tenant-scoped", async () => {
      const tx = makeTx();
      await listarClientesEnEmpresa(tx, ctx, { page: 1, limit: 25, estado: "inactivos" });
      const arg = (tx.cliente.findMany as jest.Mock).mock.calls[0][0];
      expect(arg.where).toEqual({ empresaId: 1, activo: false, esConsumidorFinal: false });
    });

    it("estado todos drops the active filter (and wins over incluirInactivos)", async () => {
      const tx = makeTx();
      await listarClientesEnEmpresa(tx, ctx, {
        page: 1,
        limit: 25,
        estado: "todos",
        incluirInactivos: false,
      });
      const arg = (tx.cliente.findMany as jest.Mock).mock.calls[0][0];
      expect(arg.where).toEqual({ empresaId: 1, esConsumidorFinal: false });
    });
  });

  describe("tieneVentasNoCanceladas", () => {
    it("CLT-GUARD-A: real Venta probe counts non-CANCELADA sales in tenant", async () => {
      const tx = makeTx();
      (tx.venta.count as jest.Mock).mockResolvedValue(1);
      expect(await tieneVentasNoCanceladas(tx, 1, 4)).toBe(true);
      expect(tx.venta.count).toHaveBeenCalledWith({
        where: {
          clienteId: 4,
          empresaId: 1,
          estado: { not: "CANCELADA" },
        },
      });
    });

    it("returns false when only cancelled sales or none exist", async () => {
      const tx = makeTx();
      expect(await tieneVentasNoCanceladas(tx, 1, 4)).toBe(false);
    });
  });

  describe("registrarAuditClienteEnTx", () => {
    it("appends a tenant-scoped row for entity Cliente", async () => {
      const tx = makeTx();
      await registrarAuditClienteEnTx(tx, ctx, "CREAR", 9, null, { id: 9 });
      const mov = tx.movimientoAuditoria as unknown as { create: jest.Mock };
      expect(mov.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            empresaId: 1,
            usuarioId: 1,
            accion: "CREAR",
            entidad: "Cliente",
            idEntidad: "9",
            valorNuevo: JSON.stringify({ id: null }),
          }),
        }),
      );
    });

    it("S3: new rows hold field names only, never the personal values", async () => {
      const tx = makeTx();
      await registrarAuditClienteEnTx(
        tx,
        ctx,
        "ACTUALIZAR",
        9,
        {
          nombre: "Juan Perez",
          telefono: "8095551234",
          direccion: "Calle 1 #2",
          identificacionFiscal: "131045677",
        },
        {
          nombre: "Maria Gomez",
          telefono: "8295559999",
          direccion: "Av. 3",
          identificacionFiscal: "40212345678",
        },
      );
      const mov = tx.movimientoAuditoria as unknown as { create: jest.Mock };
      const data = mov.create.mock.calls[0][0].data as {
        valorAnterior: string;
        valorNuevo: string;
      };
      const campos = {
        nombre: null,
        telefono: null,
        direccion: null,
        identificacionFiscal: null,
      };
      expect(JSON.parse(data.valorAnterior)).toEqual(campos);
      expect(JSON.parse(data.valorNuevo)).toEqual(campos);
      const todo = data.valorAnterior + data.valorNuevo;
      for (const pii of ["Juan", "Perez", "Maria", "Gomez", "8095551234", "8295559999", "Calle", "Av.", "131045677", "40212345678"]) {
        expect(todo).not.toContain(pii);
      }
    });

    it("S3: a null side stays null; the other keeps names only", async () => {
      expect(soloNombresDeCampos(null)).toBeNull();
      const tx = makeTx();
      await registrarAuditClienteEnTx(tx, ctx, "CREAR", 9, null, { id: 9, nombre: "Ana" });
      const mov = tx.movimientoAuditoria as unknown as { create: jest.Mock };
      const data = mov.create.mock.calls[0][0].data;
      expect(data.valorAnterior).toBeNull();
      expect(data.valorNuevo).toBe('{"id":null,"nombre":null}');
    });
  });
});

describe("export reads (Ley 172-13 access right)", () => {
  it("clienteParaExportarEnEmpresa filters by id + empresaId with an explicit select", async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const tx = makeTx({ cliente: { findFirst } });
    expect(await clienteParaExportarEnEmpresa(tx, 4, 9)).toBeNull();
    const arg = findFirst.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 9, empresaId: 4 });
    expect(Object.keys(arg.select).sort()).toEqual(
      [
        "activo", "createdAt", "creditoHabilitado", "direccion", "esConsumidorFinal",
        "id", "identificacionFiscal", "limiteCredito", "nombre", "plazoCreditoDias",
        "telefono", "tipoCliente", "updatedAt",
      ].sort(),
    );
  });

  it("clienteParaExportarEnEmpresa returns money as a 2-decimal string", async () => {
    const findFirst = jest.fn().mockResolvedValue({
      id: 9, nombre: "A", telefono: "t", direccion: "d", identificacionFiscal: null,
      tipoCliente: "MINORISTA", esConsumidorFinal: false, creditoHabilitado: false,
      limiteCredito: new Decimal("20000.5"), plazoCreditoDias: 30, activo: true,
      createdAt: new Date(0), updatedAt: new Date(0),
    });
    const r = await clienteParaExportarEnEmpresa(makeTx({ cliente: { findFirst } }), 4, 9);
    expect(r?.limiteCredito).toBe("20000.50");
  });

  it("documentosParaExportarEnEmpresa bounds every query, scopes by empresa and selects explicitly", async () => {
    const mk = () => jest.fn().mockResolvedValue([]);
    const venta = { findMany: mk() };
    const factura = { findMany: mk() };
    const notaCredito = { findMany: mk() };
    const notaDebito = { findMany: mk() };
    const tx = makeTx({ venta, factura, notaCredito, notaDebito });
    await documentosParaExportarEnEmpresa(tx, 4, 9, 11);
    for (const m of [venta, factura, notaCredito, notaDebito]) {
      const arg = m.findMany.mock.calls[0][0];
      expect(arg.where).toEqual({ clienteId: 9, empresaId: 4 });
      expect(arg.take).toBe(11);
      expect(arg.select).toBeDefined();
      expect(arg.include).toBeUndefined();
      expect(arg.orderBy).toBeDefined();
    }
    expect(Object.keys(factura.findMany.mock.calls[0][0].select)).toEqual(
      expect.arrayContaining(["ncf", "tipoNcf", "estado", "total", "fechaEmision"]),
    );
  });

  it("documentosParaExportarEnEmpresa maps Decimals to 2-decimal strings", async () => {
    const tx = makeTx({
      venta: { findMany: jest.fn().mockResolvedValue([]) },
      factura: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 1, ncf: "B0100000001", tipoNcf: "B01", fechaEmision: new Date(0),
            estado: "VIGENTE", subtotalGravado: new Decimal("100"), subtotalExento: new Decimal("5.5"),
            descuento: new Decimal("0"), itbis: new Decimal("18"), total: new Decimal("123.5"),
          },
        ]),
      },
      notaCredito: {
        findMany: jest.fn().mockResolvedValue([
          { id: 2, ncf: "B0400000001", fechaEmision: new Date(0), estado: "VIGENTE", monto: new Decimal("10"), itbis: new Decimal("1.8") },
        ]),
      },
      notaDebito: { findMany: jest.fn().mockResolvedValue([]) },
    });
    const r = await documentosParaExportarEnEmpresa(tx, 4, 9, 11);
    expect(r.facturas[0]).toMatchObject({
      tipo: "FACTURA", subtotal: "105.50", itbis: "18.00", descuento: "0.00", total: "123.50",
    });
    expect(r.notasCredito[0]).toMatchObject({
      tipo: "NOTA_CREDITO", ncf: "B0400000001", total: "10.00", itbis: "1.80", subtotal: null,
    });
  });

  it("auditoriaParaExportarEnEmpresa filters entidad Cliente + id + empresa, bounded", async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const tx = makeTx({ movimientoAuditoria: { findMany } });
    await auditoriaParaExportarEnEmpresa(tx, 4, 9, 6);
    const arg = findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ empresaId: 4, entidad: "Cliente", idEntidad: "9" });
    expect(arg.take).toBe(6);
    expect(Object.keys(arg.select).sort()).toEqual(
      ["accion", "fechaHora", "id", "motivo", "valorAnterior", "valorNuevo"].sort(),
    );
  });
});

describe("W2-2: the client data export reads company-wide (L8), read-only", () => {
  /** Recorder tx: the acting branch GUC is "3"; every read/set_config is logged in order. */
  function txExportGrabador(eventos: string[], guc: string | null = "3"): PrismaTx {
    const lectura = (nombre: string) =>
      jest.fn().mockImplementation(async () => {
        eventos.push(nombre);
        return [];
      });
    return {
      venta: { findMany: lectura("venta") },
      factura: { findMany: lectura("factura") },
      notaCredito: { findMany: lectura("notaCredito") },
      notaDebito: { findMany: lectura("notaDebito") },
      movimientoAuditoria: { findMany: lectura("auditoria") },
      $queryRaw: jest.fn().mockImplementation(async () => [{ sucursal: guc }]),
      $executeRaw: jest
        .fn()
        .mockImplementation(async (_strings: TemplateStringsArray, ...valores: unknown[]) => {
          eventos.push(valores.length === 0 ? "guc:ampliar" : `guc:restaurar:${String(valores[0])}`);
          return 1;
        }),
    } as unknown as PrismaTx;
  }

  it("documents: the four findMany run between widen and restore (restore = acting branch)", async () => {
    const eventos: string[] = [];
    await documentosParaExportarEnEmpresa(txExportGrabador(eventos), 4, 9, 11);
    expect(eventos).toEqual([
      "guc:ampliar",
      "venta",
      "factura",
      "notaCredito",
      "notaDebito",
      "guc:restaurar:3",
    ]);
  });

  it("audit rows: the read runs between widen and restore", async () => {
    const eventos: string[] = [];
    await auditoriaParaExportarEnEmpresa(txExportGrabador(eventos), 4, 9, 6);
    expect(eventos).toEqual(["guc:ampliar", "auditoria", "guc:restaurar:3"]);
  });

  it("a session already company-wide (empty GUC) reads without touching the GUC", async () => {
    const eventos: string[] = [];
    await auditoriaParaExportarEnEmpresa(txExportGrabador(eventos, ""), 4, 9, 6);
    expect(eventos).toEqual(["auditoria"]);
  });
});

describe("export read ctx derives the REAL esAdmin from the session user's roles", () => {
  function txSesion(opciones: {
    readonly sucursal: string | null;
    readonly usuario: string | null;
    readonly roles: readonly string[] | null;
  }): { tx: PrismaTx; findFirst: jest.Mock } {
    const findFirst = jest.fn().mockResolvedValue(
      opciones.roles === null
        ? null
        : { roles: opciones.roles.map((nombre) => ({ rol: { nombre } })) },
    );
    const tx = {
      usuario: { findFirst },
      venta: { findMany: jest.fn().mockResolvedValue([]) },
      factura: { findMany: jest.fn().mockResolvedValue([]) },
      notaCredito: { findMany: jest.fn().mockResolvedValue([]) },
      notaDebito: { findMany: jest.fn().mockResolvedValue([]) },
      movimientoAuditoria: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([
        { sucursal: opciones.sucursal, usuario: opciones.usuario },
      ]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    } as unknown as PrismaTx;
    return { tx, findFirst };
  }

  async function capturarCtx(
    tx: PrismaTx,
    ejecutar: (tx: PrismaTx) => Promise<unknown>,
  ): Promise<TenantCtx> {
    let capturado: TenantCtx | null = null;
    const espia = jest
      .spyOn(widenSucursal, "conSucursalAmpliadaEnTx")
      .mockImplementation(async (_tx, ctx, lectura) => {
        capturado = ctx;
        return lectura(_tx);
      });
    try {
      await ejecutar(tx);
    } finally {
      espia.mockRestore();
    }
    if (capturado === null) throw new Error("widen no fue invocado");
    return capturado;
  }

  it("non-admin session user => esAdmin false in the widen ctx", async () => {
    const { tx, findFirst } = txSesion({
      sucursal: "3",
      usuario: "8",
      roles: ["Operador"],
    });
    const ctxLeido = await capturarCtx(tx, (t) => auditoriaParaExportarEnEmpresa(t, 4, 9, 6));
    expect(ctxLeido).toEqual({ empresaId: 4, sucursalId: 3, usuarioId: 8, esAdmin: false });
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 8, empresaId: 4 },
      select: { roles: { select: { rol: { select: { nombre: true } } } } },
    });
  });

  it("admin session user => esAdmin true in the widen ctx", async () => {
    const { tx } = txSesion({
      sucursal: "3",
      usuario: "8",
      roles: ["Operador", "Administrador"],
    });
    const ctxLeido = await capturarCtx(tx, (t) => documentosParaExportarEnEmpresa(t, 4, 9, 11));
    expect(ctxLeido.esAdmin).toBe(true);
    expect(ctxLeido.usuarioId).toBe(8);
  });

  it("unknown/foreign session user => esAdmin false (deny)", async () => {
    const { tx } = txSesion({ sucursal: "3", usuario: "8", roles: null });
    const ctxLeido = await capturarCtx(tx, (t) => auditoriaParaExportarEnEmpresa(t, 4, 9, 6));
    expect(ctxLeido.esAdmin).toBe(false);
  });
});
