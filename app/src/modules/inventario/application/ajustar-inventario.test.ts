/**
 * Application integration tests for the manual adjustment (tasks 5.4).
 *
 * The repository (which owns the row lock, the non-negative invariant and the
 * movement/audit appends) is mocked so the use-case orchestration and its typed
 * error mapping are proven DB-free, consistent with the producto convention.
 */

import { ajustarInventario } from "./ajustar-inventario";
import { ajustarStockEnTx } from "../infrastructure/inventario-repository";
import {
  CANTIDAD_INVALIDA,
  INVENTARIO_NO_ENCONTRADO,
  MOTIVO_NO_VALIDO,
  MOTIVO_VACIO,
  STOCK_INSUFICIENTE,
  STOCK_MAXIMO_EXCEDIDO,
  IDEMPOTENCIA_CONFLICTO,
  InventarioDomainError,
} from "../domain/errors";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/inventario-repository", () => ({
  ajustarStockEnTx: jest.fn(),
}));

const ctx: TenantCtx = {
  empresaId: 1,
  sucursalId: 1,
  usuarioId: 7,
  esAdmin: false,
};

function makeTx(): PrismaTx {
  return {} as unknown as PrismaTx;
}

describe("ajustarInventario", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("applies a positive adjustment and returns the before/after snapshot", async () => {
    const tx = makeTx();
    (ajustarStockEnTx as jest.Mock).mockResolvedValue({
      inventoryId: 100,
      previousQuantity: "3.000",
      newQuantity: "8.000",
    });

    const result = await ajustarInventario(tx, ctx, {
      productoId: 5,
      cantidad: "5",
      motivo: "Conteo físico",
      claveIdempotencia: "k-ntariotestts-50",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual({
        inventarioId: 100,
        productoId: 5,
        cantidadAnterior: "3.000",
        cantidadNueva: "8.000",
      });
    }
    // The signed delta reaches the repository with the manual source.
    expect(ajustarStockEnTx).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({
        productoId: 5,
        delta: "5",
        motivo: "Conteo físico",
      }),
    );
  });

  it("passes a negative delta through for a stock-reducing adjustment", async () => {
    (ajustarStockEnTx as jest.Mock).mockResolvedValue({
      inventoryId: 100,
      previousQuantity: "10.000",
      newQuantity: "6.000",
    });

    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "-4",
      motivo: "Merma",
      claveIdempotencia: "k-ntariotestts-84",
    });

    expect(result.ok).toBe(true);
    const passed = (ajustarStockEnTx as jest.Mock).mock.calls[0][2];
    expect(passed.delta).toBe("-4");
  });

  it("rejects an empty motivo with MOTIVO_VACIO and does not mutate", async () => {
    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "5",
      motivo: "   ",
      claveIdempotencia: "k-ntariotestts-96",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(MOTIVO_VACIO);
    expect(ajustarStockEnTx).not.toHaveBeenCalled();
  });

  it("rejects a reason outside the frozen enum with MOTIVO_NO_VALIDO and does not mutate", async () => {
    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "5",
      motivo: "Motivo inventado",
      claveIdempotencia: "k-ntariotestts-102",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(MOTIVO_NO_VALIDO);
    expect(ajustarStockEnTx).not.toHaveBeenCalled();
  });

  it("composes the frozen reason and the detail into one stored motivo", async () => {
    (ajustarStockEnTx as jest.Mock).mockResolvedValue({
      inventoryId: 100,
      previousQuantity: "3.000",
      newQuantity: "8.000",
    });

    await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "5",
      motivo: "Merma",
      observaciones: "Saco roto en el almacén",
      claveIdempotencia: "k-ntariotestts-103",
    });

    expect(ajustarStockEnTx).toHaveBeenCalledWith(
      expect.anything(),
      ctx,
      expect.objectContaining({ motivo: "Merma: Saco roto en el almacén" }),
    );
  });

  it("stores the bare enum reason when there are no observaciones", async () => {
    (ajustarStockEnTx as jest.Mock).mockResolvedValue({
      inventoryId: 100,
      previousQuantity: "3.000",
      newQuantity: "8.000",
    });

    await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "5",
      motivo: "Conteo físico",
      claveIdempotencia: "k-ntariotestts-104",
    });

    expect(ajustarStockEnTx).toHaveBeenCalledWith(
      expect.anything(),
      ctx,
      expect.objectContaining({ motivo: "Conteo físico" }),
    );
  });

  it("rejects a zero adjustment with CANTIDAD_INVALIDA and no DB access", async () => {
    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "0",
      motivo: "Merma",
      claveIdempotencia: "k-ntariotestts-108",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(CANTIDAD_INVALIDA);
    expect(ajustarStockEnTx).not.toHaveBeenCalled();
  });

  it("rejects a malformed quantity with CANTIDAD_INVALIDA before any DB access", async () => {
    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "abc",
      motivo: "Corrección de error",
      claveIdempotencia: "k-ntariotestts-120",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(CANTIDAD_INVALIDA);
    expect(ajustarStockEnTx).not.toHaveBeenCalled();
  });

  // Slice C5 / D18 (auditoría 2026-12-13, S15a): the magnitude guard must NOT
  // round. `delta.abs().toFixed(3)` silently turned a 4-decimal delta into a
  // valid one for non-HTTP callers, so the check now compares the Decimal
  // against its own toDecimalPlaces(3) and rejects anything that moves.
  it("accepts a magnitude with exactly 3 decimals and passes the Decimal through as-is", async () => {
    (ajustarStockEnTx as jest.Mock).mockResolvedValue({
      inventoryId: 100,
      previousQuantity: "3.000",
      newQuantity: "3.125",
    });

    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "0.125",
      motivo: "Conteo físico",
      claveIdempotencia: "k-c5-0125",
    });

    expect(result.ok).toBe(true);
    const passed = (ajustarStockEnTx as jest.Mock).mock.calls[0][2];
    expect(passed.delta).toBe("0.125");
  });

  it.each(["0.0005", "1e-4", "-0.0005"])(
    "rejects the 4-decimal magnitude %s with CANTIDAD_INVALIDA and no DB access (never rounded into validity)",
    async (cantidad) => {
      const result = await ajustarInventario(makeTx(), ctx, {
        productoId: 5,
        cantidad,
        motivo: "Conteo físico",
        claveIdempotencia: `k-c5-${cantidad}`,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe(CANTIDAD_INVALIDA);
      expect(ajustarStockEnTx).not.toHaveBeenCalled();
    },
  );

  it("maps the repository's insufficient-stock rejection to STOCK_INSUFICIENTE", async () => {
    (ajustarStockEnTx as jest.Mock).mockRejectedValue(
      new InventarioDomainError(STOCK_INSUFICIENTE),
    );

    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "-4",
      motivo: "Merma",
      claveIdempotencia: "k-ntariotestts-136",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(STOCK_INSUFICIENTE);
  });

  it("hands the idempotency key to the repository untouched", async () => {
    (ajustarStockEnTx as jest.Mock).mockResolvedValue({
      inventoryId: 9,
      previousQuantity: "3.000",
      newQuantity: "8.000",
    });

    await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "5",
      motivo: "Conteo físico",
      claveIdempotencia: "clave-unica-123",
    });

    expect(ajustarStockEnTx).toHaveBeenCalledWith(
      expect.anything(),
      ctx,
      expect.objectContaining({ claveIdempotencia: "clave-unica-123" }),
    );
  });

  it("maps the repository's reused-key rejection to IDEMPOTENCIA_CONFLICTO", async () => {
    (ajustarStockEnTx as jest.Mock).mockRejectedValue(
      new InventarioDomainError(IDEMPOTENCIA_CONFLICTO),
    );

    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "7",
      motivo: "Otro",
      claveIdempotencia: "clave-unica-123",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(IDEMPOTENCIA_CONFLICTO);
  });

  it("maps the repository's stock-ceiling rejection to STOCK_MAXIMO_EXCEDIDO", async () => {
    (ajustarStockEnTx as jest.Mock).mockRejectedValue(
      new InventarioDomainError(STOCK_MAXIMO_EXCEDIDO),
    );

    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 5,
      cantidad: "999999999",
      motivo: "Conteo físico",
      claveIdempotencia: "k-ntariotestts-151",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(STOCK_MAXIMO_EXCEDIDO);
  });

  it("maps a foreign/non-existent product rejection to INVENTARIO_NO_ENCONTRADO", async () => {
    (ajustarStockEnTx as jest.Mock).mockRejectedValue(
      new InventarioDomainError(INVENTARIO_NO_ENCONTRADO),
    );

    const result = await ajustarInventario(makeTx(), ctx, {
      productoId: 999,
      cantidad: "5",
      motivo: "Conteo físico",
      claveIdempotencia: "k-ntariotestts-166",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(INVENTARIO_NO_ENCONTRADO);
  });

  it("re-throws unexpected repository errors instead of swallowing them", async () => {
    (ajustarStockEnTx as jest.Mock).mockRejectedValue(new Error("boom"));

    await expect(
      ajustarInventario(makeTx(), ctx, {
        productoId: 5,
        cantidad: "5",
        motivo: "Corrección de error",
        claveIdempotencia: "k-ntariotestts-180",
      }),
    ).rejects.toThrow("boom");
  });
});
