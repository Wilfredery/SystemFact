/**
 * Unit — `saldoClientePort` (PR4 V2-7). No DB: the canonical ADR-017 aggregate
 * (`consultarSaldoCxcEnTx`) is stubbed, so this pins only how the port READS it:
 * one client's rows, any receivable with an open balance counts, nothing about
 * the balance formula is re-implemented here.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { SaldoCxcFila } from "../domain/pago";
import { consultarSaldoCxcEnTx } from "../infrastructure/saldo-cxc.repository";
import { saldoClientePort, tieneSaldoPendienteCliente } from "./saldo-cliente-port";

jest.mock("../infrastructure/saldo-cxc.repository", () => ({
  consultarSaldoCxcEnTx: jest.fn(),
}));

const mockAgregado = jest.mocked(consultarSaldoCxcEnTx);
const tx = {} as unknown as PrismaTx;
const ctx: TenantCtx = { empresaId: 1, sucursalId: 1, usuarioId: 1, esAdmin: true };

function fila(clienteId: number, saldoPendiente: string): SaldoCxcFila {
  return {
    facturaId: clienteId * 10,
    clienteId,
    total: "100.00",
    cobrosAplicados: "0.00",
    ajustesCredito: "0.00",
    ajustesDebito: "0.00",
    saldoPendiente,
    fechaEmision: new Date("2026-12-01T12:00:00Z"),
  };
}

beforeEach(() => jest.resetAllMocks());

describe("saldoClientePort (V2-7)", () => {
  it("reads the canonical aggregate for the caller's tenant", async () => {
    mockAgregado.mockResolvedValue([]);
    await tieneSaldoPendienteCliente(tx, ctx, 5);
    expect(mockAgregado).toHaveBeenCalledTimes(1);
    expect(mockAgregado).toHaveBeenCalledWith(tx, ctx);
  });

  it("an open balance on the client → true", async () => {
    mockAgregado.mockResolvedValue([fila(5, "40.00")]);
    expect(await tieneSaldoPendienteCliente(tx, ctx, 5)).toBe(true);
  });

  it("a cent still owed counts", async () => {
    mockAgregado.mockResolvedValue([fila(5, "0.01")]);
    expect(await tieneSaldoPendienteCliente(tx, ctx, 5)).toBe(true);
  });

  it("settled receivables (0.00) → false", async () => {
    mockAgregado.mockResolvedValue([fila(5, "0.00"), fila(5, "0.00")]);
    expect(await tieneSaldoPendienteCliente(tx, ctx, 5)).toBe(false);
  });

  it("no receivables at all → false", async () => {
    mockAgregado.mockResolvedValue([]);
    expect(await tieneSaldoPendienteCliente(tx, ctx, 5)).toBe(false);
  });

  it("another client's open balance is not this client's", async () => {
    mockAgregado.mockResolvedValue([fila(6, "500.00"), fila(5, "0.00")]);
    expect(await tieneSaldoPendienteCliente(tx, ctx, 5)).toBe(false);
  });

  it("one settled and one open receivable of the same client → true", async () => {
    mockAgregado.mockResolvedValue([fila(5, "0.00"), fila(5, "12.50")]);
    expect(await tieneSaldoPendienteCliente(tx, ctx, 5)).toBe(true);
  });

  it("a negative (over-collected) receivable alone is not a debt", async () => {
    mockAgregado.mockResolvedValue([fila(5, "-3.00")]);
    expect(await tieneSaldoPendienteCliente(tx, ctx, 5)).toBe(false);
  });

  it("the exported port object delegates to the same function", async () => {
    mockAgregado.mockResolvedValue([fila(5, "1.00")]);
    expect(await saldoClientePort.tieneSaldoPendiente(tx, ctx, 5)).toBe(true);
  });
});
