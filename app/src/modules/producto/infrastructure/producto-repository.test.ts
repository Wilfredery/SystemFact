/**
 * Producto repository — audit PR-4 pins (row lock + frozen-when-inactive writes), unit level with a fake tx.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  actualizarProductoEnTx,
  bloquearProductoEnTx,
  desactivarProductoEnTx,
} from "./producto-repository";

function makeTx(count: number) {
  const raw = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    producto: { updateMany: jest.fn().mockResolvedValue({ count }) },
  };
  return { tx: raw as unknown as PrismaTx, raw };
}

describe("producto-repository — audit PR-4", () => {
  it("bloquearProductoEnTx: FOR UPDATE on the tenant's PRODUCTO row; true only when a row exists", async () => {
    const { tx, raw } = makeTx(0);
    expect(await bloquearProductoEnTx(tx, 1, 10)).toBe(false);
    raw.$queryRaw.mockResolvedValue([{ id: 10 }]);
    expect(await bloquearProductoEnTx(tx, 1, 10)).toBe(true);
    const [strings, ...values] = raw.$queryRaw.mock.calls[0];
    const sql = (strings as string[]).join("?");
    expect(sql).toContain('FROM "PRODUCTO"');
    expect(sql).toContain('"empresaId"');
    expect(sql).toMatch(/FOR UPDATE\s*$/);
    expect(values).toEqual([10, 1]);
  });

  it("actualizarProductoEnTx: an inactive product cannot be edited (activo: true in the WHERE) and maps to the conflict result", async () => {
    const { tx, raw } = makeTx(0);
    const res = await actualizarProductoEnTx(tx, 1, 10, 3, { nombre: "X" });
    expect(res).toEqual({ updated: false, newVersion: 3 });
    const arg = raw.producto.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 10, empresaId: 1, version: 3, activo: true });
    expect(arg.data).toEqual({ nombre: "X", version: 4 });
  });

  it("desactivarProductoEnTx: flips activo and bumps version, only while active", async () => {
    const { tx, raw } = makeTx(1);
    expect(await desactivarProductoEnTx(tx, 1, 10)).toEqual({ deactivated: true });
    expect(raw.producto.updateMany).toHaveBeenCalledWith({
      where: { id: 10, empresaId: 1, activo: true },
      data: { activo: false, version: { increment: 1 } },
    });
  });
});
