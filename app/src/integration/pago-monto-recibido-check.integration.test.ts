/**
 * Integration — CHECK "PAGO_montoRecibido_cambio_check" (odd/tasks/pago-monto-recibido-check.md
 * T2, S2/S3/S5), real Postgres, app role (systemfact_app) ALWAYS inside withTenantTransaction.
 *
 * Migration: 20261224010000_pago_monto_recibido_cambio_check. The database refuses a PAGO whose
 * "montoRecibido" is set unless tipo = COBRO, montoRecibido > 0 and montoRecibido >= monto.
 * NULL is always accepted. The app checks run first; this is the second wall.
 *
 * Every violating case runs in ITS OWN transaction (a 23514 aborts the tx, later statements
 * would fail with 25P02 and mask the cause); "writes nothing" is checked in a SEPARATE one.
 */
import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction, type PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { confirmarVenta } from "@/modules/venta/application/confirmar-venta";
import { crearVenta } from "@/modules/venta/application/venta-service";
import { crearPagoEnTx } from "@/modules/cobros/infrastructure/pago-repository";
import { closeHarnessDb, getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";
import { crearProductoVenta, fijarStock } from "./setup/venta-helpers";

const CONSTRAINT = "PAGO_montoRecibido_cambio_check";
const VIG_FIN = new Date("2099-12-31T23:59:59.000Z");

afterAll(async () => {
  await closeHarnessDb();
});

/**
 * The Prisma 7 + adapter-pg error carries the Postgres error under
 * `meta.driverAdapterError.cause` (originalCode = SQLSTATE, originalMessage names the
 * constraint); plain `cause` links are followed too.
 */
function cadenaDeCausas(e: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visitar = (valor: unknown, profundidad: number): void => {
    if (profundidad > 6 || typeof valor !== "object" || valor === null) return;
    const o = valor as Record<string, unknown>;
    out.push(o);
    visitar(o.cause, profundidad + 1);
    visitar((o.meta as { driverAdapterError?: unknown } | undefined)?.driverAdapterError, profundidad + 1);
  };
  visitar(e, 0);
  return out;
}

/** The SQLSTATE + constraint text Postgres reported, wherever the driver put them. */
function diagnosticoPg(e: unknown): { sqlstate: string | null; texto: string } {
  let sqlstate: string | null = null;
  for (const c of cadenaDeCausas(e)) {
    const original = c.originalCode;
    if (sqlstate === null && typeof original === "string" && /^[0-9A-Z]{5}$/.test(original)) sqlstate = original;
  }
  const texto = cadenaDeCausas(e)
    .map((c) => `${String(c.message ?? "")} ${String(c.originalMessage ?? "")}`)
    .join(" | ");
  return { sqlstate, texto };
}

describe("PAGO_montoRecibido_cambio_check (real DB, app role)", () => {
  let fixture: TenantFixture;
  let ctx: TenantCtx;
  let facturaId: number;
  let correlativo = 0;

  async function crearFacturaVigente(): Promise<number> {
    const cliente = await getHarnessDb().cliente.create({
      data: {
        empresaId: ctx.empresaId, nombre: "Cliente check", telefono: "0", direccion: "x",
        tipoCliente: "CREDITO", creditoHabilitado: true,
        limiteCredito: new Prisma.Decimal("20000.00"), plazoCreditoDias: 30,
      },
      select: { id: true },
    });
    const f = await getHarnessDb().factura.create({
      data: {
        empresaId: ctx.empresaId, sucursalId: ctx.sucursalId, clienteId: cliente.id, usuarioId: ctx.usuarioId,
        tipoNcf: "B01", ncf: "B01000000001", correlativoInterno: "FAC-B01000000001", estado: "VIGENTE",
        subtotalGravado: new Prisma.Decimal("100.00"), itbis: new Prisma.Decimal("18.00"),
        subtotalExento: new Prisma.Decimal("0.00"), descuento: new Prisma.Decimal("0.00"),
        total: new Prisma.Decimal("118.00"), fechaEmision: new Date("2026-09-01T12:00:00.000Z"),
      },
      select: { id: true },
    });
    return f.id;
  }

  /** Raw INSERT (constants only, never user input); `montoRecibido` null => SQL NULL. */
  function insertRaw(tx: PrismaTx, monto: string, montoRecibido: string | null, tipo: "COBRO" | "REEMBOLSO"): Promise<number> {
    correlativo += 1;
    const recibido = montoRecibido === null ? "NULL" : `${montoRecibido}::numeric`;
    return tx.$executeRawUnsafe(
      `INSERT INTO "PAGO" ("facturaId","empresaId","sucursalId","usuarioId","metodoPago","monto","montoRecibido","fecha","estado","tipo","correlativoRecibo","createdAt")
       VALUES (${String(facturaId)},${String(ctx.empresaId)},${String(ctx.sucursalId)},${String(ctx.usuarioId)},'EFECTIVO',${monto}::numeric,${recibido},now(),'APLICADO','${tipo}',${String(correlativo)},now())`,
    );
  }

  async function contarPagosComoSuperusuario(): Promise<number> {
    return getHarnessDb().pago.count({ where: { facturaId } });
  }

  /** Run `fn` in its own tenant tx; return the thrown error (fails if nothing is thrown). */
  async function rechazada(fn: (tx: PrismaTx) => Promise<unknown>): Promise<unknown> {
    let error: unknown = null;
    let lanzo = false;
    try {
      await withTenantTransaction(ctx, fn);
    } catch (e) {
      lanzo = true;
      error = e;
    }
    expect(lanzo).toBe(true);
    return error;
  }

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
    correlativo = 0;
    facturaId = await crearFacturaVigente();
  });

  describe("violations are rejected, each in its own transaction (S5.1/S5.2)", () => {
    const casos: ReadonlyArray<readonly [string, string, string, "COBRO" | "REEMBOLSO"]> = [
      ["montoRecibido 117.99 below monto 118.00", "118.00", "117.99", "COBRO"],
      ["montoRecibido = 0", "118.00", "0", "COBRO"],
      ["negative montoRecibido", "118.00", "-5.00", "COBRO"],
      ["REEMBOLSO carrying montoRecibido >= monto (pins the tipo scope)", "50.00", "60.00", "REEMBOLSO"],
    ];

    it.each(casos)("raw insert: %s -> SQLSTATE 23514 on the named constraint, nothing written", async (_n, monto, recibido, tipo) => {
      const error = await rechazada((tx) => insertRaw(tx, monto, recibido, tipo));
      const d = diagnosticoPg(error);
      expect(d.sqlstate).toBe("23514");
      expect(d.texto).toContain(CONSTRAINT);
      // "writes nothing": verified in a SEPARATE transaction (and as superuser).
      const n = await withTenantTransaction(ctx, (tx) => tx.pago.count({ where: { facturaId } }));
      expect(n).toBe(0);
      expect(await contarPagosComoSuperusuario()).toBe(0);
    });

    it("Prisma client create (crearPagoEnTx) surfaces the violation with the constraint name, not 'any error'", async () => {
      const error = await rechazada((tx) =>
        crearPagoEnTx(tx, ctx, {
          facturaId, tipo: "COBRO", estado: "APLICADO", monto: "118.00", fecha: new Date(),
          correlativoRecibo: 1, idempotencyKey: null, autorizadoPor: null, referencia: null, montoRecibido: "117.99",
        }),
      );
      const d = diagnosticoPg(error);
      expect(d.sqlstate).toBe("23514");
      expect(d.texto).toContain(CONSTRAINT);
      expect(await contarPagosComoSuperusuario()).toBe(0);
    });

    it("raw insert surfaces as PrismaClientKnownRequestError P2010 wrapping the driver error 23514", async () => {
      const error = await rechazada((tx) => insertRaw(tx, "118.00", "117.99", "COBRO"));
      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      const e = error as Prisma.PrismaClientKnownRequestError;
      expect(e.code).toBe("P2010");
      const cause = (e.meta as { driverAdapterError: { cause: { originalCode: string; originalMessage: string } } }).driverAdapterError.cause;
      expect(cause.originalCode).toBe("23514");
      expect(cause.originalMessage).toContain(CONSTRAINT);
    });
  });

  describe("valid rows are accepted (S5.3)", () => {
    const casos: ReadonlyArray<readonly [string, string, string | null, "COBRO" | "REEMBOLSO"]> = [
      ["montoRecibido = monto", "118.00", "118.00", "COBRO"],
      ["montoRecibido > monto", "118.00", "200.00", "COBRO"],
      ["NULL montoRecibido on a COBRO", "118.00", null, "COBRO"],
      ["scale-2 boundary 0.01 / 0.01", "0.01", "0.01", "COBRO"],
      ["REEMBOLSO with NULL montoRecibido", "50.00", null, "REEMBOLSO"],
    ];

    it.each(casos)("%s", async (_n, monto, recibido, tipo) => {
      const filas = await withTenantTransaction(ctx, (tx) => insertRaw(tx, monto, recibido, tipo));
      expect(filas).toBe(1);
      const guardado = await getHarnessDb().pago.findFirstOrThrow({ where: { facturaId } });
      expect(guardado.monto.toFixed(2)).toBe(Number(monto).toFixed(2));
      expect(guardado.montoRecibido === null ? null : guardado.montoRecibido.toFixed(2)).toBe(
        recibido === null ? null : Number(recibido).toFixed(2),
      );
    });
  });

  it("pg_constraint: the CHECK exists, is validated and mentions tipo (S5.4)", async () => {
    const filas = await getHarnessDb().$queryRaw<{ convalidated: boolean; def: string; contype: string }[]>`
      SELECT c.convalidated, c.contype::text AS contype, pg_get_constraintdef(c.oid) AS def
      FROM pg_constraint c
      WHERE c.conrelid = 'public."PAGO"'::regclass AND c.conname = ${CONSTRAINT}`;
    expect(filas).toHaveLength(1);
    expect(filas[0]!.contype).toBe("c");
    expect(filas[0]!.convalidated).toBe(true);
    expect(filas[0]!.def).toContain("tipo");
    expect(filas[0]!.def).toContain("montoRecibido");
  });

  describe("error surfacing inside confirmarVenta (S5.6, accepted outcome)", () => {
    it("a violating PAGO write after a valid confirm aborts the whole tx: sale stays BORRADOR, NCF not consumed, no PAGO", async () => {
      // The app check (CAMBIO_INVALIDO) blocks a violating amount first, so the DB wall cannot be
      // reached through confirmarVenta's input. To exercise the second wall we run a valid confirm
      // and then a violating write in the SAME tenant transaction (what a future app bug would do).
      const db = getHarnessDb();
      const catA = (await db.categoria.findFirst({ where: { empresaId: ctx.empresaId } }))!.id;
      const prod = await crearProductoVenta({ empresaId: ctx.empresaId, categoriaId: catA, codigo: "CHK", precioVenta: "100.00", tasa: 18 });
      await fijarStock(ctx.sucursalId, prod.id, "50.000");
      await db.empresa.update({ where: { id: ctx.empresaId }, data: { facturaAutomatica: true } });
      await db.ncfSecuencia.create({
        data: {
          empresaId: ctx.empresaId, tipoNcf: "B02", rangoInicio: 500n, rangoFin: 1000n, secuenciaActual: 521n,
          vigenciaInicio: new Date("2000-01-01T00:00:00.000Z"), vigenciaFin: VIG_FIN, activa: true,
        },
      });
      const ventaId = await withTenantTransaction(ctx, async (tx) => {
        const r = await crearVenta(tx, ctx, {
          clienteId: null, fecha: new Date("2026-01-10T00:00:00.000Z"),
          lineas: [{ productoId: prod.id, cantidad: "1", precioUnitario: "100.00", descuento: { descuentoTipo: "PORCENTAJE", descuentoValor: "0.00" } }],
        });
        if (!r.ok) throw new Error(`crearVenta falló: ${r.code}`);
        return r.data.id;
      });

      let resultadoTipado: unknown = null;
      const error = await rechazada(async (tx) => {
        resultadoTipado = await confirmarVenta(tx, ctx, { id: ventaId, montoRecibido: "200.00" }, true);
        // violating write after the (valid) confirm, same transaction
        const facturaVenta = await tx.factura.findFirstOrThrow({ where: { ventaId }, select: { id: true } });
        await crearPagoEnTx(tx, ctx, {
          facturaId: facturaVenta.id, tipo: "COBRO", estado: "APLICADO", monto: "118.00", fecha: new Date(),
          correlativoRecibo: 999_001, idempotencyKey: null, autorizadoPor: null, referencia: null, montoRecibido: "117.99",
        });
      });
      // confirmarVenta itself returned a typed OK result: the Postgres text never lived in it.
      expect(JSON.stringify(resultadoTipado)).not.toContain(CONSTRAINT);
      expect(diagnosticoPg(error).sqlstate).toBe("23514");

      // Separate transaction: everything rolled back together.
      expect((await db.venta.findUnique({ where: { id: ventaId } }))?.estado).toBe("BORRADOR");
      expect((await db.ncfSecuencia.findUnique({ where: { empresaId_tipoNcf: { empresaId: ctx.empresaId, tipoNcf: "B02" } } }))?.secuenciaActual).toBe(521n);
      expect(await db.factura.count({ where: { ventaId } })).toBe(0);
      expect(await db.pago.count({ where: { empresaId: ctx.empresaId, factura: { ventaId } } })).toBe(0);
    });
  });
});
