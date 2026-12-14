/**
 * Integration — the credit gate sees the client's debt COMPANY-WIDE
 * (real Postgres, RLS on; feature: credit-gate-company-wide).
 *
 * The credit rule is an EMPRESA rule ("a customer owes the empresa, not a
 * branch"), but the gate's canonical CxC read was bounded by the acting-branch
 * RLS GUCs: a client could draw credit in A1 while owing in A2 (confirmed
 * 2026-12-12 by a throwaway test). The fix wraps the gate's balance read in
 * `conSucursalAmpliadaEnTx`. These tests drive the FULL `confirmarVenta` flow
 * (never the port directly) so the rejection codes, the no-NCF-burn guarantee
 * and the branch of the emitted writes are all pinned (coverage asserts
 * content, not absence).
 *
 * Seeding runs on the trusted superuser harness client; the flow under test
 * runs through the app role inside `withTenantTransaction`, so the RLS GUCs
 * are in force exactly as in production.
 */

import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { crearVenta } from "@/modules/venta/application/venta-service";
import { confirmarVenta } from "@/modules/venta/application/confirmar-venta";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";
import { crearProductoVenta, fijarStock } from "./setup/venta-helpers";

const CERO = { descuentoTipo: "PORCENTAJE", descuentoValor: "0.00" } as const;
const VIG_FIN = new Date("2099-12-31T23:59:59.000Z");
/** Fixed draft "today" so the mora window is deterministic (never the wall clock). */
const FECHA_VENTA = new Date("2026-01-10T00:00:00.000Z");

let fixture: TenantFixture | null = null;
let ctx: TenantCtx;
let catA: number;

function ctxA1(f: TenantFixture): TenantCtx {
  return { empresaId: f.empresaA.id, sucursalId: f.sucursalA1.id, usuarioId: f.usuarios.adminA.id, esAdmin: true };
}
function ctxA2(f: TenantFixture): TenantCtx {
  return { empresaId: f.empresaA.id, sucursalId: f.sucursalA2.id, usuarioId: f.usuarios.adminA.id, esAdmin: true };
}

async function marcarFacturaAutomatica(empresaId: number, valor: boolean): Promise<void> {
  await getHarnessDb().empresa.update({ where: { id: empresaId }, data: { facturaAutomatica: valor } });
}

async function sembrarRango(
  empresaId: number,
  tipo: "B02",
  s: { rangoInicio: number; rangoFin: number; secuenciaActual: number },
): Promise<void> {
  await getHarnessDb().ncfSecuencia.create({
    data: {
      empresaId,
      tipoNcf: tipo,
      rangoInicio: BigInt(s.rangoInicio),
      rangoFin: BigInt(s.rangoFin),
      secuenciaActual: BigInt(s.secuenciaActual),
      vigenciaInicio: new Date("2000-01-01T00:00:00.000Z"),
      vigenciaFin: VIG_FIN,
      activa: true,
    },
  });
}

async function leerSecuenciaActual(empresaId: number, tipo: "B02"): Promise<bigint> {
  const row = await getHarnessDb().ncfSecuencia.findUnique({ where: { empresaId_tipoNcf: { empresaId, tipoNcf: tipo } } });
  return row?.secuenciaActual ?? -1n;
}

async function crearClienteCredito(
  nombre: string,
  opts: { limite: string; plazo?: number },
): Promise<number> {
  const db = getHarnessDb();
  const c = await db.cliente.create({
    data: {
      empresaId: ctx.empresaId,
      nombre,
      telefono: "0",
      direccion: "x",
      tipoCliente: "CREDITO",
      creditoHabilitado: true,
      limiteCredito: opts.limite,
      plazoCreditoDias: opts.plazo ?? 0,
    },
    select: { id: true },
  });
  return c.id;
}

/** One in-stock line priced so the sale total is EXACTLY `cantidad * 100` (tasa 0). */
async function productoConStock(codigo: string, stock: string): Promise<number> {
  const prod = await crearProductoVenta({
    empresaId: ctx.empresaId,
    categoriaId: catA,
    codigo,
    precioVenta: "100.00",
    tasa: 0,
  });
  await fijarStock(ctx.sucursalId, prod.id, stock);
  return prod.id;
}

/** A draft (BORRADOR) for an explicit client, quantity × 100.00 = the sale total. */
async function crearBorradorDeCredito(clienteId: number, productoId: number, cantidad = "5"): Promise<number> {
  return withTenantTransaction(ctx, async (tx) => {
    const r = await crearVenta(tx, ctx, {
      clienteId,
      fecha: FECHA_VENTA,
      lineas: [{ productoId, cantidad, precioUnitario: "100.00", descuento: CERO }],
    });
    if (!r.ok) throw new Error(`crearVenta falló: ${r.code}`);
    return r.data.id;
  });
}

interface FacturaOpts {
  /** Defaults to NOW (fresh) so the limit — never mora — is the rejection reason. */
  readonly fechaEmision?: Date;
}

/** A VIGENTE receivable (no sale) for a client in the ctx's branch. */
async function sembrarFacturaVigente(
  sucursalCtx: TenantCtx,
  clienteId: number,
  ncf: string,
  total: string,
  opts: FacturaOpts = {},
): Promise<number> {
  const db = getHarnessDb();
  const f = await db.factura.create({
    data: {
      empresaId: ctx.empresaId,
      sucursalId: sucursalCtx.sucursalId,
      clienteId,
      usuarioId: sucursalCtx.usuarioId,
      tipoNcf: "B02",
      ncf,
      correlativoInterno: `FAC-${ncf}`,
      estado: "VIGENTE",
      subtotalGravado: total,
      itbis: "0.00",
      subtotalExento: "0.00",
      descuento: "0.00",
      total,
      fechaEmision: opts.fechaEmision ?? new Date(),
    },
    select: { id: true },
  });
  return f.id;
}

let reciboSeq = 0;
/** An APLICADO COBRO recorded in the GIVEN branch (RLS-bounded like production). */
async function crearCobroEnSucursal(sucursalCtx: TenantCtx, facturaId: number, monto: string): Promise<void> {
  const db = getHarnessDb();
  reciboSeq += 1;
  await db.pago.create({
    data: {
      facturaId,
      empresaId: ctx.empresaId,
      sucursalId: sucursalCtx.sucursalId,
      usuarioId: sucursalCtx.usuarioId,
      metodoPago: "EFECTIVO",
      monto: new Prisma.Decimal(monto),
      fecha: FECHA_VENTA,
      estado: "APLICADO",
      tipo: "COBRO",
      correlativoRecibo: reciboSeq,
    },
  });
}

/** Drive the FULL confirm flow on the acting-A1 branch. */
function confirmarEnA1(ventaId: number) {
  return withTenantTransaction(ctx, (tx) => confirmarVenta(tx, ctx, { id: ventaId }, true));
}

type Resultado = Awaited<ReturnType<typeof confirmarEnA1>>;

function esperarRechazo(r: Resultado, code: string): void {
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.code).toBe(code);
}

describe("credit gate company-wide (real DB, RLS on) — full confirmarVenta flow", () => {
  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = ctxA1(fixture!);
    catA = (await getHarnessDb().categoria.findFirst({ where: { empresaId: ctx.empresaId } }))!.id;
    reciboSeq = 0;
    await marcarFacturaAutomatica(ctx.empresaId, true);
    await sembrarRango(ctx.empresaId, "B02", { rangoInicio: 1000, rangoFin: 5000, secuenciaActual: 1020 });
  });

  it("case 1 (the bug): 900 owed in A2, limit 1000, sale 500 in A1 → LIMITE_CREDITO_EXCEDIDO, no NCF burn", async () => {
    const clienteId = await crearClienteCredito("Debe en A2", { limite: "1000.00" });
    await sembrarFacturaVigente(ctxA2(fixture!), clienteId, "B020000001", "900.00");
    const prod = await productoConStock("cw-1", "50.000");
    const id = await crearBorradorDeCredito(clienteId, prod);

    esperarRechazo(await confirmarEnA1(id), "LIMITE_CREDITO_EXCEDIDO");

    // The rejection leaves the sale untouched and burns no sequence number.
    expect((await getHarnessDb().venta.findUnique({ where: { id } }))?.estado).toBe("BORRADOR");
    expect(await getHarnessDb().factura.count({ where: { ventaId: id } })).toBe(0);
    expect(await leerSecuenciaActual(ctx.empresaId, "B02")).toBe(1020n);
  });

  it("case 2+7 (controls): no A2 debt → allowed, and the emitted FACTURA lands on the ACTING branch A1", async () => {
    const clienteId = await crearClienteCredito("Limpio", { limite: "1000.00" });
    const prod = await productoConStock("cw-2", "50.000");
    const id = await crearBorradorDeCredito(clienteId, prod);

    const r = await confirmarEnA1(id);
    expect(r.ok).toBe(true);

    const fac = await getHarnessDb().factura.findFirst({ where: { ventaId: id } });
    expect(fac?.estado).toBe("VIGENTE");
    expect(fac?.sucursalId).toBe(ctx.sucursalId);
    expect((fac?.total as { toFixed: (n: number) => string }).toFixed(2)).toBe("500.00");

    // Case 7 (spec): the authoritative stock exit is a SALIDA_VENTA movement
    // whose INVENTARIO row belongs to the ACTING branch (the movement's branch
    // lives on the inventory row) — the widen left no leaked branch GUC behind.
    const mov = await getHarnessDb().movimientoInventario.findFirst({
      where: { ventaId: id, tipoMovimiento: "SALIDA_VENTA" },
      include: { inventario: { select: { sucursalId: true } } },
    });
    expect(mov?.inventario.sucursalId).toBe(ctx.sucursalId);
  });

  it("case 2b (existing-behavior pin): 900 owed in A1 (acting) still rejects — the fix does not change in-branch behavior", async () => {
    const clienteId = await crearClienteCredito("Debe en A1", { limite: "1000.00" });
    await sembrarFacturaVigente(ctx, clienteId, "B020000002", "900.00");
    const prod = await productoConStock("cw-2b", "50.000");
    const id = await crearBorradorDeCredito(clienteId, prod);

    esperarRechazo(await confirmarEnA1(id), "LIMITE_CREDITO_EXCEDIDO");
    expect(await leerSecuenciaActual(ctx.empresaId, "B02")).toBe(1020n);
  });

  it("case 4 (overstatement → unblock): A1 invoice 900 fully PAID at A2 → allowed (payments hidden today)", async () => {
    const clienteId = await crearClienteCredito("Pagó en A2", { limite: "1000.00" });
    const fac = await sembrarFacturaVigente(ctx, clienteId, "B020000003", "900.00");
    await crearCobroEnSucursal(ctxA2(fixture!), fac, "900.00");
    const prod = await productoConStock("cw-4", "50.000");
    const id = await crearBorradorDeCredito(clienteId, prod);

    const r = await confirmarEnA1(id);
    expect(r.ok).toBe(true);
    expect((await getHarnessDb().factura.findFirst({ where: { ventaId: id } }))?.estado).toBe("VIGENTE");
  });

  it("case 5 (mora goes company-wide): overdue A2 invoice blocks an A1 sale with CLIENTE_EN_MORA", async () => {
    const clienteId = await crearClienteCredito("Moroso en A2", { limite: "100000.00", plazo: 30 });
    // Emission 70 days before the fixed draft fecha → 40 days past the 30-day term.
    await sembrarFacturaVigente(ctxA2(fixture!), clienteId, "B020000004", "1000.00", {
      fechaEmision: new Date("2025-11-01T12:00:00.000Z"),
    });
    const prod = await productoConStock("cw-5", "50.000");
    const id = await crearBorradorDeCredito(clienteId, prod);

    esperarRechazo(await confirmarEnA1(id), "CLIENTE_EN_MORA");
    expect(await leerSecuenciaActual(ctx.empresaId, "B02")).toBe(1020n);
  });

  it("case 6 (union semantics): 400 in A1 + 700 in A2, limit 1000, sale 500 → reject (unioned, not replaced)", async () => {
    const clienteId = await crearClienteCredito("Deuda partida", { limite: "1000.00" });
    await sembrarFacturaVigente(ctx, clienteId, "B020000005", "400.00");
    await sembrarFacturaVigente(ctxA2(fixture!), clienteId, "B020000006", "700.00");
    const prod = await productoConStock("cw-6", "50.000");
    const id = await crearBorradorDeCredito(clienteId, prod);

    esperarRechazo(await confirmarEnA1(id), "LIMITE_CREDITO_EXCEDIDO");
    expect(await leerSecuenciaActual(ctx.empresaId, "B02")).toBe(1020n);
  });
});
