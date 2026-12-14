/**
 * Mapping-layer tests for `confirmarVentaAction` (F2 slice B task 2.6, D7/R-V25):
 * the action relays the use case's display-only `credito` verdict UNCHANGED —
 * no transformation, no validation — for both shapes, and the existing
 * `ncfWarning` passthrough stays green. Use-case results are mocked (the
 * mock-DTO-contract pattern used by the cliente/venta UI suites); the domain
 * chain itself is regressed by `confirmar-venta.test.ts`.
 */

import { cancelarVentaAction, confirmarVentaAction } from "./actions.escritura";
import { confirmarVenta } from "../application/confirmar-venta";
import { cancelarVenta } from "../application/venta-service";
import { tieneRolPermitidoEnTx } from "../infrastructure/venta-repository";
import { VentaDomainError } from "../domain/errors";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(),
}));
jest.mock("../application/confirmar-venta", () => ({
  confirmarVenta: jest.fn(),
}));
jest.mock("../application/venta-service", () => ({
  crearVenta: jest.fn(),
  actualizarVenta: jest.fn(),
  cancelarVenta: jest.fn(),
}));
jest.mock("../infrastructure/venta-repository", () => ({
  tieneRolPermitidoEnTx: jest.fn(),
}));

import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";

const mockCtx = { empresaId: 1, sucursalId: 1, usuarioId: 1, esAdmin: true };

beforeEach(() => {
  jest.resetAllMocks();
  (createClient as jest.Mock).mockResolvedValue({});
  (withTenantTransaction as jest.Mock).mockImplementation(
    (_c: unknown, fn: (t: unknown) => Promise<unknown>) => fn({}),
  );
  (getCurrentTenantContext as jest.Mock).mockResolvedValue(mockCtx);
  (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
});

const baseData = {
  id: 7,
  estado: "CONFIRMADA",
  facturaId: 80,
  ncf: "B0200000522",
  tipoNcf: "B02",
  correlativoInterno: "FAC-000001",
  subtotalGravado: "100.00",
  subtotalExento: "0.00",
  itbis: "18.00",
  descuento: "0.00",
  total: "118.00",
};

describe("confirmarVentaAction — credito verdict verbatim relay (D7/R-V25)", () => {
  it("relays the CONTADO verdict unchanged", async () => {
    (confirmarVenta as jest.Mock).mockResolvedValue({
      ok: true,
      data: { ...baseData, credito: { forma: "CONTADO" } },
    });
    const result = await confirmarVentaAction({ id: 7 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.credito).toEqual({ forma: "CONTADO" });
    // S2b: the adapter threads the ROLES_COBROS verdict-widening flag (4th arg).
    expect(confirmarVenta).toHaveBeenCalledWith(expect.anything(), mockCtx, { id: 7 }, true);
  });

  it("relays the CREDITO verdict (server-computed due date + emission instant) unchanged", async () => {
    // S2 (JD-A-002): the relay carries the cobros-computed due date, NEVER the
    // client's payment term — the POS prints the date as a plain string.
    const credito = {
      forma: "CREDITO",
      fechaVencimiento: "2026-03-16",
      fechaEmision: "2026-03-01T15:00:00.000Z",
    } as const;
    (confirmarVenta as jest.Mock).mockResolvedValue({
      ok: true,
      data: { ...baseData, credito },
    });
    const result = await confirmarVentaAction({ id: 7 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.credito).toBe(credito); // SAME object identity — zero transformation
    // The relayed shape carries no credit term at all.
    expect(credito).not.toHaveProperty("plazoCreditoDias");
  });

  it("keeps the ncfWarning passthrough green beside the relay", async () => {
    (confirmarVenta as jest.Mock).mockResolvedValue({
      ok: true,
      data: { ...baseData, credito: { forma: "CONTADO" } },
      warnings: [{ code: "NCF_UMBRAL_90" }],
    });
    const result = await confirmarVentaAction({ id: 7 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.ncfWarning).toBe("NCF_UMBRAL_90");
  });
});

describe("confirmarVentaAction — ROLES_COBROS verdict-widening flag (S2b)", () => {
  it("passes puedeVerDetalleCredito=false for a confirmation-only role (not a collector)", async () => {
    // ROLES_VENTA admits this caller, ROLES_COBROS does not: only Despachador
    // reaches this branch today. One decision per group, same transaction.
    (tieneRolPermitidoEnTx as jest.Mock).mockImplementation(
      (
        _tx: unknown,
        _usuarioId: unknown,
        _empresaId: unknown,
        roles: readonly string[],
      ) => Promise.resolve(!roles.includes("Cobrador")),
    );
    (confirmarVenta as jest.Mock).mockResolvedValue({
      ok: true,
      data: { ...baseData, credito: { forma: "CONTADO" } },
    });

    await confirmarVentaAction({ id: 7 });

    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
    expect(tieneRolPermitidoEnTx).toHaveBeenLastCalledWith(
      expect.anything(),
      mockCtx.usuarioId,
      mockCtx.empresaId,
      ["Administrador", "Operador", "Cobrador"],
    );
    expect(confirmarVenta).toHaveBeenCalledWith(expect.anything(), mockCtx, { id: 7 }, false);
  });

  it("refuses an unauthorized caller BEFORE the flag query (the gate still comes first)", async () => {
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);

    const result = await confirmarVentaAction({ id: 7 });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NO_AUTORIZADO");
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(1);
    expect(confirmarVenta).not.toHaveBeenCalled();
  });
});

describe("cancelarVentaAction — stock-ceiling rollback mapping", () => {
  it("maps the thrown sale-domain ceiling error after transaction rollback to its typed action result", async () => {
    (cancelarVenta as jest.Mock).mockRejectedValue(
      new VentaDomainError("STOCK_MAXIMO_EXCEDIDO" as never, { ventaId: 7 }),
    );

    await expect(cancelarVentaAction({ id: 7, motivo: "cancel test" })).resolves.toEqual({
      ok: false,
      error: {
        code: "STOCK_MAXIMO_EXCEDIDO",
        message:
          "La operación dejaría la existencia por encima del máximo permitido (999,999,999.999)",
      },
    });
  });
});
