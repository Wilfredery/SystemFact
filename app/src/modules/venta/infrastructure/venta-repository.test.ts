import {
  leerClienteParaVentaEnTx,
  leerClienteParaElegibilidadEnTx,
  leerProductosParaLineasVentaEnTx,
} from "./venta-repository";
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

describe("leerClienteParaElegibilidadEnTx (audit PR-4)", () => {
  it("takes a tenant-scoped FOR KEY SHARE lock on the CLIENTE row BEFORE reading it, and returns activo", async () => {
    const fila = { esConsumidorFinal: false, identificacionFiscal: "131045677", plazoCreditoDias: 30, activo: false };
    const { tx, raw, order } = makeTx(fila);
    expect(await leerClienteParaElegibilidadEnTx(tx, 1, 5)).toEqual(fila);
    const [strings, ...values] = raw.$queryRaw.mock.calls[0];
    const sql = (strings as string[]).join("?");
    expect(sql).toContain('FROM "CLIENTE"');
    expect(sql).toContain('"empresaId"');
    expect(sql).toMatch(/FOR KEY SHARE\s*$/);
    expect(values).toEqual([5, 1]);
    expect(order).toEqual(["lock", "read"]);
    expect(raw.cliente.findFirst).toHaveBeenCalledWith({
      where: { id: 5, empresaId: 1 },
      select: {
        esConsumidorFinal: true,
        identificacionFiscal: true,
        plazoCreditoDias: true,
        activo: true,
      },
    });
  });

  it("a foreign / missing id still resolves to null", async () => {
    const { tx } = makeTx(null);
    expect(await leerClienteParaElegibilidadEnTx(tx, 1, 99)).toBeNull();
  });
});

describe("leerProductosParaLineasVentaEnTx (audit PR-4)", () => {
  function makeProductoTx() {
    const order: string[] = [];
    const raw = {
      $queryRaw: jest.fn().mockImplementation(async () => {
        order.push("lock");
        return [];
      }),
      producto: {
        findMany: jest.fn().mockImplementation(async () => {
          order.push("read");
          return [];
        }),
      },
    };
    return { tx: raw as unknown as PrismaTx, raw, order };
  }

  it("takes ONE FOR KEY SHARE lock over the unique ids in ascending order BEFORE the typed read", async () => {
    const { tx, raw, order } = makeProductoTx();
    await leerProductosParaLineasVentaEnTx(tx, 1, [9, 3, 9, 5]);
    expect(raw.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = raw.$queryRaw.mock.calls[0];
    const sql = (strings as string[]).join("?");
    expect(sql).toContain('FROM "PRODUCTO"');
    expect(sql).toContain('"empresaId"');
    expect(sql).toContain('ORDER BY "id"');
    expect(sql).toMatch(/FOR KEY SHARE\s*$/);
    expect(values).toEqual([1, [3, 5, 9]]);
    expect(order).toEqual(["lock", "read"]);
    expect(raw.producto.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { empresaId: 1, id: { in: [9, 3, 9, 5] } } }),
    );
  });

  it("an empty id list takes no lock and reads nothing", async () => {
    const { tx, raw } = makeProductoTx();
    expect(await leerProductosParaLineasVentaEnTx(tx, 1, [])).toEqual([]);
    expect(raw.$queryRaw).not.toHaveBeenCalled();
    expect(raw.producto.findMany).not.toHaveBeenCalled();
  });
});
