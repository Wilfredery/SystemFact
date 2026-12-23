/**
 * Cobros — receipt correlativo allocator, unit level with a fake tx (T8/S8).
 *
 * The widen window is the shared `conSucursalAmpliadaEnTx` helper; these pins
 * survive the dedup: the EMPRESA `FOR UPDATE` lock stays FIRST and inline, the
 * statement order is lock → clear → MAX read → restore, and the allocator
 * issues NO write itself — the PAGO insert is the caller's, made after this
 * returns (the app layer passes the same `tx`). A failed MAX read still
 * restores and the original read error surfaces, never a restore error.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { asignarCorrelativoReciboEnTx } from "./recibo.repository";

interface Llamada {
  readonly tipo: "exec" | "read";
  readonly sql: string;
  readonly valores: unknown[];
}

function txCorrelativo(opts: { fallaLectura?: boolean } = {}) {
  const llamadas: Llamada[] = [];
  const tx = {
    $executeRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
      llamadas.push({ tipo: "exec", sql: s.join("?"), valores: v });
      return 0;
    }),
    $queryRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
      llamadas.push({ tipo: "read", sql: s.join("?"), valores: v });
      if (opts.fallaLectura === true) throw new Error("aborto-lectura");
      return [{ next: 31 }];
    }),
  };
  // No Prisma model is exposed: any write inside the allocator would throw
  // TypeError right there, pinning "no write before the restore".
  return { tx: tx as unknown as PrismaTx, llamadas };
}

describe("asignarCorrelativoReciboEnTx (T8 widen dedup)", () => {
  it("lock → clear → MAX read → restore, in that exact order, returning the number", async () => {
    const { tx, llamadas } = txCorrelativo();
    const n = await asignarCorrelativoReciboEnTx(tx, 7, 9);
    expect(n).toBe(31);
    expect(llamadas.map((l) => l.tipo)).toEqual(["exec", "exec", "read", "exec"]);
    expect(llamadas[0]!.sql).toContain('FROM "EMPRESA"');
    expect(llamadas[0]!.sql).toMatch(/FOR UPDATE\s*$/);
    expect(llamadas[0]!.valores).toEqual([7]);
    expect(llamadas[1]!.sql).toContain("app.current_sucursal_id");
    expect(llamadas[1]!.valores).toEqual([]);
    expect(llamadas[2]!.sql).toContain('FROM "PAGO"');
    expect(llamadas[2]!.valores).toEqual([7]);
    expect(llamadas[3]!.sql).toContain("app.current_sucursal_id");
    expect(llamadas[3]!.valores).toEqual(["9"]);
  });

  it("an empty MAX result still yields 1 after restoring", async () => {
    const { tx } = txCorrelativo();
    (tx as unknown as { $queryRaw: jest.Mock }).$queryRaw.mockResolvedValueOnce([]);
    await expect(asignarCorrelativoReciboEnTx(tx, 7, 9)).resolves.toBe(1);
  });

  it("a FAILED MAX read still restores the branch GUC and rethrows the read error", async () => {
    const { tx, llamadas } = txCorrelativo({ fallaLectura: true });
    await expect(asignarCorrelativoReciboEnTx(tx, 7, 9)).rejects.toThrow("aborto-lectura");
    expect(llamadas).toHaveLength(4);
    expect(llamadas[3]!.sql).toContain("app.current_sucursal_id");
    expect(llamadas[3]!.valores).toEqual(["9"]);
  });
});
