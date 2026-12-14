/**
 * Integration — audit run-3 remediation: the confirmed-sale cancellation
 * repositions the NET quantity against VIGENTE devoluciones (real DB, RLS on).
 *
 * Finding `venta:cancelar-venta-confirmada:reposicion-ignora-devoluciones-vigentes`
 * (observed by the probe `app/scripts/stock-shape.probe.ts`: a sale of 10 with a
 * prior return of 4 re-credited the FULL +10 on cancel — VENDIBLE stock ended 4
 * units over the seed, DANADO merma'd units came back as sellable). Product
 * decision (2026-10) "solo reposición neta": the cancel-time reposition credits
 * ONLY `venta.cantidad − Σ VIGENTE NC line cantidad` per product, across ALL
 * TipoReposicion kinds, never a negative reposition, and NCs are NEVER touched
 * by the cancel (they stay VIGENTE against the ANULADA factura — no annulment
 * feature exists).
 *
 *   A (VENDIBLE): seed 100, sale 10, return 4 VENDIBLE, cancel →
 *                 100 − 10 + 4 + 6 = 100 exactly (no phantom +4).
 *   B (DANADO):   seed 100, sale 10, return 4 DANADO (ZERO-net merma), cancel →
 *                 100 − 10 + 0 + 6 = 96 (the disposed units were already off the
 *                 shelf when they came back damaged, so the SALIDA_MERMA carries
 *                 cantidadMovida 0.000 and INVENTARIO.cantidad never moves; the
 *                 reposition is still the NET 6, NOT the full 10).
 *   B' (mixed):   ONE NC with sibling lines of the SAME product — 4 VENDIBLE +
 *                 2 DANADO — restocks only the 4 sellable units (preflight and
 *                 repository agree by construction); cancel repositions the
 *                 remaining 4.
 *   B'' (sold out): sale of the WHOLE stock (10/10 → 0), then a DANADO return
 *                 succeeds with stock already at 0: no shortage block, stock
 *                 stays 0.000, one movement with anterior == nueva == 0.000.
 *   C (full return edge): sale 10, return 10 VENDIBLE, cancel → NO
 *                 REPOSICION_CANCELACION movement at all; the cancel still
 *                 completes (venta CANCELADA, factura ANULADA, NC VIGENTE).
 *   D (no devolucion control): plain cancel → REPOSICION_CANCELACION +10, exactly
 *                 the pre-remediation behavior (regression guard).
 *
 * Real fixtures only (harness `truncateAll` guarantees ZERO rows survive before
 * every test): the sale is produced through the canonical `crearVenta` →
 * `confirmarVenta` path and the returns through the real `crearDevolucion`
 * (B04 burn, NC VIGENTE), all inside `withTenantTransaction` so RLS applies.
 *
 * Concurrency safety (asserted indirectly via case C + code contract): a
 * devolucion cannot interleave AFTER the cancel's state flip because
 * `crearDevolucion` requires the factura VIGENTE
 * (`crear-devolucion.ts` `FACTURA_NO_VIGENTE` gate) and the cancel transaction
 * already holds the FACTURA row lock (`leerFacturaVigenteDeVentaEnTx`, FOR
 * UPDATE), so the NC-devuelto aggregate read INSIDE the cancel tx can never
 * observe a half-committed return.
 */

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  ...jest.requireActual("@/modules/tenant/infrastructure/tenant-runtime"),
  getCurrentTenantContext: jest.fn(),
}));

import type { TipoMovimiento } from "@/generated/prisma/client";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { crearVenta, cancelarVenta } from "@/modules/venta/application/venta-service";
import { confirmarVenta } from "@/modules/venta/application/confirmar-venta";
import { cancelarVentaAction } from "@/modules/venta/http/actions.escritura";
import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { STOCK_MAXIMO_EXCEDIDO, messageFor } from "@/modules/venta/domain/errors";
import { crearDevolucion } from "@/modules/devolucion/application/crear-devolucion";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";
import { crearProductoVenta, fijarStock } from "./setup/venta-helpers";

const VIG_FIN = new Date("2099-12-31T23:59:59.000Z");
const FECHA_VENTA = new Date("2026-09-01T15:00:00.000Z");
/** Fixed injected return instant: 4 calendar days after the sale date. */
const NOW_DEVOLUCION = new Date("2026-09-05T12:00:00.000Z");
const CERO = { descuentoTipo: "PORCENTAJE", descuentoValor: "0.00" } as const;
/** Seed stock per case: big enough that the merma path never blocks. */
const STD = (i: number): string => `${i}.000`;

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

async function sembrarRango(empresaId: number): Promise<void> {
  const db = getHarnessDb();
  for (const [tipo, actual] of [["B02", 521], ["B04", 200]] as const) {
    await db.ncfSecuencia.create({
      data: {
        empresaId,
        tipoNcf: tipo,
        rangoInicio: BigInt(tipo === "B02" ? 500 : 201),
        rangoFin: BigInt(tipo === "B02" ? 1000 : 300),
        secuenciaActual: BigInt(actual),
        vigenciaInicio: new Date("2000-01-01T00:00:00.000Z"),
        vigenciaFin: VIG_FIN,
        activa: true,
      },
    });
  }
  await db.configuracionEmpresa.create({
    data: {
      empresaId,
      clave: "PLAZO_DEVOLUCION",
      valor: "15",
      vigenciaInicio: new Date("2000-01-01T00:00:00.000Z"),
      vigenciaFin: VIG_FIN,
      activa: true,
    },
  });
  await db.empresa.update({
    where: { id: empresaId },
    data: { facturaAutomatica: true },
  });
}

/** Priced product with `semilla` branch-A1 stock; id + seed value. */
async function productoConStock(
  codigo: string,
  semilla: number,
): Promise<{ id: number }> {
  const prod = await crearProductoVenta({
    empresaId: ctx.empresaId,
    categoriaId: catA,
    codigo,
    precioVenta: "100.00",
    tasa: 18,
  });
  await fijarStock(ctx.sucursalId, prod.id, STD(semilla));
  return prod;
}

/** Canonical sale lifecycle: BORRADOR → CONFIRMADA with a VIGENTE B02 factura. */
async function crearVentaConfirmada(
  productoId: number,
  cantidad: string,
): Promise<{ ventaId: number; facturaId: number }> {
  const ventaId = await withTenantTransaction(ctx, async (tx) => {
    const r = await crearVenta(tx, ctx, {
      clienteId: null, // contado → Consumidor Final → B02 factura
      fecha: FECHA_VENTA,
      lineas: [{ productoId, cantidad, precioUnitario: "100.00", descuento: CERO }],
    });
    if (!r.ok) throw new Error(`crearVenta falló: ${r.code}`);
    const c = await confirmarVenta(tx, ctx, { id: r.data.id }, true);
    if (!c.ok) throw new Error(`confirmarVenta falló: ${c.code}`);
    return r.data.id;
  });
  const factura = (await getHarnessDb().factura.findFirst({ where: { ventaId } }))!;
  if ((factura?.estado ?? null) !== "VIGENTE") {
    throw new Error("la venta confirmada no tiene una FACTURA VIGENTE");
  }
  return { ventaId, facturaId: factura.id };
}

/** One `crearDevolucion` call through the real tenant wrapper (N sibling lines). */
function devolverLineas(
  ventaId: number,
  lineas: readonly {
    readonly productoId: number;
    readonly cantidad: string;
    readonly tipoReposicion: "VENDIBLE" | "DANADO";
  }[],
): Promise<{ ok: true } | { ok: false; code: string }> {
  return withTenantTransaction(ctx, async (tx) => {
    const r = await crearDevolucion(tx, ctx, {
      ventaId,
      motivo: "devolucion integration",
      lineas: lineas.map((linea) => ({ ...linea })),
      now: NOW_DEVOLUCION,
    });
    return r.ok ? { ok: true } : { ok: false, code: r.code };
  });
}

/** One-line `crearDevolucion` call (the common shape). */
function devolver(
  ventaId: number,
  productoId: number,
  cantidad: string,
  tipoReposicion: "VENDIBLE" | "DANADO",
): Promise<{ ok: true } | { ok: false; code: string }> {
  return devolverLineas(ventaId, [{ productoId, cantidad, tipoReposicion }]);
}

/** Before/after of the LAST movement of `tipo` on this branch row. */
async function ultimoMovimiento(
  inventarioId: number,
  tipoMovimiento: TipoMovimiento,
): Promise<{ cantidadMovida: string; cantidadAnterior: string; cantidadNueva: string }> {
  const row = await getHarnessDb().movimientoInventario.findFirst({
    where: { inventarioId, tipoMovimiento },
    orderBy: { id: "desc" },
    select: { cantidadMovida: true, cantidadAnterior: true, cantidadNueva: true },
  });
  if (row === null) throw new Error(`movimiento ${tipoMovimiento} missing`);
  return {
    cantidadMovida: row.cantidadMovida.toFixed(3),
    cantidadAnterior: row.cantidadAnterior.toFixed(3),
    cantidadNueva: row.cantidadNueva.toFixed(3),
  };
}

async function openerId(productoId: number): Promise<number> {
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

/** Movements signed-delta projection in creation order (delta, tipo). */
async function movimientos(inventarioId: number): Promise<{
  readonly tipoMovimiento: string;
  readonly cantidadMovida: string;
}[]> {
  const rows = await getHarnessDb().movimientoInventario.findMany({
    where: { inventarioId },
    orderBy: { id: "asc" },
    select: { tipoMovimiento: true, cantidadMovida: true },
  });
  return rows.map((r) => ({
    tipoMovimiento: r.tipoMovimiento,
    cantidadMovida: r.cantidadMovida.toFixed(3),
  }));
}

describe("cancelarVenta vs VIGENTE devoluciones — reposición neta (real DB, RLS on)", () => {
  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = ctxA1(fixture);
    (createClient as jest.Mock).mockResolvedValue({});
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctx);
    const db = getHarnessDb();
    catA = (await db.categoria.findFirst({ where: { empresaId: ctx.empresaId } }))!.id;
    await sembrarRango(ctx.empresaId);
  });

  it("case A (VENDIBLE): sale 10, return 4, cancel → net +6, seed restored exactly, no phantom (+4) credit", async () => {
    const prod = await productoConStock("cancel-net-a", 100);
    const { ventaId, facturaId } = await crearVentaConfirmada(prod.id, "10");
    expect(await leerStock(prod.id)).toBe("90.000");

    const dev = await devolver(ventaId, prod.id, "4", "VENDIBLE");
    expect(dev.ok).toBe(true);
    expect(await leerStock(prod.id)).toBe("94.000");

    const cancel = await withTenantTransaction(ctx, (tx) =>
      cancelarVenta(tx, ctx, { id: ventaId, motivo: "Devolucion integration" }));
    expect(cancel.ok).toBe(true);

    // 100 − 10 + 4 + 6 = 100 → the seed, NOT 104 (phantom credit gone).
    expect(await leerStock(prod.id)).toBe("100.000");
    // Movement ledger: SALIDA_VENTA −10 | ENTRADA_DEVOLUCION +4 | REPOSICION_CANCELACION +6.
    const movs = await movimientos(await openerId(prod.id));
    expect(movs.map((m) => `${m.tipoMovimiento} ${m.cantidadMovida}`)).toEqual([
      "SALIDA_VENTA -10.000",
      "ENTRADA_DEVOLUCION 4.000",
      "REPOSICION_CANCELACION 6.000",
    ]);

    // Fiscal outcome: factura ANULADA (never deleted), NCs stay VIGENTE.
    const ventaPost = await getHarnessDb().venta.findUnique({ where: { id: ventaId } });
    expect(ventaPost?.estado).toBe("CANCELADA");
    const facs = await getHarnessDb().factura.findMany({ where: { ventaId } });
    expect(facs).toHaveLength(1);
    expect(facs[0].estado).toBe("ANULADA");
    const ncs = await getHarnessDb().notaCredito.findMany({
      where: { facturaOriginalId: facturaId },
    });
    expect(ncs).toHaveLength(1); // one NC per devolucion flow
    for (const nc of ncs) expect(nc.estado).toBe("VIGENTE");
  });

  it("case B (DANADO): sale 10, zero-net merma 4, cancel → stock 90 then 96; the merma row is 0.000 with anterior == nueva", async () => {
    const prod = await productoConStock("cancel-net-b", 100);
    const { ventaId } = await crearVentaConfirmada(prod.id, "10");
    expect(await leerStock(prod.id)).toBe("90.000");

    const dev = await devolver(ventaId, prod.id, "4", "DANADO");
    expect(dev.ok).toBe(true);
    // 100 − 10 (sale) + 0 (DANADO is already off the shelf) = 90.
    expect(await leerStock(prod.id)).toBe("90.000");
    const inv = await openerId(prod.id);
    expect(await ultimoMovimiento(inv, "SALIDA_MERMA")).toEqual({
      cantidadMovida: "0.000",
      cantidadAnterior: "90.000",
      cantidadNueva: "90.000",
    });

    const cancel = await withTenantTransaction(ctx, (tx) => cancelarVenta(tx, ctx, { id: ventaId }));
    expect(cancel.ok).toBe(true);

    // 90 + 6 (the NET not-returned half) = 96: the disposition never debited the
    // shelf, and the DANADO units are still NOT re-credited as sellable stock.
    expect(await leerStock(prod.id)).toBe("96.000");
    const movs = await movimientos(inv);
    expect(movs.map((m) => `${m.tipoMovimiento} ${m.cantidadMovida}`)).toEqual([
      "SALIDA_VENTA -10.000",
      "SALIDA_MERMA 0.000",
      "REPOSICION_CANCELACION 6.000",
    ]);

    // The DANADO NC also stays VIGENTE against the ANULADA factura.
    const facs = await getHarnessDb().factura.findMany({ where: { ventaId } });
    expect(facs[0].estado).toBe("ANULADA");
    const ncs = await getHarnessDb().notaCredito.findMany({
      where: { facturaOriginalId: facs[0].id },
    });
    for (const nc of ncs) expect(nc.estado).toBe("VIGENTE");
  });

  it("case B' (mixed siblings in ONE NC): 4 VENDIBLE + 2 DANADO of the same product restock only the 4 sellable units", async () => {
    const prod = await productoConStock("cancel-net-b2", 100);
    const { ventaId, facturaId } = await crearVentaConfirmada(prod.id, "10");
    expect(await leerStock(prod.id)).toBe("90.000");

    // SAME product twice in one NC, opposite reposicion classes: the preflight
    // and the repository must agree by construction (sign of the shared delta).
    const dev = await devolverLineas(ventaId, [
      { productoId: prod.id, cantidad: "4", tipoReposicion: "VENDIBLE" },
      { productoId: prod.id, cantidad: "2", tipoReposicion: "DANADO" },
    ]);
    expect(dev).toEqual({ ok: true });
    // 90 + 4 (VENDIBLE restock) + 0 (DANADO zero-net) = 94.
    expect(await leerStock(prod.id)).toBe("94.000");

    const inv = await openerId(prod.id);
    expect((await movimientos(inv)).map((m) => `${m.tipoMovimiento} ${m.cantidadMovida}`)).toEqual([
      "SALIDA_VENTA -10.000",
      "ENTRADA_DEVOLUCION 4.000",
      "SALIDA_MERMA 0.000",
    ]);

    const cancel = await withTenantTransaction(ctx, (tx) => cancelarVenta(tx, ctx, { id: ventaId }));
    expect(cancel.ok).toBe(true);

    // Net reposition = 10 − (4 + 2) = 4 → 94 + 4 = 98.
    expect(await leerStock(prod.id)).toBe("98.000");
    expect((await movimientos(inv)).map((m) => `${m.tipoMovimiento} ${m.cantidadMovida}`)).toEqual([
      "SALIDA_VENTA -10.000",
      "ENTRADA_DEVOLUCION 4.000",
      "SALIDA_MERMA 0.000",
      "REPOSICION_CANCELACION 4.000",
    ]);

    const ncs = await getHarnessDb().notaCredito.findMany({
      where: { facturaOriginalId: facturaId },
    });
    expect(ncs).toHaveLength(1); // ONE NC carrying both sibling lines
    for (const nc of ncs) expect(nc.estado).toBe("VIGENTE");
  });

  it("case B'' (sold out DANADO): sale 10/10, then a DANADO return succeeds at stock 0 and leaves it at 0.000", async () => {
    const prod = await productoConStock("cancel-net-b3", 10);
    const { ventaId, facturaId } = await crearVentaConfirmada(prod.id, "10");
    expect(await leerStock(prod.id)).toBe("0.000");

    // The pre-fix code rejected this with STOCK_INSUFICIENTE_BLOQUEO (a phantom
    // second debit against a shelf that is already empty).
    const dev = await devolver(ventaId, prod.id, "4", "DANADO");
    expect(dev).toEqual({ ok: true });
    expect(await leerStock(prod.id)).toBe("0.000");
    expect(await ultimoMovimiento(await openerId(prod.id), "SALIDA_MERMA")).toEqual({
      cantidadMovida: "0.000",
      cantidadAnterior: "0.000",
      cantidadNueva: "0.000",
    });

    const ncs = await getHarnessDb().notaCredito.findMany({
      where: { facturaOriginalId: facturaId },
    });
    expect(ncs).toHaveLength(1);
    expect(ncs[0].estado).toBe("VIGENTE");
  });

  it("case C (full return edge): sale 10, return 10, cancel → ZERO reposition movement, cancel still completes", async () => {
    const prod = await productoConStock("cancel-net-c", 100);
    const { ventaId, facturaId } = await crearVentaConfirmada(prod.id, "10");
    const dev = await devolver(ventaId, prod.id, "10", "VENDIBLE");
    expect(dev.ok).toBe(true);
    expect(await leerStock(prod.id)).toBe("100.000"); // fully restocked by the NC

    const cancel = await withTenantTransaction(ctx, (tx) => cancelarVenta(tx, ctx, { id: ventaId }));
    expect(cancel.ok).toBe(true);

    // Net is 0 → the ledger gets NO REPOSICION_CANCELACION row at all.
    expect(await leerStock(prod.id)).toBe("100.000");
    expect(
      await getHarnessDb().movimientoInventario.count({
        where: { ventaId, tipoMovimiento: "REPOSICION_CANCELACION" },
      }),
    ).toBe(0);
    // The remaining ledger still shows exactly the sale exit and the NC restock.
    const movs = await movimientos(await openerId(prod.id));
    expect(movs.map((m) => `${m.tipoMovimiento} ${m.cantidadMovida}`)).toEqual([
      "SALIDA_VENTA -10.000",
      "ENTRADA_DEVOLUCION 10.000",
    ]);

    // Rollback-free completion: venta CANCELADA, factura ANULADA, NC VIGENTE.
    expect((await getHarnessDb().venta.findUnique({ where: { id: ventaId } }))?.estado).toBe("CANCELADA");
    expect((await getHarnessDb().factura.findFirst({ where: { ventaId } }))?.estado).toBe("ANULADA");
    const ncs = await getHarnessDb().notaCredito.findMany({
      where: { facturaOriginalId: facturaId },
    });
    for (const nc of ncs) expect(nc.estado).toBe("VIGENTE");
  });

  it("case D (no devolucion control): plain cancel repositions the FULL +10 (pre-remediation behavior preserved)", async () => {
    const prod = await productoConStock("cancel-net-d", 100);
    const { ventaId } = await crearVentaConfirmada(prod.id, "10");
    expect(await leerStock(prod.id)).toBe("90.000");

    const cancel = await withTenantTransaction(ctx, (tx) => cancelarVenta(tx, ctx, { id: ventaId }));
    expect(cancel.ok).toBe(true);

    // No NC exists → net == raw line → the exact legacy +10 reposition.
    expect(await leerStock(prod.id)).toBe("100.000");
    const movs = await movimientos(await openerId(prod.id));
    expect(movs.map((m) => `${m.tipoMovimiento} ${m.cantidadMovida}`)).toEqual([
      "SALIDA_VENTA -10.000",
      "REPOSICION_CANCELACION 10.000",
    ]);
  });

  it("case E (sequential devoluciones): two distinct returns 3+2 against one sale, cancel → reposition the remaining 5 with the NC aggregate proved", async () => {
    const prod = await productoConStock("cancel-net-e", 100);
    const { ventaId, facturaId } = await crearVentaConfirmada(prod.id, "10");
    expect(await leerStock(prod.id)).toBe("90.000");

    // TWO distinct crearDevolucion calls (two separate B04 NCs). The remediation
    // read (`leerPriorNCsPorFacturaEnTx`) aggregates BOTH into one cumulative
    // total per product — this is the trusted-but-not-proved seam R3-005 pins.
    const dev1 = await devolver(ventaId, prod.id, "3", "VENDIBLE");
    expect(dev1.ok).toBe(true);
    expect(await leerStock(prod.id)).toBe("93.000");
    const dev2 = await devolver(ventaId, prod.id, "2", "VENDIBLE");
    expect(dev2.ok).toBe(true);
    expect(await leerStock(prod.id)).toBe("95.000"); // 93 + 2 restocked

    const cancel = await withTenantTransaction(ctx, (tx) => cancelarVenta(tx, ctx, { id: ventaId }));
    expect(cancel.ok).toBe(true);

    // 100 − 10 + 3 + 2 + 5 = 100 → the seed exactly (the cancel net is 10−5=5,
    // NOT 10−3=7 nor the full 10).
    expect(await leerStock(prod.id)).toBe("100.000");
    const movs = await movimientos(await openerId(prod.id));
    expect(movs.map((m) => `${m.tipoMovimiento} ${m.cantidadMovida}`)).toEqual([
      "SALIDA_VENTA -10.000",
      "ENTRADA_DEVOLUCION 3.000",
      "ENTRADA_DEVOLUCION 2.000",
      "REPOSICION_CANCELACION 5.000",
    ]);

    // Both NCs stay VIGENTE against the ANULADA factura (never touched).
    const ncs = await getHarnessDb().notaCredito.findMany({
      where: { facturaOriginalId: facturaId },
      orderBy: { id: "asc" },
    });
    expect(ncs).toHaveLength(2);
    for (const nc of ncs) expect(nc.estado).toBe("VIGENTE");
    expect((await getHarnessDb().venta.findUnique({ where: { id: ventaId } }))?.estado).toBe("CANCELADA");
  });

  // --- L6 shared stock ceiling (additive path 2 of 3): the confirmed-cancel
  // reposition must land within Decimal(12,3), or the whole cancellation is
  // rejected with the CALLER's stable code and nothing at all is written.

  it("case F (stock ceiling): the reposition lands EXACTLY on the max — cancel completes with stock, movements, annul and audits", async () => {
    const prod = await productoConStock("cancel-max-exact", 100);
    const { ventaId } = await crearVentaConfirmada(prod.id, "10"); // 90
    // 999,999,989.999 + 10.000 = 999,999,999.999 (the column maximum).
    await fijarStock(ctx.sucursalId, prod.id, "999999989.999");

    const cancel = await withTenantTransaction(ctx, (tx) =>
      cancelarVenta(tx, ctx, { id: ventaId }),
    );
    expect(cancel.ok).toBe(true);

    expect(await leerStock(prod.id)).toBe("999999999.999");
    const movs = await movimientos(await openerId(prod.id));
    expect(movs.map((m) => `${m.tipoMovimiento} ${m.cantidadMovida}`)).toEqual([
      "SALIDA_VENTA -10.000",
      "REPOSICION_CANCELACION 10.000",
    ]);
    expect((await getHarnessDb().venta.findUnique({ where: { id: ventaId } }))?.estado).toBe("CANCELADA");
    const factura = (await getHarnessDb().factura.findFirst({ where: { ventaId } }))!;
    expect(factura.estado).toBe("ANULADA");
    expect(await getHarnessDb().movimientoAuditoria.count({
      where: { entidad: "Venta", idEntidad: String(ventaId), accion: "CANCELAR" },
    })).toBe(1);
    expect(await getHarnessDb().movimientoAuditoria.count({
      where: { entidad: "Factura", idEntidad: String(factura.id), accion: "ANULAR" },
    })).toBe(1);
  });

  it("case G (stock ceiling +0.001): rejects with venta's STOCK_MAXIMO_EXCEDIDO (never inventario's copy) and rolls back the ENTIRE cancellation", async () => {
    const prod = await productoConStock("cancel-max-over", 100);
    const { ventaId, facturaId } = await crearVentaConfirmada(prod.id, "10"); // 90
    // 999,999,990.000 + 10.000 = 1,000,000,000.000 = max + 0.001.
    await fijarStock(ctx.sucursalId, prod.id, "999999990.000");
    const db = getHarnessDb();
    const audVentaAntes = await db.movimientoAuditoria.count({
      where: { entidad: "Venta", idEntidad: String(ventaId) },
    });
    const audFacturaAntes = await db.movimientoAuditoria.count({
      where: { entidad: "Factura", idEntidad: String(facturaId) },
    });
    const movsAntes = await db.movimientoInventario.count();

    const result = await cancelarVentaAction({ id: ventaId, motivo: "stock ceiling rollback" });
    expect(result).toEqual({
      ok: false,
      error: {
        code: STOCK_MAXIMO_EXCEDIDO,
        message: messageFor(STOCK_MAXIMO_EXCEDIDO),
      },
    });

    // The flip, the annul, the reposition and both audits rolled back together:
    // sale still CONFIRMADA, invoice still VIGENTE, stock/ledger/audit untouched.
    expect((await db.venta.findUnique({ where: { id: ventaId } }))?.estado).toBe("CONFIRMADA");
    expect((await db.factura.findFirst({ where: { id: facturaId } }))?.estado).toBe("VIGENTE");
    expect(await leerStock(prod.id)).toBe("999999990.000");
    expect(await db.movimientoInventario.count()).toBe(movsAntes);
    expect(
      await db.movimientoAuditoria.count({
        where: { entidad: "Venta", idEntidad: String(ventaId) },
      }),
    ).toBe(audVentaAntes);
    expect(
      await db.movimientoAuditoria.count({
        where: { entidad: "Factura", idEntidad: String(facturaId) },
      }),
    ).toBe(audFacturaAntes);
    // No REPOSICION_CANCELACION row ever landed for this venta.
    expect(
      await db.movimientoInventario.count({
        where: { ventaId, tipoMovimiento: "REPOSICION_CANCELACION" },
      }),
    ).toBe(0);
  });
});
