/**
 * Compra repository — filtered listing `where` (S7), unit level with a fake tx.
 *
 * The filters are AND-combined on top of the tenant anchor: `empresaId` is
 * always present (never a filter-only query), and page and count must share the
 * SAME `where` so the total describes the rows actually shown. A blank search
 * term is not a filter at all (it would otherwise match every supplier).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
// The unit config maps the generated client to the test stub, which exposes only
// a few enums; the confirm path needs the full enum set + Prisma.Decimal.
jest.mock("@/generated/prisma/client", () => {
  const enums = jest.requireActual("@/generated/prisma/enums");
  const { Decimal } = jest.requireActual("decimal.js");
  return { ...enums, Prisma: { Decimal } };
});

import {
  confirmarCompraEnTx,
  contarComprasEnTx,
  leerProveedorClasificadoEnTx,
  leerProductosParaLineasEnTx,
  listarComprasEnTx,
} from "./compra-repository";

const ctx: TenantCtx = {
  empresaId: 1,
  sucursalId: 2,
  usuarioId: 3,
  esAdmin: true,
};

function makeTx(): PrismaTx {
  return {
    compra: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
  } as unknown as PrismaTx;
}

describe("listarComprasEnTx — filters (S7)", () => {
  it("pins empresaId only when no filter is given", async () => {
    const tx = makeTx();
    await listarComprasEnTx(tx, ctx, { page: 1, limit: 25 });

    const args = (tx.compra.findMany as jest.Mock).mock.calls[0][0];
    expect(args.where).toEqual({ empresaId: 1 });
    expect(args.skip).toBe(0);
    expect(args.take).toBe(25);
  });

  it("AND-combines estado, tipoCompra and an insensitive supplier search", async () => {
    const tx = makeTx();
    await listarComprasEnTx(tx, ctx, {
      page: 3,
      limit: 10,
      estado: "PENDIENTE",
      tipoCompra: "MERCANCIA",
      proveedorBusqueda: "Acme",
    });

    const args = (tx.compra.findMany as jest.Mock).mock.calls[0][0];
    expect(args.where).toEqual({
      empresaId: 1,
      estado: "PENDIENTE",
      tipoCompra: "MERCANCIA",
      proveedor: { nombre: { contains: "Acme", mode: "insensitive" } },
    });
    expect(args.skip).toBe(20);
    expect(args.take).toBe(10);
    expect(args.orderBy).toEqual([{ fecha: "desc" }, { id: "desc" }]);
  });

  it("ignores a blank supplier search instead of matching everything", async () => {
    const tx = makeTx();
    await listarComprasEnTx(tx, ctx, {
      page: 1,
      limit: 25,
      proveedorBusqueda: "   ",
    });

    const args = (tx.compra.findMany as jest.Mock).mock.calls[0][0];
    expect(args.where).toEqual({ empresaId: 1 });
  });
});

describe("contarComprasEnTx — filters (S7)", () => {
  it("counts with the same filtered where as the page query", async () => {
    const tx = makeTx();
    const query = {
      page: 1,
      limit: 25,
      estado: "RECIBIDA" as const,
      tipoCompra: "ALQUILER" as const,
      proveedorBusqueda: "Acme",
    };
    await listarComprasEnTx(tx, ctx, query);
    await contarComprasEnTx(tx, ctx, query);

    const findArgs = (tx.compra.findMany as jest.Mock).mock.calls[0][0];
    const countArgs = (tx.compra.count as jest.Mock).mock.calls[0][0];
    expect(countArgs.where).toEqual(findArgs.where);
    expect(countArgs.where).toEqual({
      empresaId: 1,
      estado: "RECIBIDA",
      tipoCompra: "ALQUILER",
      proveedor: { nombre: { contains: "Acme", mode: "insensitive" } },
    });
  });
});

describe("leerProveedorClasificadoEnTx (audit PR-4)", () => {
  it("takes a tenant-scoped FOR KEY SHARE lock on the PROVEEDOR row BEFORE reading it", async () => {
    const order: string[] = [];
    const raw = {
      $queryRaw: jest.fn().mockImplementation(async () => {
        order.push("lock");
        return [];
      }),
      proveedor: {
        findFirst: jest.fn().mockImplementation(async () => {
          order.push("read");
          return { id: 4, activo: false, tipoProveedor: "FORMAL", tipoPersona: "JURIDICA" };
        }),
      },
    };
    const res = await leerProveedorClasificadoEnTx(raw as unknown as PrismaTx, 1, 4);
    expect(res).toEqual({ id: 4, activo: false, tipoProveedor: "FORMAL", tipoPersona: "JURIDICA" });
    const [strings, ...values] = raw.$queryRaw.mock.calls[0];
    const sql = (strings as string[]).join("?");
    expect(sql).toContain('FROM "PROVEEDOR"');
    expect(sql).toContain('"empresaId"');
    expect(sql).toMatch(/FOR KEY SHARE\s*$/);
    expect(values).toEqual([4, 1]);
    expect(order).toEqual(["lock", "read"]);
  });

  it("a foreign / missing id still resolves to null", async () => {
    const raw = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      proveedor: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    expect(await leerProveedorClasificadoEnTx(raw as unknown as PrismaTx, 1, 99)).toBeNull();
  });
});

describe("leerProductosParaLineasEnTx (audit PR-4)", () => {
  it("takes ONE FOR KEY SHARE lock over the unique ids in ascending order BEFORE the typed read", async () => {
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
    await leerProductosParaLineasEnTx(raw as unknown as PrismaTx, 1, [8, 2, 8]);
    expect(raw.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = raw.$queryRaw.mock.calls[0];
    const sql = (strings as string[]).join("?");
    expect(sql).toContain('FROM "PRODUCTO"');
    expect(sql).toContain('"empresaId"');
    expect(sql).toContain('ORDER BY "id"');
    expect(sql).toMatch(/FOR KEY SHARE\s*$/);
    expect(values).toEqual([1, [2, 8]]);
    expect(order).toEqual(["lock", "read"]);
    expect(raw.producto.findMany).toHaveBeenCalledWith({
      where: { empresaId: 1, id: { in: [8, 2, 8] } },
      select: { id: true, activo: true, tasaItbis: true },
    });
  });

  it("an empty id list takes no lock", async () => {
    const raw = { $queryRaw: jest.fn(), producto: { findMany: jest.fn() } };
    expect(await leerProductosParaLineasEnTx(raw as unknown as PrismaTx, 1, [])).toEqual([]);
    expect(raw.$queryRaw).not.toHaveBeenCalled();
  });
});

/**
 * T8/S8 — the CMP correlativo widen is the shared `conSucursalAmpliadaEnTx`
 * helper. Pinned through the exported `confirmarCompraEnTx`: EMPRESA `FOR
 * UPDATE` first, clear → MAX read → restore, and the `COMPRA` UPDATE (the only
 * write) runs strictly AFTER the restore, so the branch-pinned row never lands
 * inside the company-wide window. A failed MAX read still restores.
 */
describe("confirmarCompraEnTx — correlativo widen dedup (T8)", () => {
  interface Llamada {
    readonly tipo: "exec" | "read" | "update";
    readonly sql: string;
    readonly valores: unknown[];
  }

  function txConfirmar(opts: { fallaLectura?: boolean } = {}) {
    const llamadas: Llamada[] = [];
    const tx = {
      $executeRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
        llamadas.push({ tipo: "exec", sql: s.join("?"), valores: v });
        return 0;
      }),
      $queryRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
        llamadas.push({ tipo: "read", sql: s.join("?"), valores: v });
        if (opts.fallaLectura === true) throw new Error("aborto-lectura");
        return [{ next: 7 }];
      }),
      compra: {
        updateMany: jest.fn(async () => {
          llamadas.push({ tipo: "update", sql: "update", valores: [] });
          return { count: 1 };
        }),
      },
    };
    return { tx: tx as unknown as PrismaTx, llamadas };
  }

  const totales = {
    subtotal: "100.00",
    subtotalGravado: "100.00",
    itbis: "18.00",
    subtotalExento: "0.00",
    retencionIsr: "0.00",
    retencionItbis: "0.00",
    total: "118.00",
  };

  it("lock → clear → MAX read → restore → UPDATE, in that exact order", async () => {
    const { tx, llamadas } = txConfirmar();
    const r = await confirmarCompraEnTx(tx, ctx, 3, totales);
    expect(r).toEqual({ confirmed: true, correlativo: "CMP-000007" });
    expect(llamadas.map((l) => l.tipo)).toEqual(["exec", "exec", "read", "exec", "update"]);
    expect(llamadas[0]!.sql).toContain('FROM "EMPRESA"');
    expect(llamadas[0]!.sql).toMatch(/FOR UPDATE\s*$/);
    expect(llamadas[1]!.sql).toContain("app.current_sucursal_id");
    expect(llamadas[1]!.valores).toEqual([]);
    expect(llamadas[2]!.sql).toContain('FROM "COMPRA"');
    expect(llamadas[3]!.sql).toContain("app.current_sucursal_id");
    expect(llamadas[3]!.valores).toEqual([String(ctx.sucursalId)]);
    expect(llamadas[4]!.tipo).toBe("update");
  });

  it("a FAILED MAX read still restores the branch GUC and rethrows", async () => {
    const { tx, llamadas } = txConfirmar({ fallaLectura: true });
    await expect(confirmarCompraEnTx(tx, ctx, 3, totales)).rejects.toThrow("aborto-lectura");
    // Nothing was written: the UPDATE never ran.
    expect(llamadas.map((l) => l.tipo)).toEqual(["exec", "exec", "read", "exec"]);
    expect(llamadas[3]!.valores).toEqual([String(ctx.sucursalId)]);
  });
});
