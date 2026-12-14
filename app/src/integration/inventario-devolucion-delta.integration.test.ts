/**
 * Integration — the `registrarDevolucionEnTx` stock seam (real DB, RLS on).
 *
 * odd/tasks/stock-refund-fixes.md, T1 → S1. The seam is exercised DIRECTLY
 * (not through `crearDevolucion`) so the per-line delta arithmetic is the only
 * thing under test: a VIGENTE NOTA_CREDITO row is created by the harness to
 * satisfy the movement FK, and no other stock effect is applied.
 *
 * Pinned rules:
 *   - DANADO yields a ZERO-NET `SALIDA_MERMA`: `cantidadMovida 0.000`,
 *     `cantidadAnterior == cantidadNueva`, and `INVENTARIO.cantidad` is left
 *     byte-identical — never negative, never blocked by available stock, never
 *     subject to the column ceiling.
 *   - One movement + one ACTUALIZAR audit row per returned line, INCLUDING the
 *     zero-delta DANADO line (the append-only audit is the only evidence that a
 *     damaged unit was received and disposed).
 *   - VENDIBLE is unchanged: a positive `ENTRADA_DEVOLUCION` delta that still
 *     honours the `Decimal(12,3)` ceiling.
 */

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  ...jest.requireActual("@/modules/tenant/infrastructure/tenant-runtime"),
  getCurrentTenantContext: jest.fn(),
}));

import { Prisma } from "@/generated/prisma/client";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { crearVenta } from "@/modules/venta/application/venta-service";
import { confirmarVenta } from "@/modules/venta/application/confirmar-venta";
import {
  registrarDevolucionEnTx,
  type DevolucionLineaEnTx,
  type SalidaMovimientoAplicado,
} from "@/modules/inventario/infrastructure/inventario-repository";
import {
  STOCK_MAXIMO_EXCEDIDO,
  InventarioDomainError,
} from "@/modules/inventario/domain/errors";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";
import { crearProductoVenta, fijarStock } from "./setup/venta-helpers";

const VIG_FIN = new Date("2099-12-31T23:59:59.000Z");
const FECHA_VENTA = new Date("2026-09-01T15:00:00.000Z");
const MOTIVO = "devolucion delta seam";
const CERO = { descuentoTipo: "PORCENTAJE", descuentoValor: "0.00" } as const;

let fixture: TenantFixture | null = null;
let ctx: TenantCtx;
let catA: number;

function ctxA1(f: TenantFixture): TenantCtx {
  return {
    empresaId: f.empresaA.id,
    sucursalId: f.sucursalA1.id,
    usuarioId: f.usuarios.adminA.id,
    esAdmin: true,
  };
}

async function sembrarRangos(empresaId: number): Promise<void> {
  const db = getHarnessDb();
  for (const [tipo, inicio, fin, actual] of [
    ["B02", 500, 1000, 521],
    ["B04", 201, 300, 200],
  ] as const) {
    await db.ncfSecuencia.create({
      data: {
        empresaId,
        tipoNcf: tipo,
        rangoInicio: BigInt(inicio),
        rangoFin: BigInt(fin),
        secuenciaActual: BigInt(actual),
        vigenciaInicio: new Date("2000-01-01T00:00:00.000Z"),
        vigenciaFin: VIG_FIN,
        activa: true,
      },
    });
  }
  await db.empresa.update({
    where: { id: empresaId },
    data: { facturaAutomatica: true },
  });
}

/** Priced product with `semilla` branch-A1 stock. */
async function productoConStock(
  codigo: string,
  semilla: string,
): Promise<{ id: number }> {
  const prod = await crearProductoVenta({
    empresaId: ctx.empresaId,
    categoriaId: catA,
    codigo,
    precioVenta: "100.00",
    tasa: 18,
  });
  await fijarStock(ctx.sucursalId, prod.id, semilla);
  return prod;
}

/** Canonical sale lifecycle: BORRADOR → CONFIRMADA (needed only for the NC FK). */
async function crearVentaConfirmada(productoId: number): Promise<{ facturaId: number }> {
  const ventaId = await withTenantTransaction(ctx, async (tx) => {
    const r = await crearVenta(tx, ctx, {
      clienteId: null,
      fecha: FECHA_VENTA,
      lineas: [{ productoId, cantidad: "1", precioUnitario: "100.00", descuento: CERO }],
    });
    if (!r.ok) throw new Error(`crearVenta falló: ${r.code}`);
    const c = await confirmarVenta(tx, ctx, { id: r.data.id }, true);
    if (!c.ok) throw new Error(`confirmarVenta falló: ${c.code}`);
    return r.data.id;
  });
  const factura = (await getHarnessDb().factura.findFirst({ where: { ventaId } }))!;
  return { facturaId: factura.id };
}

/** VIGENTE credit note for the movement FK (unique NCF per empresa). */
async function crearNcDirecta(facturaId: number, ncf: string): Promise<number> {
  const db = getHarnessDb();
  const factura = await db.factura.findUniqueOrThrow({
    where: { id: facturaId },
    select: { clienteId: true },
  });
  const nc = await db.notaCredito.create({
    data: {
      facturaOriginalId: facturaId,
      empresaId: ctx.empresaId,
      sucursalId: ctx.sucursalId,
      clienteId: factura.clienteId,
      usuarioId: ctx.usuarioId,
      ncf,
      estado: "VIGENTE",
      motivo: MOTIVO,
      monto: new Prisma.Decimal("100.00"),
      itbis: new Prisma.Decimal("18.00"),
      fechaEmision: new Date("2026-09-05T12:00:00.000Z"),
    },
    select: { id: true },
  });
  return nc.id;
}

/** Direct seam call inside the real tenant wrapper. */
function registrar(
  notaCreditoId: number,
  lineas: readonly DevolucionLineaEnTx[],
): Promise<SalidaMovimientoAplicado[]> {
  return withTenantTransaction(ctx, (tx) =>
    registrarDevolucionEnTx(tx, ctx, { notaCreditoId, motivo: MOTIVO, lineas }),
  );
}

async function inventarioId(productoId: number): Promise<number> {
  const inv = await getHarnessDb().inventario.findFirst({
    where: { sucursalId: ctx.sucursalId, productoId },
    select: { id: true },
  });
  if (inv === null) throw new Error("INVENTARIO row missing");
  return inv.id;
}

async function leerStock(productoId: number): Promise<string> {
  const inv = await getHarnessDb().inventario.findFirst({
    where: { sucursalId: ctx.sucursalId, productoId },
    select: { cantidad: true },
  });
  if (inv === null) throw new Error("INVENTARIO row missing");
  return inv.cantidad.toFixed(3);
}

/** ACTUALIZAR audit rows written for one inventory row (stock mutations). */
function auditarCountados(invId: number): Promise<number> {
  return getHarnessDb().movimientoAuditoria.count({
    where: { entidad: "Inventario", idEntidad: String(invId), accion: "ACTUALIZAR" },
  });
}

/** Movements linked to the credit note, in creation order, fully projected. */
async function movimientosDeNota(notaCreditoId: number): Promise<
  {
    tipoMovimiento: string;
    cantidadMovida: string;
    cantidadAnterior: string;
    cantidadNueva: string;
  }[]
> {
  const rows = await getHarnessDb().movimientoInventario.findMany({
    where: { notaCreditoId },
    orderBy: { id: "asc" },
    select: {
      tipoMovimiento: true,
      cantidadMovida: true,
      cantidadAnterior: true,
      cantidadNueva: true,
    },
  });
  return rows.map((r) => ({
    tipoMovimiento: r.tipoMovimiento,
    cantidadMovida: r.cantidadMovida.toFixed(3),
    cantidadAnterior: r.cantidadAnterior.toFixed(3),
    cantidadNueva: r.cantidadNueva.toFixed(3),
  }));
}

describe("registrarDevolucionEnTx — zero-net DANADO delta (real DB, RLS on)", () => {
  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = ctxA1(fixture);
    const db = getHarnessDb();
    catA = (await db.categoria.findFirst({ where: { empresaId: ctx.empresaId } }))!.id;
    await sembrarRangos(ctx.empresaId);
  });

  it("DANADO at stock 0.000 never goes negative and leaves INVENTARIO.cantidad byte-identical", async () => {
    // Stock of exactly the sold unit: the confirm empties the shelf, which is the
    // ONLY state where a phantom second debit could push the balance negative.
    const prod = await productoConStock("delta-danado-zero", "1.000");
    const { facturaId } = await crearVentaConfirmada(prod.id);
    const ncId = await crearNcDirecta(facturaId, "B04-DELTA-DAN-0");
    const inv = await inventarioId(prod.id);
    const auditAntes = await auditarCountados(inv);
    expect(await leerStock(prod.id)).toBe("0.000");

    const resultado = await registrar(ncId, [
      { productoId: prod.id, cantidad: "4", tipoReposicion: "DANADO" },
    ]);

    expect(await leerStock(prod.id)).toBe("0.000");
    expect(resultado).toEqual([
      { inventoryId: inv, previousQuantity: "0.000", newQuantity: "0.000", productoId: prod.id },
    ]);
    // One movement for the line, with a ZERO delta and identical before/after.
    expect(await movimientosDeNota(ncId)).toEqual([
      {
        tipoMovimiento: "SALIDA_MERMA",
        cantidadMovida: "0.000",
        cantidadAnterior: "0.000",
        cantidadNueva: "0.000",
      },
    ]);
    // The append-only audit is the ONLY evidence the damaged unit was received.
    expect(await auditarCountados(inv)).toBe(auditAntes + 1);
  });

  it("DANADO at the Decimal(12,3) ceiling writes the zero movement (no ceiling check, no change)", async () => {
    const prod = await productoConStock("delta-danado-max", "999999999.999");
    const { facturaId } = await crearVentaConfirmada(prod.id);
    // The confirm above debited 1 unit; restore the exact column maximum.
    await fijarStock(ctx.sucursalId, prod.id, "999999999.999");
    const ncId = await crearNcDirecta(facturaId, "B04-DELTA-DAN-MAX");
    const inv = await inventarioId(prod.id);
    const auditAntes = await auditarCountados(inv);

    const resultado = await registrar(ncId, [
      { productoId: prod.id, cantidad: "5", tipoReposicion: "DANADO" },
    ]);

    expect(await leerStock(prod.id)).toBe("999999999.999");
    expect(resultado[0]).toMatchObject({ previousQuantity: "999999999.999", newQuantity: "999999999.999" });
    expect(await movimientosDeNota(ncId)).toEqual([
      {
        tipoMovimiento: "SALIDA_MERMA",
        cantidadMovida: "0.000",
        cantidadAnterior: "999999999.999",
        cantidadNueva: "999999999.999",
      },
    ]);
    expect(await auditarCountados(inv)).toBe(auditAntes + 1);
  });

  it("mixed sibling lines of ONE product: VENDIBLE restocks, DANADO stays zero-net, one movement + one audit each", async () => {
    const prod = await productoConStock("delta-mixed", "100.000");
    const { facturaId } = await crearVentaConfirmada(prod.id); // → 99.000
    const ncId = await crearNcDirecta(facturaId, "B04-DELTA-MIXED");
    const inv = await inventarioId(prod.id);
    const auditAntes = await auditarCountados(inv);
    expect(await leerStock(prod.id)).toBe("99.000");

    const resultado = await registrar(ncId, [
      { productoId: prod.id, cantidad: "4", tipoReposicion: "VENDIBLE" },
      { productoId: prod.id, cantidad: "2", tipoReposicion: "DANADO" },
    ]);

    expect(await leerStock(prod.id)).toBe("103.000");
    expect(resultado.map((r) => `${r.previousQuantity}→${r.newQuantity}`)).toEqual([
      "99.000→103.000",
      "103.000→103.000",
    ]);
    expect(await movimientosDeNota(ncId)).toEqual([
      {
        tipoMovimiento: "ENTRADA_DEVOLUCION",
        cantidadMovida: "4.000",
        cantidadAnterior: "99.000",
        cantidadNueva: "103.000",
      },
      {
        tipoMovimiento: "SALIDA_MERMA",
        cantidadMovida: "0.000",
        cantidadAnterior: "103.000",
        cantidadNueva: "103.000",
      },
    ]);
    // Exactly one ACTUALIZAR audit row per line (the zero-delta one included).
    expect(await auditarCountados(inv)).toBe(auditAntes + 2);
  });

  it("VENDIBLE is unchanged: one positive ENTRADA_DEVOLUCION movement and one audit row", async () => {
    const prod = await productoConStock("delta-vendible", "100.000");
    const { facturaId } = await crearVentaConfirmada(prod.id); // → 99.000
    const ncId = await crearNcDirecta(facturaId, "B04-DELTA-VEND");
    const inv = await inventarioId(prod.id);
    const auditAntes = await auditarCountados(inv);

    await registrar(ncId, [{ productoId: prod.id, cantidad: "4", tipoReposicion: "VENDIBLE" }]);

    expect(await leerStock(prod.id)).toBe("103.000");
    expect(await movimientosDeNota(ncId)).toEqual([
      {
        tipoMovimiento: "ENTRADA_DEVOLUCION",
        cantidadMovida: "4.000",
        cantidadAnterior: "99.000",
        cantidadNueva: "103.000",
      },
    ]);
    expect(await auditarCountados(inv)).toBe(auditAntes + 1);
  });

  it("VENDIBLE above the ceiling still throws STOCK_MAXIMO_EXCEDIDO and writes nothing", async () => {
    const prod = await productoConStock("delta-vendible-max", "100.000");
    const { facturaId } = await crearVentaConfirmada(prod.id); // → 99.000
    await fijarStock(ctx.sucursalId, prod.id, "999999999.999");
    const ncId = await crearNcDirecta(facturaId, "B04-DELTA-VEND-MAX");
    const inv = await inventarioId(prod.id);
    const auditAntes = await auditarCountados(inv);

    await expect(
      registrar(ncId, [{ productoId: prod.id, cantidad: "1", tipoReposicion: "VENDIBLE" }]),
    ).rejects.toMatchObject({ code: STOCK_MAXIMO_EXCEDIDO });
    await expect(
      registrar(ncId, [{ productoId: prod.id, cantidad: "1", tipoReposicion: "VENDIBLE" }]),
    ).rejects.toBeInstanceOf(InventarioDomainError);

    expect(await leerStock(prod.id)).toBe("999999999.999");
    expect(await movimientosDeNota(ncId)).toEqual([]);
    expect(await auditarCountados(inv)).toBe(auditAntes);
  });
});
