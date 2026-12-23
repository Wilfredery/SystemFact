import {
  asignarCorrelativoFacturaEnTx,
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

/**
 * T8/S8 — the correlativo widen window is the shared `conSucursalAmpliadaEnTx`
 * helper. These pins hold after the dedup: the EMPRESA `FOR UPDATE` lock stays
 * FIRST and inline, the sequence is lock → clear → MAX read → restore, and the
 * allocator performs NO write of its own — every statement it issues ends with
 * the restore, so the FACTURA insert (a separate `crearFacturaEnTx` call made
 * by the app layer after this returns) can never run inside a widened window.
 * A failed MAX read still restores, and the ORIGINAL read error is the one that
 * surfaces (the restore failure never masks it).
 */
describe("asignarCorrelativoFacturaEnTx (T8 widen dedup)", () => {
  interface Llamada {
    readonly tipo: "exec" | "read";
    readonly sql: string;
    readonly valores: unknown[];
  }

  function txCorrelativo(opts: { fallaLectura?: boolean; fallaRestauracion?: boolean } = {}) {
    const llamadas: Llamada[] = [];
    const tx = {
      $executeRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
        llamadas.push({ tipo: "exec", sql: s.join("?"), valores: v });
        return 0;
      }),
      $queryRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
        llamadas.push({ tipo: "read", sql: s.join("?"), valores: v });
        if (opts.fallaLectura === true) throw new Error("aborto-lectura");
        return [{ next: 42 }];
      }),
    };
    // A write would reach a model method the fake does not expose: any Prisma
    // model call (venta/factura create/update) throws TypeError on the spot.
    return { tx: tx as unknown as PrismaTx, llamadas };
  }

  const esWiden = (l: Llamada) =>
    l.tipo === "exec" && l.sql.includes("app.current_sucursal_id") && l.valores.length === 0;
  const esRestore = (l: Llamada, sucursalId: number) =>
    l.tipo === "exec" &&
    l.sql.includes("app.current_sucursal_id") &&
    l.valores.length === 1 &&
    l.valores[0] === String(sucursalId);

  it("lock → clear → MAX read → restore, in that exact order, no write in between", async () => {
    const { tx, llamadas } = txCorrelativo();
    const correlativo = await asignarCorrelativoFacturaEnTx(tx, 7, 9);
    expect(correlativo).toBe("FAC-000042");
    expect(llamadas).toHaveLength(4);
    expect(llamadas[0]!.tipo).toBe("exec");
    expect(llamadas[0]!.sql).toContain('FROM "EMPRESA"');
    expect(llamadas[0]!.sql).toMatch(/FOR UPDATE\s*$/);
    expect(llamadas[0]!.valores).toEqual([7]);
    expect(esWiden(llamadas[1]!)).toBe(true);
    expect(llamadas[2]!.tipo).toBe("read");
    expect(llamadas[2]!.sql).toContain('FROM "FACTURA"');
    expect(llamadas[2]!.valores).toEqual([7]);
    expect(esRestore(llamadas[3]!, 9)).toBe(true);
  });

  it("a FAILED MAX read still restores the branch GUC and rethrows the read error", async () => {
    const { tx, llamadas } = txCorrelativo({ fallaLectura: true });
    await expect(asignarCorrelativoFacturaEnTx(tx, 7, 9)).rejects.toThrow("aborto-lectura");
    expect(llamadas).toHaveLength(4);
    expect(esRestore(llamadas[3]!, 9)).toBe(true);
  });

});
