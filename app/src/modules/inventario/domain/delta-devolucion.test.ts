/**
 * DB-free unit tests for the pure return-line stock delta
 * (odd/tasks/stock-refund-fixes.md, T1 → S1/S2). The domain imports nothing from
 * Prisma/Next/React, so no harness is needed.
 *
 * Pinned rules:
 *   - VENDIBLE → +cantidad (the unit physically comes back and is sellable).
 *   - DANADO   → 0 (the unit left the shelf when it was returned damaged and
 *                disposed as merma; debiting it a SECOND time is a phantom loss,
 *                and it must never be subject to a ceiling or a shortage block).
 *   - cantidad <= 0 → CANTIDAD_INVALIDA (the magnitude is always positive).
 */

import { Decimal } from "decimal.js";
import { calcularDeltaDevolucion } from "./delta-devolucion";
import { CANTIDAD_INVALIDA, InventarioDomainError } from "./errors";

/** Runs `fn` and returns the stable code of the InventarioDomainError it threw. */
function codigoDe(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(InventarioDomainError);
    return (err as InventarioDomainError).code;
  }
  throw new Error("expected the call to throw an InventarioDomainError");
}

describe("calcularDeltaDevolucion", () => {
  it("restocks a VENDIBLE line with the positive magnitude", () => {
    const delta = calcularDeltaDevolucion("VENDIBLE", new Decimal("4"));

    expect(delta).toBeInstanceOf(Decimal);
    expect(delta.isPositive()).toBe(true);
    expect(delta.toFixed(3)).toBe("4.000");
  });

  it("nets a DANADO line to zero (already disposed on the physical return)", () => {
    const delta = calcularDeltaDevolucion("DANADO", new Decimal("4"));

    expect(delta).toBeInstanceOf(Decimal);
    expect(delta.isZero()).toBe(true);
    expect(delta.toFixed(3)).toBe("0.000");
  });

  it("returns +n for VENDIBLE and 0 for DANADO of the same product and magnitude", () => {
    const cantidad = new Decimal("2.500");
    const productoId = 7; // the rule is sign-only; both calls use the same inputs

    expect(productoId).toBe(7);
    expect(calcularDeltaDevolucion("VENDIBLE", cantidad).toFixed(3)).toBe("2.500");
    expect(calcularDeltaDevolucion("DANADO", cantidad).toFixed(3)).toBe("0.000");
  });

  it("preserves the Decimal(12,3) shapes of the input magnitude", () => {
    expect(calcularDeltaDevolucion("VENDIBLE", new Decimal("3.000")).toFixed(3)).toBe(
      "3.000",
    );
    expect(calcularDeltaDevolucion("VENDIBLE", new Decimal("0.500")).toFixed(3)).toBe(
      "0.500",
    );
    expect(calcularDeltaDevolucion("DANADO", new Decimal("3.000")).toFixed(3)).toBe(
      "0.000",
    );
    expect(calcularDeltaDevolucion("DANADO", new Decimal("0.500")).toFixed(3)).toBe(
      "0.000",
    );
  });

  it.each(["0", "0.000", "-1", "-0.500"])(
    "rejects a VENDIBLE cantidad of %s with CANTIDAD_INVALIDA",
    (cantidad) => {
      expect(codigoDe(() => calcularDeltaDevolucion("VENDIBLE", new Decimal(cantidad)))).toBe(
        CANTIDAD_INVALIDA,
      );
    },
  );

  it.each(["0", "0.000", "-1", "-0.500"])(
    "rejects a DANADO cantidad of %s with CANTIDAD_INVALIDA (never a silent zero)",
    (cantidad) => {
      expect(codigoDe(() => calcularDeltaDevolucion("DANADO", new Decimal(cantidad)))).toBe(
        CANTIDAD_INVALIDA,
      );
    },
  );
});
