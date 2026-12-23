import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { buscarPagoPorIdempotenciaEnTx, leerHistorialPagosFacturaEnTx } from "./pago-repository";

// The generated client is only needed for `Prisma.Decimal` on the WRITE path;
// this unit pins the read shape with a plain stub so no DB driver is touched.
jest.mock("@/generated/prisma/client", () => ({
  Prisma: { Decimal: jest.fn() },
}));

const ctx: TenantCtx = { empresaId: 4, sucursalId: 5, usuarioId: 6, esAdmin: true };

function txCon(filas: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(filas);
  return { tx: { pago: { findMany } } as unknown as PrismaTx, findMany };
}

describe("leerHistorialPagosFacturaEnTx (S13 Historial de Pagos)", () => {
  it("reads EVERY PAGO row of the invoice, tenant-pinned, newest first", async () => {
    const { tx, findMany } = txCon([
      {
        correlativoRecibo: 42,
        fecha: new Date("2026-02-02T10:00:00.000Z"),
        tipo: "COBRO",
        estado: "APLICADO",
        monto: { toFixed: () => "1500.00" },
        metodoPago: "EFECTIVO",
        usuario: { nombre: "Ana" },
      },
      {
        correlativoRecibo: 41,
        fecha: new Date("2026-02-01T10:00:00.000Z"),
        tipo: "REEMBOLSO",
        estado: "REGISTRADO",
        monto: { toFixed: () => "100.00" },
        metodoPago: "EFECTIVO",
        usuario: { nombre: "Luis" },
      },
    ]);

    const historial = await leerHistorialPagosFacturaEnTx(tx, ctx, 12);

    expect(findMany).toHaveBeenCalledTimes(1);
    const args = findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
      orderBy: readonly Record<string, string>[];
      select: Record<string, unknown>;
    };
    // Multi-tenancy: the invoice AND the empresa pin, never the id alone.
    expect(args.where).toEqual({ facturaId: 12, empresaId: ctx.empresaId });
    // Newest first, with a deterministic tie-break (never an unstable order).
    expect(args.orderBy).toEqual([{ fecha: "desc" }, { id: "desc" }]);
    // The receipt label and the acting user's name ride the read (no N+1).
    expect(args.select).toHaveProperty("correlativoRecibo");
    expect(args.select).toHaveProperty("usuario");
    // Money crosses as a Decimal(12,2) STRING — never a float.
    expect(historial).toEqual([
      {
        correlativoRecibo: 42,
        fecha: new Date("2026-02-02T10:00:00.000Z"),
        tipo: "COBRO",
        estado: "APLICADO",
        monto: "1500.00",
        metodoPago: "EFECTIVO",
        usuarioNombre: "Ana",
      },
      {
        correlativoRecibo: 41,
        fecha: new Date("2026-02-01T10:00:00.000Z"),
        tipo: "REEMBOLSO",
        estado: "REGISTRADO",
        monto: "100.00",
        metodoPago: "EFECTIVO",
        usuarioNombre: "Luis",
      },
    ]);
  });

  it("returns an empty history when the invoice has no payments", async () => {
    const { tx } = txCon([]);
    await expect(leerHistorialPagosFacturaEnTx(tx, ctx, 12)).resolves.toEqual([]);
  });
});

/**
 * T8/S8 — the idempotency pre-check widen window is the shared
 * `conSucursalAmpliadaEnTx` helper. Pins that survive the dedup: clear → read →
 * restore in that order, the restore writes the CALLER's branch back, and a
 * failed read still restores before the error propagates (the never-ending
 * transaction is never left company-wide for the caller's later PAGO writes).
 */
describe("buscarPagoPorIdempotenciaEnTx (T8 widen dedup)", () => {
  function txIdempotencia(opts: { hit?: { id: number } | null; fallaLectura?: boolean }) {
    const llamadas: { sql: string; valores: unknown[] }[] = [];
    const findFirst = jest.fn(async () => {
      llamadas.push({ sql: "read", valores: [] });
      if (opts.fallaLectura === true) throw new Error("aborto-lectura");
      return opts.hit ?? null;
    });
    const tx = {
      $executeRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
        llamadas.push({ sql: s.join("?"), valores: v });
        return 0;
      }),
      pago: { findFirst },
    };
    return { tx: tx as unknown as PrismaTx, llamadas, findFirst };
  }

  it("clear → read → restore of ctx.sucursalId, and maps the hit to its id", async () => {
    const { tx, llamadas, findFirst } = txIdempotencia({ hit: { id: 12 } });
    const r = await buscarPagoPorIdempotenciaEnTx(tx, ctx, "k-1");
    expect(r).toEqual({ id: 12 });
    expect(findFirst).toHaveBeenCalledWith({
      where: { empresaId: ctx.empresaId, idempotencyKey: "k-1" },
      select: { id: true },
    });
    expect(llamadas).toHaveLength(3);
    expect(llamadas[0]!.sql).toContain("app.current_sucursal_id");
    expect(llamadas[0]!.valores).toEqual([]);
    expect(llamadas[1]!.sql).toBe("read");
    expect(llamadas[2]!.sql).toContain("app.current_sucursal_id");
    expect(llamadas[2]!.valores).toEqual([String(ctx.sucursalId)]);
  });

  it("a fresh key returns null but still restores the branch GUC", async () => {
    const { tx, llamadas } = txIdempotencia({ hit: null });
    await expect(buscarPagoPorIdempotenciaEnTx(tx, ctx, "k-2")).resolves.toBeNull();
    expect(llamadas).toHaveLength(3);
    expect(llamadas[2]!.valores).toEqual([String(ctx.sucursalId)]);
  });

  it("a FAILED read still restores the branch GUC and rethrows the read error", async () => {
    const { tx, llamadas } = txIdempotencia({ fallaLectura: true });
    await expect(buscarPagoPorIdempotenciaEnTx(tx, ctx, "k-3")).rejects.toThrow("aborto-lectura");
    expect(llamadas).toHaveLength(3);
    expect(llamadas[2]!.sql).toContain("app.current_sucursal_id");
    expect(llamadas[2]!.valores).toEqual([String(ctx.sucursalId)]);
  });
});
