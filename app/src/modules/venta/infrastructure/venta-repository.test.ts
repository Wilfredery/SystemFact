import { leerClienteParaVentaEnTx } from "./venta-repository";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

function makeTx(row: unknown) {
  const order: string[] = [];
  const tx = {
    $queryRaw: jest.fn().mockImplementation(async () => {
      order.push("lock");
      return [];
    }),
    cliente: {
      findFirst: jest.fn().mockImplementation(async () => {
        order.push("read");
        return row;
      }),
    },
  };
  return { tx: tx as unknown as PrismaTx, raw: tx, order };
}

describe("leerClienteParaVentaEnTx", () => {
  it("takes a tenant-scoped FOR SHARE lock on the CLIENTE row BEFORE reading it", async () => {
    const { tx, raw, order } = makeTx({ id: 5, activo: true, esConsumidorFinal: false });
    await leerClienteParaVentaEnTx(tx, 1, 5);
    const [strings, ...values] = raw.$queryRaw.mock.calls[0];
    const sql = (strings as string[]).join("?");
    expect(sql).toContain('FROM "CLIENTE"');
    expect(sql).toContain('"empresaId"');
    expect(sql).toMatch(/FOR SHARE\s*$/);
    expect(values).toEqual([5, 1]);
    expect(order).toEqual(["lock", "read"]);
  });

  it("returns the same row and the same empresa-scoped read as before", async () => {
    const row = { id: 5, activo: false, esConsumidorFinal: false };
    const { tx, raw } = makeTx(row);
    expect(await leerClienteParaVentaEnTx(tx, 1, 5)).toEqual(row);
    expect(raw.cliente.findFirst).toHaveBeenCalledWith({
      where: { id: 5, empresaId: 1 },
      select: { id: true, activo: true, esConsumidorFinal: true },
    });
  });

  it("foreign / missing id still resolves to null", async () => {
    const { tx } = makeTx(null);
    expect(await leerClienteParaVentaEnTx(tx, 1, 99)).toBeNull();
  });
});
