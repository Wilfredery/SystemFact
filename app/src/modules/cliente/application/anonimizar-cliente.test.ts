import { Decimal } from "decimal.js";
import { anonimizarCliente } from "./anonimizar-cliente";
import {
  anonimizarClienteEnTx,
  bloquearClienteParaAnonimizarEnTx,
  clienteByIdEnEmpresa,
  registrarAuditClienteEnTx,
  tieneDocumentosFiscalesEnTx,
} from "../infrastructure/cliente-repository";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/cliente-repository", () => ({
  clienteByIdEnEmpresa: jest.fn(),
  tieneDocumentosFiscalesEnTx: jest.fn(),
  anonimizarClienteEnTx: jest.fn(),
  bloquearClienteParaAnonimizarEnTx: jest.fn(),
  registrarAuditClienteEnTx: jest.fn(),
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

function sinEscrituras() {
  expect(anonimizarClienteEnTx).not.toHaveBeenCalled();
  expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
}

beforeEach(() => {
  jest.resetAllMocks();
  (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente());
  (bloquearClienteParaAnonimizarEnTx as jest.Mock).mockResolvedValue(true);
  (tieneDocumentosFiscalesEnTx as jest.Mock).mockResolvedValue(false);
  (anonimizarClienteEnTx as jest.Mock).mockResolvedValue({ anonimizado: true });
});

describe("anonimizarCliente", () => {
  it("race: the row lock is taken (tenant-scoped) BEFORE the fiscal-document count", async () => {
    await anonimizarCliente(tx, ctx, { id: 5 });
    expect(bloquearClienteParaAnonimizarEnTx).toHaveBeenCalledWith(tx, 1, 5);
    expect(
      (bloquearClienteParaAnonimizarEnTx as jest.Mock).mock.invocationCallOrder[0],
    ).toBeLessThan((tieneDocumentosFiscalesEnTx as jest.Mock).mock.invocationCallOrder[0]);
  });

  it("race: lock finds no row → CLIENTE_NO_ENCONTRADO, no count, no writes", async () => {
    (bloquearClienteParaAnonimizarEnTx as jest.Mock).mockResolvedValue(false);
    const result = await anonimizarCliente(tx, ctx, { id: 5 });
    expect(result).toMatchObject({ ok: false, code: "CLIENTE_NO_ENCONTRADO" });
    expect(tieneDocumentosFiscalesEnTx).not.toHaveBeenCalled();
    sinEscrituras();
  });

  it("S2(a): no fiscal documents → COMPLETA write with the row version and one audit row", async () => {
    const result = await anonimizarCliente(tx, ctx, { id: 5 });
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
    const result = await anonimizarCliente(tx, ctx, { id: 5 });
    expect(result).toEqual({
      ok: true,
      data: { id: 5, modo: "PARCIAL", conservados: ["nombre", "identificacionFiscal"] },
    });
    const patch = (anonimizarClienteEnTx as jest.Mock).mock.calls[0][4];
    expect(patch).toEqual({ telefono: "ANONIMIZADO", direccion: "ANONIMIZADO", activo: false });
  });

  it("S2(f)/S3: audit is field NAMES only (null values) with a fixed reason, no personal data", async () => {
    await anonimizarCliente(tx, ctx, { id: 5 });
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
    const result = await anonimizarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CLIENTE_NO_ENCONTRADO");
    expect(clienteByIdEnEmpresa).toHaveBeenCalledWith(tx, 1, 5);
    sinEscrituras();
  });

  it("S2(c): Consumidor Final → CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO, data unchanged", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ esConsumidorFinal: true }));
    const result = await anonimizarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO");
    expect(tieneDocumentosFiscalesEnTx).not.toHaveBeenCalled();
    sinEscrituras();
  });

  it("S2(d): second run → CLIENTE_YA_ANONIMIZADO, no write and no second audit row", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(
      makeCliente({ activo: false, telefono: "ANONIMIZADO", direccion: "ANONIMIZADO" }),
    );
    const result = await anonimizarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CLIENTE_YA_ANONIMIZADO");
    expect(result.ok === false && result.message).toBe(
      "Los datos personales del cliente ya fueron anonimizados",
    );
    sinEscrituras();
  });

  it("an inactive client that was NOT anonymized can still be anonymized", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ activo: false }));
    const result = await anonimizarCliente(tx, ctx, { id: 5 });
    expect(result.ok).toBe(true);
  });

  it("lost optimistic-lock race → CONCURRENCIA_CONFLICTO and no audit row", async () => {
    (anonimizarClienteEnTx as jest.Mock).mockResolvedValue({ anonimizado: false });
    const result = await anonimizarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CONCURRENCIA_CONFLICTO");
    expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
  });
});
