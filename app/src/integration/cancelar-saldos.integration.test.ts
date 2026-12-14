/**
 * Integration — keep-both cancellation: the S5 derived figures of an ANULADA sale
 * and the S3 immutability of an already-closed caja day (real DB, RLS on).
 *
 * Design: `odd/tasks/stock-refund-fixes.md` (T2, S3 + S5, Judgment-Day APPROVED).
 * Cancelling a CONFIRMADA sale reverses NO payment: both COBRO and REEMBOLSO stay
 * `APLICADO` with their frozen money, the cancel writes no PAGO row at all, and
 * the invoice simply leaves every receivable surface through the `VIGENTE` gate.
 * The cash history is immutable because a caja day is DERIVED live from PAGO
 * (there is no persisted close), so flipping a payment after the fact would
 * retroactively rewrite a drawer that had already been counted.
 *
 * Every number here is read through the REAL canonical queries, never a mock:
 *
 *   - `bloquearYCalcularSaldoFacturaEnTx` — the locked balance + `cobradoNeto`
 *     the refund/collection guards consume (VIGENTE → `null` for an ANULADA row);
 *   - `consultarSaldoCxcEnTx` — the ADR-017 CxC board aggregate;
 *   - `estadoFacturasGridEnTx` — the estado grid, whose payment-state counts are
 *     FILTERed to VIGENTE (the derived saldo is never projected);
 *   - `consultarCierreDiario` — the 06a close, derived from `tipo`/`estado`/`fecha`.
 *
 * The three worked examples are the ones computed in the design from that SQL:
 *
 *   A  contado 1180.00 + DANADO return (NC 472.00) + refund 472.00
 *      → VIGENTE saldo 0.00 / cobradoNeto 708.00; after the cancel the ANULADA
 *      row is absent from CxC and from the locked read, and the grid cell holds
 *      one ANULADA invoice with 0/0/0 payment-state counts.
 *   B  crédito 1180.00 with a partial COBRO 400.00
 *      → VIGENTE 780.00 / 400.00, frozen across the cancel.
 *   B' crédito 1180.00, COBRO 400.00, DANADO return (NC 472.00) capped refund
 *      400.00 → VIGENTE 708.00 / 0.00, frozen across the cancel; afterwards no
 *      further refund can leave the cancelled sale (`FACTURA_COBRO_NO_VIGENTE`).
 *
 * The fourth test is the caja corte-stability pin: the close of the day the cash
 * moved is byte-identical before and after a cancel performed on a LATER SD day.
 * That is the assertion that would have caught the retroactive-day shift.
 */

import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { crearVenta, cancelarVenta } from "@/modules/venta/application/venta-service";
import { confirmarVenta } from "@/modules/venta/application/confirmar-venta";
import { crearDevolucion } from "@/modules/devolucion/application/crear-devolucion";
import { registrarCobro } from "@/modules/cobros/application/registrar-cobro";
import { registrarReembolso } from "@/modules/cobros/application/registrar-reembolso";
import {
  bloquearYCalcularSaldoFacturaEnTx,
  consultarSaldoCxcEnTx,
} from "@/modules/cobros/infrastructure/saldo-cxc.repository";
import { estadoFacturasGridEnTx } from "@/modules/reportes/infrastructure/operacional-repository";
import { consultarCierreDiario } from "@/modules/caja/application/consultar-cierre-diario";
import { ventanaDiaActualSD } from "@/modules/caja/domain/zona";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";
import { crearProductoVenta, fijarStock } from "./setup/venta-helpers";

const VIG_FIN = new Date("2099-12-31T23:59:59.000Z");
const FECHA_VENTA = new Date("2026-09-01T15:00:00.000Z");
/** Fixed injected return instant: 4 calendar days after the sale date. */
const NOW_DEVOLUCION = new Date("2026-09-05T12:00:00.000Z");
const CERO = { descuentoTipo: "PORCENTAJE", descuentoValor: "0.00" } as const;

/** 10 units × 100.00 neto + 18% ITBIS — the design's example invoice. */
const TOTAL_VENTA = "1180.00";
/** The DANADO return of 4 units: 400.00 neto + 72.00 ITBIS. */
const NC_DANADO = "472.00";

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

/** B01/B02/B04 ranges, the return window and the automatic-invoice flag. */
async function sembrarConfig(empresaId: number): Promise<void> {
  const db = getHarnessDb();
  const rangos: readonly (readonly ["B01" | "B02" | "B04", number, number, number])[] = [
    ["B01", 1000, 2000, 1001],
    ["B02", 500, 1000, 521],
    ["B04", 201, 300, 200],
  ];
  for (const [tipo, inicio, fin, actual] of rangos) {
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
  await db.empresa.update({ where: { id: empresaId }, data: { facturaAutomatica: true } });
}

/** Priced product (100.00 @18%) with plenty of branch-A1 stock. */
async function producto(codigo: string): Promise<{ id: number }> {
  const prod = await crearProductoVenta({
    empresaId: ctx.empresaId,
    categoriaId: catA,
    codigo,
    precioVenta: "100.00",
    tasa: 18,
  });
  await fijarStock(ctx.sucursalId, prod.id, "100.000");
  return prod;
}

/** A CREDITO client able to carry the 1180.00 sale (valid 9-digit RNC → B01). */
async function clienteCredito(nombre: string): Promise<number> {
  const c = await getHarnessDb().cliente.create({
    data: {
      empresaId: ctx.empresaId,
      nombre,
      telefono: "0",
      direccion: "x",
      // A valid mod-11 RNC is what grants B01 (`seleccionarTipoNcf`); without it
      // the sale would fail-closed to B02 and the grid cell would read B02.
      identificacionFiscal: "131045677",
      tipoCliente: "CREDITO",
      creditoHabilitado: true,
      limiteCredito: "20000.00",
      plazoCreditoDias: 30,
    },
    select: { id: true },
  });
  return c.id;
}

/** Canonical BORRADOR → CONFIRMADA; returns the sale and its VIGENTE invoice. */
async function confirmar(
  clienteId: number | null,
  productoId: number,
  cantidad = "10",
): Promise<{ ventaId: number; facturaId: number }> {
  const ventaId = await withTenantTransaction(ctx, async (tx) => {
    const r = await crearVenta(tx, ctx, {
      clienteId,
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

/** One `crearDevolucion` through the real tenant wrapper (DANADO line). */
function devolverDanado(
  ventaId: number,
  productoId: number,
  cantidad: string,
): Promise<{ ok: true } | { ok: false; code: string }> {
  return withTenantTransaction(ctx, async (tx) => {
    const r = await crearDevolucion(tx, ctx, {
      ventaId,
      motivo: "devolucion DANADO integration",
      lineas: [{ productoId, cantidad, tipoReposicion: "DANADO" }],
      now: NOW_DEVOLUCION,
    });
    return r.ok ? { ok: true } : { ok: false, code: r.code };
  });
}

function cobrar(facturaId: number, monto: string) {
  return withTenantTransaction(ctx, (tx) => registrarCobro(tx, ctx, { facturaId, monto }));
}

function cancelar(ventaId: number) {
  return withTenantTransaction(ctx, (tx) =>
    cancelarVenta(tx, ctx, { id: ventaId, motivo: "Devolucion integration" }),
  );
}

function bloquear(facturaId: number) {
  return withTenantTransaction(ctx, (tx) =>
    bloquearYCalcularSaldoFacturaEnTx(tx, ctx, facturaId),
  );
}

/** The persisted PAGO rows as `tipo estado monto` strings, oldest first. */
async function pagosDe(facturaId: number): Promise<string[]> {
  const rows = await getHarnessDb().pago.findMany({
    where: { facturaId },
    orderBy: { id: "asc" },
    select: { tipo: true, estado: true, monto: true },
  });
  return rows.map((r) => `${r.tipo} ${r.estado} ${r.monto.toFixed(2)}`);
}

/** No asserted money may ever be negative (S5 invariant). */
function esperarNoNegativo(valor: string): void {
  expect(valor.startsWith("-")).toBe(false);
}

describe("cancelarVenta keep-both — S5 derived figures on an ANULADA sale (real DB, RLS on)", () => {
  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = ctxA1(fixture);
    const db = getHarnessDb();
    catA = (await db.categoria.findFirst({ where: { empresaId: ctx.empresaId } }))!.id;
    await sembrarConfig(ctx.empresaId);
  });

  it("example A — contado + DANADO return + refund: VIGENTE 0.00/708.00, then the ANULADA row leaves CxC with 0/0/0 counts", async () => {
    const prod = await producto("csaldos-a");
    const { ventaId, facturaId } = await confirmar(null, prod.id);

    // CONTADO close-the-loop: the full total is collected at confirm.
    expect(await pagosDe(facturaId)).toEqual([`COBRO APLICADO ${TOTAL_VENTA}`]);

    // DANADO return of 4 units → NC 472.00 VIGENTE + the automatic refund
    // capped by `cobradoNeto` (1180.00) → REEMBOLSO 472.00 APLICADO.
    const dev = await devolverDanado(ventaId, prod.id, "4");
    expect(dev.ok).toBe(true);
    expect(await pagosDe(facturaId)).toEqual([
      `COBRO APLICADO ${TOTAL_VENTA}`,
      `REEMBOLSO APLICADO ${NC_DANADO}`,
    ]);

    // Pre-cancel VIGENTE snapshot, straight from the canonical locked read:
    // saldo = 1180.00 − 1180.00 + 472.00 − 472.00 = 0.00
    // cobradoNeto = 1180.00 − 472.00 = 708.00
    const antes = await bloquear(facturaId);
    expect(antes).toEqual({
      total: TOTAL_VENTA,
      saldoPendiente: "0.00",
      cobradoNeto: "708.00",
    });
    esperarNoNegativo(antes!.saldoPendiente);
    esperarNoNegativo(antes!.cobradoNeto);

    const cancel = await cancelar(ventaId);
    expect(cancel.ok).toBe(true);

    // S3 keep-both: NOTHING about the money moved. Both rows keep their state,
    // their tipo and their frozen amount, and the cancel persisted no new PAGO
    // row — so the ANULADA row derives exactly the figures asserted above.
    expect(await pagosDe(facturaId)).toEqual([
      `COBRO APLICADO ${TOTAL_VENTA}`,
      `REEMBOLSO APLICADO ${NC_DANADO}`,
    ]);
    // The credit note is untouched too (the cancel is NC-neutral).
    expect(
      await getHarnessDb().notaCredito.count({
        where: { facturaOriginalId: facturaId, estado: "VIGENTE" },
      }),
    ).toBe(1);

    // S5: the ANULADA row is structurally absent from every receivable surface.
    // The locked read requires VIGENTE → `null`.
    expect(await bloquear(facturaId)).toBeNull();
    // The CxC board aggregate has no row for it (the VIGENTE gate).
    const filas = await withTenantTransaction(ctx, (tx) => consultarSaldoCxcEnTx(tx, ctx));
    expect(filas.some((f) => f.facturaId === facturaId)).toBe(false);
    expect(filas).toHaveLength(0);

    // The estado grid keeps ONE ANULADA/B02 cell: the invoice is visible in the
    // grid (it is a fiscal fact) while its payment-state counts are 0 by the
    // same VIGENTE filter — a cancelled sale never becomes a negative pending.
    const grid = await withTenantTransaction(ctx, (tx) =>
      estadoFacturasGridEnTx(tx, ctx, {}),
    );
    expect(grid).toEqual([
      {
        estado: "ANULADA",
        tipoNcf: "B02",
        facturas: 1,
        monto: TOTAL_VENTA,
        pendientes: 0,
        parciales: 0,
        pagadas: 0,
      },
    ]);
  });

  it("example B — crédito with a partial COBRO 400.00: VIGENTE 780.00/400.00 stays frozen across the cancel", async () => {
    const clienteId = await clienteCredito("Cliente Saldos B");
    const prod = await producto("csaldos-b");
    const { ventaId, facturaId } = await confirmar(clienteId, prod.id);

    // A CREDIT sale is NOT settled at confirm (no auto COBRO).
    expect(await pagosDe(facturaId)).toEqual([]);
    const cobro = await cobrar(facturaId, "400.00");
    expect(cobro.ok).toBe(true);
    expect(await pagosDe(facturaId)).toEqual(["COBRO APLICADO 400.00"]);

    const antes = await bloquear(facturaId);
    expect(antes).toEqual({
      total: TOTAL_VENTA,
      saldoPendiente: "780.00",
      cobradoNeto: "400.00",
    });
    esperarNoNegativo(antes!.saldoPendiente);
    esperarNoNegativo(antes!.cobradoNeto);

    const cancel = await cancelar(ventaId);
    expect(cancel.ok).toBe(true);

    // Frozen: same single APLICADO COBRO, no reversal, no extra PAGO row.
    expect(await pagosDe(facturaId)).toEqual(["COBRO APLICADO 400.00"]);
    // Which is exactly the frozen derivation 1180.00 − 400.00 = 780.00 /
    // cobradoNeto 400.00 the ANULADA row keeps (never negative, never re-derived
    // against a zeroed collection).
    expect(await bloquear(facturaId)).toBeNull();
    const filas = await withTenantTransaction(ctx, (tx) => consultarSaldoCxcEnTx(tx, ctx));
    expect(filas.some((f) => f.facturaId === facturaId)).toBe(false);
    const grid = await withTenantTransaction(ctx, (tx) =>
      estadoFacturasGridEnTx(tx, ctx, {}),
    );
    expect(grid).toEqual([
      {
        estado: "ANULADA",
        tipoNcf: "B01",
        facturas: 1,
        monto: TOTAL_VENTA,
        pendientes: 0,
        parciales: 0,
        pagadas: 0,
      },
    ]);
  });

  it("example B' — return capped by collected cash: VIGENTE 708.00/0.00 stays frozen and no refund can leave the cancelled sale", async () => {
    const clienteId = await clienteCredito("Cliente Saldos B2");
    const prod = await producto("csaldos-b2");
    const { ventaId, facturaId } = await confirmar(clienteId, prod.id);

    const cobro = await cobrar(facturaId, "400.00");
    expect(cobro.ok).toBe(true);

    // DANADO return: NC 472.00, but the automatic refund is capped by
    // `cobradoNeto` 400.00 → REEMBOLSO 400.00 APLICADO (not 472.00).
    const dev = await devolverDanado(ventaId, prod.id, "4");
    expect(dev.ok).toBe(true);
    expect(await pagosDe(facturaId)).toEqual([
      "COBRO APLICADO 400.00",
      "REEMBOLSO APLICADO 400.00",
    ]);

    // saldo = 1180.00 − 400.00 + 400.00 − 472.00 = 708.00
    // cobradoNeto = 400.00 − 400.00 = 0.00
    const antes = await bloquear(facturaId);
    expect(antes).toEqual({
      total: TOTAL_VENTA,
      saldoPendiente: "708.00",
      cobradoNeto: "0.00",
    });
    esperarNoNegativo(antes!.saldoPendiente);
    esperarNoNegativo(antes!.cobradoNeto);

    const cancel = await cancelar(ventaId);
    expect(cancel.ok).toBe(true);

    expect(await pagosDe(facturaId)).toEqual([
      "COBRO APLICADO 400.00",
      "REEMBOLSO APLICADO 400.00",
    ]);
    expect(await bloquear(facturaId)).toBeNull();
    const filas = await withTenantTransaction(ctx, (tx) => consultarSaldoCxcEnTx(tx, ctx));
    expect(filas.some((f) => f.facturaId === facturaId)).toBe(false);

    // BECAUSE the invoice is ANULADA, the locked read is null and the refund
    // entry point refuses with the stable code — no more cash can leave a
    // cancelled sale, so the frozen `cobradoNeto` can never be spent twice.
    const reembolso = await withTenantTransaction(ctx, (tx) =>
      registrarReembolso(tx, ctx, {
        facturaId,
        monto: "100.00",
        idempotencyKey: "manual-cancelar-saldos-b2",
      }),
    );
    expect(!reembolso.ok && reembolso.code).toBe("FACTURA_COBRO_NO_VIGENTE");
    // And no PAGO row was written by that refusal.
    expect(await pagosDe(facturaId)).toHaveLength(2);
  });

  it("caja corte stability — the close of the day the cash moved is byte-identical after a cancel done on a LATER SD day", async () => {
    const prod = await producto("csaldos-corte");
    const { ventaId, facturaId } = await confirmar(null, prod.id);

    // Give the day a refund too, so both halves of the corte (COBRO and
    // REEMBOLSO) are exercised: NC 472.00 → REEMBOLSO 472.00.
    const dev = await devolverDanado(ventaId, prod.id, "4");
    expect(dev.ok).toBe(true);

    // The day the cash MOVED: yesterday in Santo_Domingo, resolved by the same
    // pure rule the close uses (never a hardcoded offset). The PAGO rows are
    // moved onto that day through the trusted harness — the sale keeps its own
    // date, so the day's invoiced total is not part of what this test compares.
    const ventanaHoy = ventanaDiaActualSD(new Date());
    const DIA_CAJA = new Date(ventanaHoy.inicio.getTime() - 12 * 60 * 60 * 1000);
    await getHarnessDb().pago.updateMany({
      where: { facturaId },
      data: { fecha: DIA_CAJA },
    });

    const leerCorte = async () => {
      const r = await withTenantTransaction(ctx, (tx) =>
        consultarCierreDiario(tx, ctx, DIA_CAJA),
      );
      if (!r.ok) throw new Error(`consultarCierreDiario falló: ${r.code}`);
      return {
        totalCobrado: r.data.totalCobrado,
        metodos: r.data.metodos,
        corte: r.data.corte,
      };
    };

    const antes = await leerCorte();
    expect(antes).toEqual({
      totalCobrado: "1180.00",
      metodos: [{ metodo: "EFECTIVO", cobros: "1180.00", cantidad: 1 }],
      corte: { cobros: "1180.00", devoluciones: "472.00" },
    });

    // The cancel happens NOW — a later SD day than the one just read.
    const cancel = await cancelar(ventaId);
    expect(cancel.ok).toBe(true);

    // The already-counted drawer is unchanged: same total cobrado, same method
    // rows, same devoluciones. Under the retired reversal the COBRO and the
    // REEMBOLSO would both have flipped to REVERTIDO and this day would have
    // silently lost 1180.00 of receipts and 472.00 of refunds.
    expect(await leerCorte()).toEqual(antes);

    // The invariant that makes it stable by construction, asserted directly:
    // both PAGO rows keep `APLICADO` and their original `fecha`.
    const pagos = await getHarnessDb().pago.findMany({
      where: { facturaId },
      orderBy: { id: "asc" },
      select: { tipo: true, estado: true, fecha: true },
    });
    expect(pagos.map((p) => `${p.tipo} ${p.estado}`)).toEqual([
      "COBRO APLICADO",
      "REEMBOLSO APLICADO",
    ]);
    for (const pago of pagos) expect(pago.fecha).toEqual(DIA_CAJA);
  });
});
