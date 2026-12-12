import { Decimal } from "decimal.js";
import { anonimizarCliente } from "./anonimizar-cliente";
import {
  anonimizarClienteEnTx,
  bloquearClienteParaAnonimizarEnTx,
  clienteByIdEnEmpresa,
  registrarAuditClienteEnTx,
  tieneDocumentosFiscalesEnTx,
} from "../infrastructure/cliente-repository";
import type { SaldoClientePort } from "@/modules/cobros/application/saldo-cliente-port";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/cliente-repository", () => ({
  clienteByIdEnEmpresa: jest.fn(),
  tieneDocumentosFiscalesEnTx: jest.fn(),
  anonimizarClienteEnTx: jest.fn(),
  bloquearClienteParaAnonimizarEnTx: jest.fn(),
  registrarAuditClienteEnTx: jest.fn(),
}));


// W2: the widen helper is a pass-through recorder (a plain function, so
// jest.resetAllMocks cannot wipe it); `mockEventos` pins the order of effects.
const mockEventos: string[] = [];
jest.mock("@/modules/tenant/infrastructure/widen-sucursal-guc", () => ({
  conSucursalAmpliadaEnTx: async <T,>(
    tx: unknown,
    _ctx: unknown,
    lectura: (tx: unknown) => Promise<T>,
  ): Promise<T> => {
    mockEventos.push("widen:set");
    try {
      return await lectura(tx);
    } finally {
      mockEventos.push("widen:restore");
    }
  },
}));

const ctx: TenantCtx = { empresaId: 1, sucursalId: 1, usuarioId: 1, esAdmin: true };
const tx = {} as unknown as PrismaTx;

function makeCliente(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    empresaId: 1,
    nombre: "Acme SRL",
    telefono: "809-555-0000",
    direccion: "Av. 1",
    identificacionFiscal: "131045677",
    tipoCliente: "MAYORISTA",
    esConsumidorFinal: false,
    creditoHabilitado: false,
    limiteCredito: new Decimal("0.00"),
    plazoCreditoDias: 30,
    activo: true,
    version: 4,
    ...overrides,
  };
}

const tieneSaldoPendiente = jest.fn();
const saldoPort: SaldoClientePort = { tieneSaldoPendiente };

function sinEscrituras() {
  expect(anonimizarClienteEnTx).not.toHaveBeenCalled();
  expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
}

beforeEach(() => {
  jest.resetAllMocks();
  mockEventos.length = 0;
  (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente());
  (bloquearClienteParaAnonimizarEnTx as jest.Mock).mockResolvedValue(true);
  (tieneDocumentosFiscalesEnTx as jest.Mock).mockResolvedValue(false);
  (anonimizarClienteEnTx as jest.Mock).mockResolvedValue({ anonimizado: true });
  tieneSaldoPendiente.mockResolvedValue(false);
});

describe("anonimizarCliente", () => {
  it("race: the row lock is taken (tenant-scoped) BEFORE the fiscal-document count", async () => {
    await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(bloquearClienteParaAnonimizarEnTx).toHaveBeenCalledWith(tx, 1, 5);
    expect(
      (bloquearClienteParaAnonimizarEnTx as jest.Mock).mock.invocationCallOrder[0],
    ).toBeLessThan((tieneDocumentosFiscalesEnTx as jest.Mock).mock.invocationCallOrder[0]);
  });

  it("race: lock finds no row → CLIENTE_NO_ENCONTRADO, no count, no writes", async () => {
    (bloquearClienteParaAnonimizarEnTx as jest.Mock).mockResolvedValue(false);
    const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(result).toMatchObject({ ok: false, code: "CLIENTE_NO_ENCONTRADO" });
    expect(tieneDocumentosFiscalesEnTx).not.toHaveBeenCalled();
    sinEscrituras();
  });

  it("S2(a): no fiscal documents → COMPLETA write with the row version and one audit row", async () => {
    const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(result).toEqual({ ok: true, data: { id: 5, modo: "COMPLETA", conservados: [] } });
    expect(tieneDocumentosFiscalesEnTx).toHaveBeenCalledWith(tx, 1, 5);
    expect(anonimizarClienteEnTx).toHaveBeenCalledWith(
      tx, 1, 5, 4,
      expect.objectContaining({ nombre: "Cliente anonimizado", identificacionFiscal: null, activo: false }),
    );
    expect(registrarAuditClienteEnTx).toHaveBeenCalledTimes(1);
  });

  it("S2(b): with fiscal documents → PARCIAL never writes nombre or identificacionFiscal", async () => {
    (tieneDocumentosFiscalesEnTx as jest.Mock).mockResolvedValue(true);
    const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(result).toEqual({
      ok: true,
      data: { id: 5, modo: "PARCIAL", conservados: ["nombre", "identificacionFiscal"] },
    });
    const patch = (anonimizarClienteEnTx as jest.Mock).mock.calls[0][4];
    expect(patch).toEqual({ telefono: "ANONIMIZADO", direccion: "ANONIMIZADO", activo: false });
  });

  it("S2(f)/S3: audit is field NAMES only (null values) with a fixed reason, no personal data", async () => {
    await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    const [, , accion, id, anterior, nuevo, motivo] = (registrarAuditClienteEnTx as jest.Mock).mock.calls[0];
    expect(accion).toBe("ACTUALIZAR");
    expect(id).toBe(5);
    expect(Object.values(anterior as object).every((v) => v === null)).toBe(true);
    expect(Object.values(nuevo as object).every((v) => v === null)).toBe(true);
    expect(motivo).toBe("cliente.anonimizado.ley-172-13");
    const todo = JSON.stringify([anterior, nuevo, motivo]);
    for (const pii of ["Acme", "809-555-0000", "Av. 1", "131045677"]) expect(todo).not.toContain(pii);
  });

  it("missing / foreign-tenant id → CLIENTE_NO_ENCONTRADO, data unchanged", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(null);
    const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(result.ok === false && result.code).toBe("CLIENTE_NO_ENCONTRADO");
    expect(clienteByIdEnEmpresa).toHaveBeenCalledWith(tx, 1, 5);
    sinEscrituras();
  });

  it("S2(c): Consumidor Final → CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO, data unchanged", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ esConsumidorFinal: true }));
    const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(result.ok === false && result.code).toBe("CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO");
    expect(tieneDocumentosFiscalesEnTx).not.toHaveBeenCalled();
    sinEscrituras();
  });

  it("S2(d): second run → CLIENTE_YA_ANONIMIZADO, no write and no second audit row", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(
      makeCliente({ activo: false, telefono: "ANONIMIZADO", direccion: "ANONIMIZADO" }),
    );
    const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(result.ok === false && result.code).toBe("CLIENTE_YA_ANONIMIZADO");
    expect(result.ok === false && result.message).toBe(
      "Los datos personales del cliente ya fueron anonimizados",
    );
    sinEscrituras();
  });

  it("an inactive client that was NOT anonymized can still be anonymized", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ activo: false }));
    const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(result.ok).toBe(true);
  });

  it("lost optimistic-lock race → CONCURRENCIA_CONFLICTO and no audit row", async () => {
    (anonimizarClienteEnTx as jest.Mock).mockResolvedValue({ anonimizado: false });
    const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
    expect(result.ok === false && result.code).toBe("CONCURRENCIA_CONFLICTO");
    expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
  });

  describe("V2-7: anonymization is refused while a balance is pending", () => {
    beforeEach(() => {
      (tieneDocumentosFiscalesEnTx as jest.Mock).mockResolvedValue(true);
    });

    it("pending derived balance → CLIENTE_TIENE_SALDO_PENDIENTE with the frozen message, zero writes, zero audit", async () => {
      tieneSaldoPendiente.mockResolvedValue(true);
      const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      expect(result).toEqual({
        ok: false,
        code: "CLIENTE_TIENE_SALDO_PENDIENTE",
        message:
          "El cliente todavía debe dinero. Debe cobrarse o saldarse antes de anonimizar sus datos",
      });
      sinEscrituras();
    });

    it("settled balance → PARCIAL anonymization proceeds and audits once", async () => {
      tieneSaldoPendiente.mockResolvedValue(false);
      const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      expect(result).toMatchObject({ ok: true, data: { id: 5, modo: "PARCIAL" } });
      expect(anonimizarClienteEnTx).toHaveBeenCalledTimes(1);
      expect(registrarAuditClienteEnTx).toHaveBeenCalledTimes(1);
    });

    it("the port is asked for THIS tenant and client, after the row lock and the document count, before the write", async () => {
      await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      expect(tieneSaldoPendiente).toHaveBeenCalledWith(tx, ctx, 5);
      const orden = tieneSaldoPendiente.mock.invocationCallOrder[0];
      expect((bloquearClienteParaAnonimizarEnTx as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(orden);
      expect((tieneDocumentosFiscalesEnTx as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(orden);
      expect(orden).toBeLessThan((anonimizarClienteEnTx as jest.Mock).mock.invocationCallOrder[0]);
    });

    it("COMPLETA (no fiscal documents) never reads a balance and is unaffected", async () => {
      (tieneDocumentosFiscalesEnTx as jest.Mock).mockResolvedValue(false);
      tieneSaldoPendiente.mockResolvedValue(true);
      const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      expect(result).toMatchObject({ ok: true, data: { modo: "COMPLETA" } });
      expect(tieneSaldoPendiente).not.toHaveBeenCalled();
    });

    it("earlier refusals (already anonymized, Consumidor Final) never read a balance", async () => {
      (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(
        makeCliente({ activo: false, telefono: "ANONIMIZADO", direccion: "ANONIMIZADO" }),
      );
      await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ esConsumidorFinal: true }));
      await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      expect(tieneSaldoPendiente).not.toHaveBeenCalled();
    });
  });

  describe("W2-5: the cross-branch probes run in ONE widen scope (L8)", () => {
    function grabarOrden() {
      (bloquearClienteParaAnonimizarEnTx as jest.Mock).mockImplementation(async () => {
        mockEventos.push("lock");
        return true;
      });
      (tieneDocumentosFiscalesEnTx as jest.Mock).mockImplementation(async () => {
        mockEventos.push("probe:documentos");
        return true;
      });
      tieneSaldoPendiente.mockImplementation(async () => {
        mockEventos.push("probe:saldo");
        return false;
      });
      (anonimizarClienteEnTx as jest.Mock).mockImplementation(async () => {
        mockEventos.push("write");
        return { anonimizado: true };
      });
      (registrarAuditClienteEnTx as jest.Mock).mockImplementation(async () => {
        mockEventos.push("audit");
      });
    }

    it("order: lock -> widen set -> documents probe -> saldo probe -> restore -> write -> audit", async () => {
      grabarOrden();
      await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      expect(mockEventos).toEqual([
        "lock",
        "widen:set",
        "probe:documentos",
        "probe:saldo",
        "widen:restore",
        "write",
        "audit",
      ]);
    });

    it("a pending balance refusal still restores before returning and writes nothing", async () => {
      grabarOrden();
      tieneSaldoPendiente.mockImplementation(async () => {
        mockEventos.push("probe:saldo");
        return true;
      });
      const result = await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      expect(result).toMatchObject({ ok: false, code: "CLIENTE_TIENE_SALDO_PENDIENTE" });
      expect(mockEventos).toEqual(["lock", "widen:set", "probe:documentos", "probe:saldo", "widen:restore"]);
      sinEscrituras();
    });

    it("COMPLETA (no documents): only the documents probe runs in the scope, no balance read", async () => {
      grabarOrden();
      (tieneDocumentosFiscalesEnTx as jest.Mock).mockImplementation(async () => {
        mockEventos.push("probe:documentos");
        return false;
      });
      await anonimizarCliente(tx, ctx, { id: 5 }, saldoPort);
      expect(mockEventos).toEqual(["lock", "widen:set", "probe:documentos", "widen:restore", "write", "audit"]);
    });
  });
});
