/**
 * Integration — hardening slice C2 (audit S9, design D9): the confirmed-sale
 * CANCEL takes the invoice `FOR UPDATE` anchor BEFORE the guarded VENTA flip,
 * aligning it with the documented global lock order
 * `FACTURA → EMPRESA → INVENTARIO` (code anchor `crear-devolucion.ts:284-294`,
 * the same statement shape as `saldo-cxc.repository.ts` `bloquearYCalcularSaldoFacturaEnTx`).
 * Before this slice the cancel flipped VENTA (`CONFIRMADA → CANCELADA`
 * `updateMany`) FIRST and only then waited on the FACTURA row — the only
 * VENTA-before-FACTURA inversion on a money path: while parked on a
 * concurrent return/cobro's invoice lock it already held the sale row
 * write-locked.
 *
 * Determinism protocol — the `devolucion-concurrency.integration.test.ts`
 * two-transaction harness reused: a dedicated superuser blocker client
 * (`DIRECT_URL`, `max: 1`) holds the FACTURA row `FOR UPDATE` WITHOUT changing
 * data; the racer(s) park on it; a `pg_stat_activity`/`pg_locks` poll proves
 * the parked state deterministically; only then the blocker rolls back.
 *
 * Proofs:
 *  1. While the cancel is parked behind the FACTURA lock, `pg_locks` shows the
 *     granted `RowShareLock` on FACTURA and NO `RowExclusiveLock` on VENTA —
 *     the flip has NOT run (this is the ordering proof; it was RED against the
 *     flip-first code). After release the cancel completes without deadlock,
 *     with the correct final state (venta CANCELADA, factura ANULADA, net
 *     reposition, both audits, stock restored).
 *  2. A CONFIRMADA sale whose FACTURA is not VIGENTE short-circuits BEFORE any
 *     write with the resolved typed `CONCURRENCIA_CONFLICTO` (the same stable
 *     code the flip-lost guard returns — nothing to roll back because nothing
 *     ran): the sale stays CONFIRMADA and stock, movements and audits are
 *     untouched (zero partial writes).
 *  3. A cancel and a real `crearDevolucion` on the SAME factura, both parked
 *     behind the blocker's FACTURA lock, serialize on it after release: no
 *     deadlock in either release order, and the final state is consistent in
 *     both branches (devolucion-first: NC VIGENTE + net +6 reposition;
 *     cancel-first: NC rejected `FACTURA_NO_VIGENTE` with zero writes and the
 *     full +10 reposition).
 */

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, EstadoDocumento } from "@/generated/prisma/client";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { crearVenta, cancelarVenta } from "@/modules/venta/application/venta-service";
import { confirmarVenta } from "@/modules/venta/application/confirmar-venta";
import { crearDevolucion } from "@/modules/devolucion/application/crear-devolucion";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";
import { crearProductoVenta, fijarStock } from "./setup/venta-helpers";

const VIG_FIN = new Date("2099-12-31T23:59:59.000Z");
const NOW_DEVOLUCION = new Date("2026-09-05T12:00:00.000Z");
const FECHA_VENTA = new Date("2026-09-01T15:00:00.000Z");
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

/** Dedicated single-connection blocker client (the devolucion-concurrency pattern). */
function crearClienteBloqueador(): PrismaClient {
  const directUrl = process.env.DIRECT_URL;
  if (directUrl === undefined || directUrl === "") {
    throw new Error("DIRECT_URL is not set; the blocker needs a superuser connection.");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: directUrl, max: 1 }) });
}

interface LockRow {
  readonly pid: number;
  readonly relname: string | null;
  readonly locktype: string;
  readonly mode: string;
  readonly granted: boolean;
}

interface WaiterRow {
  readonly pid: number;
  readonly query: string | null;
}

/**
 * Hold the FACTURA row `FOR UPDATE` on the blocker connection WITHOUT changing
 * data, until {@link BlockerFaktura.release} rolls the blocker transaction back.
 */
interface BlockerFaktura {
  readonly release: () => void;
  readonly cleanup: () => Promise<void>;
}

async function bloquearFactura(facturaId: number): Promise<BlockerFaktura> {
  const blockerDb = crearClienteBloqueador();
  let releaseBlocker!: () => void;
  const unlocked = new Promise<void>((resolve) => {
    releaseBlocker = resolve;
  });
  let signalLockHeld!: () => void;
  const lockHeld = new Promise<void>((resolve) => {
    signalLockHeld = resolve;
  });
  const blockerPromise = blockerDb.$transaction(
    async (btx) => {
      await btx.$executeRaw`SELECT id FROM "FACTURA" WHERE id = ${facturaId} FOR UPDATE`;
      signalLockHeld();
      await unlocked;
      throw new Error("blocker released (intentional rollback trigger)");
    },
    { timeout: 30_000 },
  );
  // The rollback trigger rejection is intentional; swallow it eagerly.
  void blockerPromise.catch(() => undefined);
  await lockHeld;
  return {
    release: releaseBlocker,
    cleanup: async () => {
      releaseBlocker();
      await Promise.allSettled([blockerPromise]);
      await blockerDb.$disconnect();
    },
  };
}

/**
 * Poll until exactly `min` backends are parked ON THE FACTURA `FOR UPDATE`
 * reads (their statement text carries both `"FACTURA" f` and `FOR UPDATE`),
 * never on a VENTA write — the determinism guarantee of the parking pattern:
 * once parked, the release order can no longer race the inspection. Fails
 * loudly on timeout with the lock dump.
 */
async function esperarEsperandoFactura(min: number): Promise<number[]> {
  const db = getHarnessDb();
  const inicio = Date.now();
  for (;;) {
    const waiters = await db.$queryRaw<WaiterRow[]>`
      SELECT a.pid, a.query
      FROM pg_stat_activity a
      WHERE a.wait_event_type = 'Lock'
        AND a.wait_event IS NOT NULL
        AND a.datname = current_database()
        AND a.pid <> pg_backend_pid()
        AND a.query LIKE '%FACTURA%'
        AND a.query LIKE '%FOR UPDATE%'`;
    if (waiters.length >= min) return waiters.map((w) => w.pid);
    if (Date.now() - inicio > 5_000) {
      const dump = await db.$queryRaw<LockRow[]>`
        SELECT l.pid, c.relname, l.locktype, l.mode, l.granted
        FROM pg_locks l
        LEFT JOIN pg_class c ON c.oid = l.relation
        WHERE l.pid IN (
          SELECT pid FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND wait_event IS NOT NULL
        ) OR NOT l.granted`;
      throw new Error(
        `Parking failed: fewer than ${min} transactions are waiting on the FACTURA ` +
          `FOR UPDATE after 5s. Current lock state: ${JSON.stringify(dump)}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

/** Granted VENTA row-WRITE locks (`RowExclusiveLock`) held by a parked pid. */
async function bloqueosVentaDe(pid: number): Promise<LockRow[]> {
  const db = getHarnessDb();
  return db.$queryRaw<LockRow[]>`
    SELECT l.pid, c.relname, l.locktype, l.mode, l.granted
    FROM pg_locks l
    JOIN pg_class c ON c.oid = l.relation
    WHERE l.pid = ${pid}
      AND c.relname = 'VENTA'
      AND l.mode = 'RowExclusiveLock'`;
}

async function sembrarRangos(): Promise<void> {
  const db = getHarnessDb();
  await db.empresa.update({
    where: { id: ctx.empresaId },
    data: { facturaAutomatica: true },
  });
  for (const [tipo, inicio, fin, actual] of [
    ["B02", 500, 1000, 521],
    ["B04", 201, 300, 200],
  ] as const) {
    await db.ncfSecuencia.create({
      data: {
        empresaId: ctx.empresaId,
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
  await db.configuracionEmpresa.create({
    data: {
      empresaId: ctx.empresaId,
      clave: "PLAZO_DEVOLUCION",
      valor: "15",
      vigenciaInicio: new Date("2000-01-01T00:00:00.000Z"),
      vigenciaFin: VIG_FIN,
      activa: true,
    },
  });
}

/** Canonical confirmed sale of 10 units: stock 100 → 90, B02 factura VIGENTE. */
async function ventaConfirmada(productoId: number): Promise<{ ventaId: number; facturaId: number }> {
  const ventaId = await withTenantTransaction(ctx, async (tx) => {
    const r = await crearVenta(tx, ctx, {
      clienteId: null,
      fecha: FECHA_VENTA,
      lineas: [{ productoId, cantidad: "10", precioUnitario: "100.00", descuento: CERO }],
    });
    if (!r.ok) throw new Error(`crearVenta falló: ${r.code}`);
    const c = await confirmarVenta(tx, ctx, { id: r.data.id }, true);
    if (!c.ok) throw new Error(`confirmarVenta falló: ${c.code}`);
    return r.data.id;
  });
  const factura = (await getHarnessDb().factura.findFirst({ where: { ventaId } }))!;
  if (factura.estado !== EstadoDocumento.VIGENTE) {
    throw new Error("la venta confirmada no tiene una FACTURA VIGENTE");
  }
  return { ventaId, facturaId: factura.id };
}

function correrCancel(ventaId: number) {
  return withTenantTransaction(ctx, (tx) =>
    cancelarVenta(tx, ctx, { id: ventaId, motivo: "lock-order C2" }),
  );
}

function correrDevolucion(ventaId: number, productoId: number) {
  return withTenantTransaction(ctx, async (tx) => {
    const r = await crearDevolucion(tx, ctx, {
      ventaId,
      motivo: "lock-order C2 devolucion",
      lineas: [{ productoId, cantidad: "4", tipoReposicion: "VENDIBLE" }],
      now: NOW_DEVOLUCION,
    });
    return r.ok ? { ok: true as const } : { ok: false as const, code: r.code };
  });
}

async function leerStock(productoId: number): Promise<string> {
  const inv = await getHarnessDb().inventario.findFirst({
    where: { sucursalId: ctx.sucursalId, productoId },
    select: { cantidad: true },
  });
  if (inv === null) throw new Error("INVENTARIO row missing");
  return inv.cantidad.toFixed(3);
}

async function movimientos(inventarioId: number): Promise<string[]> {
  const rows = await getHarnessDb().movimientoInventario.findMany({
    where: { inventarioId },
    orderBy: { id: "asc" },
    select: { tipoMovimiento: true, cantidadMovida: true },
  });
  return rows.map((r) => `${r.tipoMovimiento} ${r.cantidadMovida.toFixed(3)}`);
}

async function inventarioId(productoId: number): Promise<number> {
  const inv = await getHarnessDb().inventario.findFirst({
    where: { sucursalId: ctx.sucursalId, productoId },
    select: { id: true },
  });
  if (inv === null) throw new Error("INVENTARIO row missing");
  return inv.id;
}

describe("cancelarVenta lock order vs FACTURA anchor (real DB, RLS on)", () => {
  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = ctxA1(fixture);
    const db = getHarnessDb();
    catA = (await db.categoria.findFirst({ where: { empresaId: ctx.empresaId } }))!.id;
    await sembrarRangos();
  });

  it("cancel parks behind a held FACTURA lock WITHOUT touching VENTA, then completes with the correct final state (no deadlock)", async () => {
    const prod = await crearProductoVenta({
      empresaId: ctx.empresaId,
      categoriaId: catA,
      codigo: "lo-cancel-park",
      precioVenta: "100.00",
      tasa: 18,
    });
    await fijarStock(ctx.sucursalId, prod.id, "100.000");
    const { ventaId, facturaId } = await ventaConfirmada(prod.id);
    expect(await leerStock(prod.id)).toBe("90.000");

    const blocker = await bloquearFactura(facturaId);
    try {
      const cancel = correrCancel(ventaId);
      const [pid] = await esperarEsperandoFactura(1);

      // The ordering proof, observed WHILE parked: the cancel waits on the
      // invoice lock and has NOT executed the guarded VENTA flip yet. Under the
      // pre-slice flip-first code this query returned the granted
      // RowExclusiveLock on VENTA (the flip had already run) — RED.
      const bloqueosVenta = await bloqueosVentaDe(pid);
      expect(bloqueosVenta).toHaveLength(0);

      blocker.release();
      const r = await cancel;
      expect(r.ok).toBe(true);
    } finally {
      await blocker.cleanup();
    }

    // Correct final state after release: full reversal, exactly once.
    const db = getHarnessDb();
    expect((await db.venta.findUnique({ where: { id: ventaId } }))?.estado).toBe("CANCELADA");
    expect((await db.factura.findFirst({ where: { id: facturaId } }))?.estado).toBe("ANULADA");
    expect(await leerStock(prod.id)).toBe("100.000");
    expect(await movimientos(await inventarioId(prod.id))).toEqual([
      "SALIDA_VENTA -10.000",
      "REPOSICION_CANCELACION 10.000",
    ]);
    expect(
      await db.movimientoAuditoria.count({
        where: { entidad: "Venta", idEntidad: String(ventaId), accion: "CANCELAR" },
      }),
    ).toBe(1);
    expect(
      await db.movimientoAuditoria.count({
        where: { entidad: "Factura", idEntidad: String(facturaId), accion: "ANULAR" },
      }),
    ).toBe(1);
  });

  it("CONFIRMADA sale with no VIGENTE FACTURA: typed CONCURRENCIA_CONFLICTO with ZERO writes — the flip never runs", async () => {
    const prod = await crearProductoVenta({
      empresaId: ctx.empresaId,
      categoriaId: catA,
      codigo: "lo-cancel-nofact",
      precioVenta: "100.00",
      tasa: 18,
    });
    await fijarStock(ctx.sucursalId, prod.id, "100.000");
    const { ventaId, facturaId } = await ventaConfirmada(prod.id);
    const db = getHarnessDb();

    // Integrity edge the guard exists for: a CONFIRMADA sale whose invoice is
    // no longer VIGENTE (harness superuser forces it; the app never writes this
    // state without also flipping the sale).
    await db.factura.update({
      where: { id: facturaId },
      data: { estado: EstadoDocumento.ANULADA },
    });
    const movsAntes = await db.movimientoInventario.count();
    const auditsAntes = await db.movimientoAuditoria.count();

    await expect(correrCancel(ventaId)).resolves.toMatchObject({
      ok: false,
      code: "CONCURRENCIA_CONFLICTO",
    });

    // Nothing flipped, nothing reversed: sale still CONFIRMADA, stock untouched
    // at the post-sale 90, zero new movements and zero new audit rows.
    expect((await db.venta.findUnique({ where: { id: ventaId } }))?.estado).toBe("CONFIRMADA");
    expect((await db.factura.findFirst({ where: { id: facturaId } }))?.estado).toBe("ANULADA");
    expect(await leerStock(prod.id)).toBe("90.000");
    expect(await db.movimientoInventario.count()).toBe(movsAntes);
    expect(await db.movimientoAuditoria.count()).toBe(auditsAntes);
  });

  it("cancel vs real crearDevolucion on the SAME factura: both park on the FACTURA anchor, serialize on release, no deadlock, consistent final state", async () => {
    const prod = await crearProductoVenta({
      empresaId: ctx.empresaId,
      categoriaId: catA,
      codigo: "lo-cancel-vs-dev",
      precioVenta: "100.00",
      tasa: 18,
    });
    await fijarStock(ctx.sucursalId, prod.id, "100.000");
    const { ventaId, facturaId } = await ventaConfirmada(prod.id);

    const blocker = await bloquearFactura(facturaId);
    let cancelR: Awaited<ReturnType<typeof correrCancel>> | null = null;
    let devR: Awaited<ReturnType<typeof correrDevolucion>> | null = null;
    try {
      const cancel = correrCancel(ventaId);
      const dev = correrDevolucion(ventaId, prod.id);

      // BOTH racers park on the FACTURA row lock (the return takes the same
      // anchor via `bloquearYCalcularSaldoFacturaEnTx`), and neither holds a
      // VENTA write lock while waiting.
      const pids = await esperarEsperandoFactura(2);
      for (const pid of pids) {
        expect(await bloqueosVentaDe(pid)).toHaveLength(0);
      }

      blocker.release();
      // A deadlock (40P01) aborts one racer with an error and fails this await.
      [cancelR, devR] = await Promise.all([cancel, dev]);
    } finally {
      await blocker.cleanup();
    }

    // Release order is scheduler-chosen, so both terminal branches are legal —
    // each is fully consistent, and neither is a deadlock or a partial write.
    const db = getHarnessDb();
    expect(cancelR !== null && cancelR.ok).toBe(true);
    expect(await leerStock(prod.id)).toBe("100.000");
    const movs = await movimientos(await inventarioId(prod.id));
    const ncs = await db.notaCredito.findMany({ where: { facturaOriginalId: facturaId } });
    if (ncs.length === 1) {
      // Return first: cancel nets the returned 4 (full return flow committed).
      expect(devR !== null && devR.ok).toBe(true);
      expect(ncs[0].estado).toBe("VIGENTE");
      expect(movs).toEqual([
        "SALIDA_VENTA -10.000",
        "ENTRADA_DEVOLUCION 4.000",
        "REPOSICION_CANCELACION 6.000",
      ]);
    } else {
      // Cancel first: the return is refused fail-closed with zero writes.
      expect(ncs).toHaveLength(0);
      expect(devR).toEqual({ ok: false, code: "FACTURA_NO_VIGENTE" });
      expect(movs).toEqual(["SALIDA_VENTA -10.000", "REPOSICION_CANCELACION 10.000"]);
    }
    expect((await db.venta.findUnique({ where: { id: ventaId } }))?.estado).toBe("CANCELADA");
    expect((await db.factura.findFirst({ where: { id: facturaId } }))?.estado).toBe("ANULADA");
  });
});
