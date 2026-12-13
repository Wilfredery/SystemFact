/**
 * Integration — CxC board SERVER-side pagination (R-C9, real Postgres, RLS on).
 *
 * Seeding runs on the trusted superuser harness client (bypasses RLS); the code
 * under test (`consultarSaldoCxcPaginado` → `consultarSaldoCxcTableroEnTx`
 * + `contarSaldoCxcEnTx`) runs through the app role inside
 * `withTenantTransaction`, so the RLS GUCs are in force exactly as in production.
 *
 * Pins the five R-C9 scenarios in one module:
 *   1. Default page — 70 VIGENTE outstanding invoices → 25 rows + filtered
 *      total 70 + typed metadata (page/pageSize/totalPages).
 *   2. Page-size clamp — 250 clamps to 100 rows at the DB (110-fixture set),
 *      and 0 normalizes to the default 25.
 *   3. Newest-emission-first ordering preserved — the page walk (pageSize 25,
 *      pages 1..N) concatenates to the EXACT sequence the canonical full
 *      aggregate produceza; identical at pageSize 100; no pages overlap or gap.
 *   4. PAGADA-boundary parity (risk #4) — the SQL outstanding predicate
 *      `cobrosAplicados < total` re-encodes ONLY the `clasificarEstadoPago`
 *      PAGADA threshold: applied = total =) excluded, applied = total − 0.01 =
 *      included, applied = 0 = included, applied > total = excluded, and a
 *      debit-note re-inflation (applied = total, saldo > 0 via a VIGENTE B03
 *      nota) stays EXCLUDED — the wrapper filters on the classifier threshold,
 *      never on `saldoPendiente`.
 *   5. ADR-017 serving invariant — the canonical full read
 *      (`consultarSaldoCxcEnTx`) is queried verbatim in test 3 as the
 *      order/serves-set reference; its byte-identity is guarded by the grep-diff
 *      check (task 2.7), not by a fixture here.
 */

import { Decimal } from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  consultarSaldoCxcEnTx,
} from "@/modules/cobros/infrastructure/saldo-cxc.repository";
import {
  consultarSaldoCxC,
  consultarSaldoCxcPaginado,
} from "@/modules/cobros/application/consultar-saldo-cxc";
import type {
  ConsultarSaldoCxcPaginaInput,
  SaldoCxCVista,
  SaldoCxCVistaPagina,
} from "@/modules/cobros/application/consultar-saldo-cxc";
import { VISTAS_TABLERO, type VistaTableroCxc } from "@/modules/cobros/domain/vista-tablero";
import { clasificarTableroCxc } from "@/modules/cobros/ui/board";
import { ESTADO_PAGO_DERIVADO } from "@/modules/cobros/domain/pago";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

let fixture: TenantFixture | null = null;
let ctx: TenantCtx;

function ctxA1(f: TenantFixture): TenantCtx {
  return {
    empresaId: f.empresaA.id,
    sucursalId: f.sucursalA1.id,
    usuarioId: f.usuarios.adminA.id,
    esAdmin: true,
  };
}

let reciboSeq = 0;
let ncfSeq = 0;

const BASE_FECHA = new Date("2026-09-01T00:00:00.000Z");

/** Create a CLIENTE (CREDITO) for the tenant; returns its id. */
async function crearCliente(nombre: string): Promise<number> {
  const db = getHarnessDb();
  const cliente = await db.cliente.create({
    data: {
      empresaId: ctx.empresaId,
      nombre,
      telefono: "0",
      direccion: "x",
      tipoCliente: "CREDITO",
      creditoHabilitado: true,
      limiteCredito: new Prisma.Decimal("20000.00"),
      plazoCreditoDias: 30,
    },
    select: { id: true },
  });
  return cliente.id;
}

/**
 * Create a VIGENTE FACTURA with a unique minute-staggered emission instant,
 * or an explicit `fechaEmision` when the caller needs a specific instant
 * (same-day tests inject the SAME `now` the domain clock resolves against).
 */
async function crearFactura(
  clienteId: number,
  total: string,
  minutos?: number,
  fechaEmision?: Date,
): Promise<number> {
  const db = getHarnessDb();
  ncfSeq += 1;
  const f = await db.factura.create({
    data: {
      empresaId: ctx.empresaId,
      sucursalId: ctx.sucursalId,
      clienteId,
      usuarioId: ctx.usuarioId,
      tipoNcf: "B01",
      ncf: `B01${String(ncfSeq).padStart(10, "0")}`,
      correlativoInterno: `FAC-${ncfSeq}`,
      estado: "VIGENTE",
      subtotalGravado: new Prisma.Decimal(total),
      itbis: new Prisma.Decimal("0.00"),
      subtotalExento: new Prisma.Decimal("0.00"),
      descuento: new Prisma.Decimal("0.00"),
      total: new Prisma.Decimal(total),
      // Distinct instants make `fechaEmision DESC` a TOTAL order: higher id =
      // newer emission, so id DESC and fechaEmision DESC agree row-for-row.
      // An explicit `fechaEmision` (same-day test) replaces the staggered base.
      fechaEmision:
        fechaEmision ?? new Date(BASE_FECHA.getTime() + (minutos ?? 0) * 60_000),
    },
    select: { id: true },
  });
  return f.id;
}

/** Seed `n` VIGENTE invoices with zero applied cobros (all outstanding). */
async function crearOutstanding(clienteId: number, n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    await crearFactura(clienteId, "5000.00", i);
  }
}

/** Create a Pago (COBRO/APLICADO) for the given monto (single unique receipt). */
async function crearCobro(facturaId: number, monto: string): Promise<void> {
  const db = getHarnessDb();
  reciboSeq += 1;
  await db.pago.create({
    data: {
      facturaId,
      empresaId: ctx.empresaId,
      sucursalId: ctx.sucursalId,
      usuarioId: ctx.usuarioId,
      metodoPago: "EFECTIVO",
      monto: new Prisma.Decimal(monto),
      fecha: new Date("2026-09-05T12:00:00.000Z"),
      estado: "APLICADO",
      tipo: "COBRO",
      correlativoRecibo: reciboSeq,
    },
  });
}

/** Create a VIGENTE nota-de-débito (B03) against the given invoice. */
async function crearNotaDebito(
  clienteId: number,
  facturaId: number,
  monto: string,
): Promise<void> {
  const db = getHarnessDb();
  ncfSeq += 1;
  await db.notaDebito.create({
    data: {
      facturaOriginalId: facturaId,
      empresaId: ctx.empresaId,
      sucursalId: ctx.sucursalId,
      clienteId,
      usuarioId: ctx.usuarioId,
      ncf: `B03${String(ncfSeq).padStart(10, "0")}`,
      estado: "VIGENTE",
      motivo: "ajuste",
      monto: new Prisma.Decimal(monto),
      itbis: new Prisma.Decimal("0.00"),
      fechaEmision: new Date("2026-09-06T12:00:00.000Z"),
    },
  });
}

/** Read the PAGED board through the application use case. */
async function leerPagina(input: {
  page?: number;
  pageSize?: number;
}): Promise<{
  readonly filas: ReadonlyArray<{ facturaId: number; estadoPago: string }>;
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
}> {
  return withTenantTransaction(ctx, async (tx) => {
    const result = await consultarSaldoCxcPaginado(tx, ctx, input);
    if (!result.ok) throw new Error(result.message);
    return result.data;
  });
}

describe("CxC board server-side pagination (real DB, RLS on, R-C9)", () => {
  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = ctxA1(fixture);
    reciboSeq = 0;
    ncfSeq = 0;
  });

  it("default page: 70 VIGENTE outstanding → 25 rows + filtered total 70 + typed metadata", async () => {
    const clienteId = await crearCliente("Tablero Masivo");
    await crearOutstanding(clienteId, 70);

    const data = await leerPagina({ page: 1 });

    // Typed metadata (page boundaries computed server-side).
    expect(data.page).toBe(1);
    expect(data.pageSize).toBe(25);
    expect(data.total).toBe(70);
    expect(data.totalPages).toBe(3);
    // Exactly one page of invoice data returned.
    expect(data.filas).toHaveLength(25);
    // Newest emission first: the minute-staggered seeds make ids 70..46 the top.
    expect(data.filas[0]!.facturaId).toBe(70);
    expect(data.filas[24]!.facturaId).toBe(46);
  });

  it("page-size clamp: 250 → 100 rows from the DB and 0 → default 25", async () => {
    const clienteId = await crearCliente("Tablero Clamps");
    // 110 rows so the 100-cap actually caps the RESULT, not only the metadata.
    await crearOutstanding(clienteId, 110);

    const alta = await leerPagina({ page: 1, pageSize: 250 });
    expect(alta.pageSize).toBe(100);
    expect(alta.filas).toHaveLength(100);
    expect(alta.total).toBe(110);
    expect(alta.totalPages).toBe(2);

    const cero = await leerPagina({ page: 1, pageSize: 0 });
    expect(cero.pageSize).toBe(25);
    expect(cero.filas).toHaveLength(25);
  });

  it("order-pin page walk: pages 1..N at pageSize 25 reproduce the canonical order, identical at pageSize 100, no overlap/gap", async () => {
    const clienteId = await crearCliente("Tablero Orden");
    await crearOutstanding(clienteId, 70);

    const walk25: number[] = [];
    for (let page = 1; page <= 3; page += 1) {
      const data = await leerPagina({ page, pageSize: 25 });
      walk25.push(...data.filas.map((f) => f.facturaId));
    }
    // Sequences identical — unique ids, newest first, no overlap and no gap.
    expect(walk25).toHaveLength(70);
    expect(new Set(walk25).size).toBe(70);
    expect([...walk25].sort((a, b) => b - a)).toEqual(walk25);

    // The whole set in one pageSize-100 read: the SAME sequence.
    const toda = await leerPagina({ page: 1, pageSize: 100 });
    expect([...toda.filas.map((f) => f.facturaId)]).toEqual(walk25);
    expect(toda.totalPages).toBe(1);

    // Order/serving-set parity with the CANONICAL full aggregate (ADR-017
    // serving invariant: the page cut never changed the canonical query).
    const canonico = await withTenantTransaction(ctx, (tx) =>
      consultarSaldoCxcEnTx(tx, ctx),
    );
    const canonicoOutstanding = canonico
      .filter(
        (f) => new Decimal(f.cobrosAplicados).lt(new Decimal(f.total)),
      )
      .map((f) => f.facturaId);
    expect(canonicoOutstanding).toEqual(walk25);
  });

  it("PAGADA-boundary parity: the SQL predicate re-encodes ONLY the classifier's applied<total threshold", async () => {
    const clienteId = await crearCliente("Tablero Frontera");
    // Two plainly-outstanding invoices anchor the served set.
    const base1 = await crearFactura(clienteId, "10000.00", 10);
    const base2 = await crearFactura(clienteId, "10000.00", 11);

    // applied = total → PAGADA → excluded.
    const pagada = await crearFactura(clienteId, "10000.00", 20);
    await crearCobro(pagada, "10000.00");

    // applied = total − 0.01 → PARCIAL → included.
    const casi = await crearFactura(clienteId, "10000.00", 21);
    await crearCobro(casi, "9999.99");

    // applied = 0 → PENDIENTE → included.
    const pendiente = base2;

    // applied > total (cobros > total, direct-seed fixture) → classifier
    // PAGADA (`applied ≥ total`) → excluded.
    const exceso = await crearFactura(clienteId, "10000.00", 30);
    await crearCobro(exceso, "12000.00");

    // Debit-note re-inflation: applied = total but a VIGENTE B03 nota leaves
    // saldoPendiente > 0 — the wrapper is applied-vs-total, NOT saldo-based.
    const rei = await crearFactura(clienteId, "10000.00", 31);
    await crearCobro(rei, "10000.00");
    await crearNotaDebito(clienteId, rei, "5000.00");

    const data = await leerPagina({ page: 1 });

    const ids = data.filas.map((f) => f.facturaId);
    // Included: applied < total (0 and total − 0.01).
    expect(ids).toContain(base1);
    expect(ids).toContain(pendiente);
    expect(ids).toContain(casi);
    // Excluded: the classifier's PAGADA threshold — applied ≥ total, in
    // either flavor (over-collection raw or debit-note re-inflation).
    expect(ids).not.toContain(pagada);
    expect(ids).not.toContain(exceso);
    expect(ids).not.toContain(rei);

    // Metadata counts ONLY the outstanding filtered set.
    expect(data.total).toBe(3);
    expect(data.totalPages).toBe(1);

    // Parity invariant: no served row classifies as PAGADA — the SQL threshold
    // and the pure classifier can never disagree within a page.
    expect(
      data.filas.every((f) => f.estadoPago !== ESTADO_PAGO_DERIVADO.PAGADA),
    ).toBe(true);
  });

  it("same-day zero-payment invoice is served on the board page and in the canonical read as PENDIENTE, not in mora", async () => {
    // ONE instant for the fixture AND the domain clock: the same-day row is
    // emitted at `now` and both reads resolve their Santo-Domingo mora/date
    // against the SAME `now`, so a midnight boundary can never split them.
    const now = new Date();
    const clienteId = await crearCliente("Tablero Mismo Dia");
    // One older outstanding invoice anchors ordering: the same-day row must
    // still be the NEWEST (first in `fechaEmision DESC`) so ordering cannot
    // hide it.
    await crearFactura(clienteId, "5000.00", 0);
    const hoyId = await crearFactura(clienteId, "5000.00", undefined, now);

    // Board page (R-C9) through the public application surface.
    const pagina = await withTenantTransaction(ctx, async (tx) => {
      const result = await consultarSaldoCxcPaginado(tx, ctx, { page: 1, now });
      if (!result.ok) throw new Error(result.message);
      return result.data;
    });

    // The same-day invoice is the newest row and IS served on page 1.
    expect(pagina.filas[0]!.facturaId).toBe(hoyId);
    // Filtered total counts BOTH outstanding rows, same-day included.
    expect(pagina.total).toBe(2);

    const fila = pagina.filas.find((f) => f.facturaId === hoyId);
    expect(fila).toBeDefined();
    expect(fila!.estadoPago).toBe(ESTADO_PAGO_DERIVADO.PENDIENTE);
    expect(fila!.enMora).toBe(false);

    // Canonical full read (R-B1) serves the same row with identical facts.
    const canonico = await withTenantTransaction(ctx, async (tx) => {
      const result = await consultarSaldoCxC(tx, ctx, { now });
      if (!result.ok) throw new Error(result.message);
      return result.data;
    });
    const canonica = canonico.find((f) => f.facturaId === hoyId);
    expect(canonica).toBeDefined();
    expect(canonica!.estadoPago).toBe(ESTADO_PAGO_DERIVADO.PENDIENTE);
    expect(canonica!.enMora).toBe(false);
  });
});

/**
 * cobros-bucket-filter (S2/S3/S6) — the SQL bucket fragments against the pure
 * classifier, on a REAL Postgres with RLS on.
 *
 * This is the suite Tests item 3 promised: the unit suites can only pin fragment
 * SHAPE (`diasVencidoSql`/`plazoClienteSql` need a database), so the semantic
 * parity lives here — the SQL selection, the SQL counts and `clasificarTableroCxc`
 * must agree row-for-row over the BOARD SERVED SET.
 *
 * The seeded board uses ONE credit term (30 SD days, the fixture's CLIENTE default)
 * so the SQL mora fragment and the pure `enMora` derivation resolve the same due
 * date against the SAME injected `now`. Two clients make a search by NAME
 * deterministic (the LIKE also matches invoice numbers, which are small here).
 */
const AHORA_TABLERO = new Date("2026-12-01T15:00:00.000Z");

/** Create a VIGENTE nota-de-crédito (B04) against the given invoice. */
async function crearNotaCredito(
  clienteId: number,
  facturaId: number,
  monto: string,
): Promise<void> {
  const db = getHarnessDb();
  ncfSeq += 1;
  await db.notaCredito.create({
    data: {
      facturaOriginalId: facturaId,
      empresaId: ctx.empresaId,
      sucursalId: ctx.sucursalId,
      clienteId,
      usuarioId: ctx.usuarioId,
      ncf: `B04${String(ncfSeq).padStart(10, "0")}`,
      estado: "VIGENTE",
      motivo: "devolucion total",
      monto: new Prisma.Decimal(monto),
      itbis: new Prisma.Decimal("0.00"),
      fechaEmision: new Date("2026-11-27T12:00:00.000Z"),
    },
  });
}

/** The seeded board: every id the bucket assertions reference by name. */
interface TableroBuckets {
  /** Overdue AND outstanding — served in EN_MORA (4). */
  readonly mora: readonly number[];
  /** Not overdue with cobros applied — served in PARCIAL (2). */
  readonly parcial: readonly number[];
  /** Not overdue with no cobros applied — served in PENDIENTE (3). */
  readonly pendiente: readonly number[];
  /** Seeded but NOT served: PAGADA rows and the zero-total invoice. */
  readonly excluidas: readonly number[];
  readonly moraPagada: number;
  readonly aplicadoTotal: number;
  readonly aplicadoCasi: number;
  readonly aplicadoCero: number;
  readonly ncSatisfecha: number;
  readonly ncNegativa: number;
  readonly ceroTotal: number;
  readonly clienteAlDia: number;
  /** Every served id (mora + parcial + pendiente), NEWEST first. */
  readonly servidasDesc: readonly number[];
}

/**
 * Seed the bucket board. Rows are created in CHRONOLOGICAL order so the invoice
 * ids ascend with `fechaEmision`, which makes `fechaEmision DESC, facturaId DESC`
 * exactly ids-descending and the page-walk assertions unambiguous.
 *
 * Dates are absolute against {@link AHORA_TABLERO} with the fixture's 30-day term:
 * the mora rows are 50–77 SD days past their due date, the al-día rows are still
 * days AWAY from theirs (never "due today", which a midnight boundary could flip).
 */
async function sembrarTablero(): Promise<TableroBuckets> {
  const morosos = await crearCliente("Bucket Morosos");
  const alDia = await crearCliente("Bucket Al Dia");

  // --- EN MORA: overdue AND outstanding --------------------------------
  const m1 = await crearFactura(morosos, "1000.00", undefined, new Date("2026-09-15T12:00:00.000Z"));
  const m2 = await crearFactura(morosos, "1000.00", undefined, new Date("2026-09-20T12:00:00.000Z"));
  await crearCobro(m2, "400.00"); // parcial POR ESTADO, mora wins the bucket (S6)
  const m3 = await crearFactura(morosos, "2000.00", undefined, new Date("2026-09-25T12:00:00.000Z"));
  const m4 = await crearFactura(morosos, "1000.00", undefined, new Date("2026-10-05T12:00:00.000Z"));
  // Overdue but SETTLED (applied = total) → PAGADA → never in any bucket.
  const moraPagada = await crearFactura(morosos, "1000.00", undefined, new Date("2026-10-10T12:00:00.000Z"));
  await crearCobro(moraPagada, "1000.00");

  // --- PENDIENTE / PARCIAL: not overdue --------------------------------
  // Boundary aplicado = 0 → PENDIENTE.
  const aplicadoCero = await crearFactura(alDia, "1000.00", undefined, new Date("2026-11-20T12:00:00.000Z"));
  // NC-negative: saldoPendiente < 0 with cobrosAplicados = 0 → still served, PENDIENTE.
  const ncNegativa = await crearFactura(alDia, "1000.00", undefined, new Date("2026-11-21T12:00:00.000Z"));
  await crearNotaCredito(alDia, ncNegativa, "1500.00");
  // NC-satisfied: saldoPendiente = 0 with cobrosAplicados = 0 → served, PENDIENTE.
  const ncSatisfecha = await crearFactura(alDia, "1000.00", undefined, new Date("2026-11-22T12:00:00.000Z"));
  await crearNotaCredito(alDia, ncSatisfecha, "1000.00");
  // Boundary aplicado = total − 0.01 → PARCIAL.
  const aplicadoCasi = await crearFactura(alDia, "1000.00", undefined, new Date("2026-11-23T12:00:00.000Z"));
  await crearCobro(aplicadoCasi, "999.99");
  const p2 = await crearFactura(alDia, "1000.00", undefined, new Date("2026-11-24T12:00:00.000Z"));
  await crearCobro(p2, "400.00");
  // Boundary aplicado = total → PAGADA → excluded.
  const aplicadoTotal = await crearFactura(alDia, "1000.00", undefined, new Date("2026-11-25T12:00:00.000Z"));
  await crearCobro(aplicadoTotal, "1000.00");
  // Zero-total invoice: `0 < 0` is false → excluded from the page AND the chips.
  const ceroTotal = await crearFactura(alDia, "0.00", undefined, new Date("2026-11-26T12:00:00.000Z"));

  const mora = [m1, m2, m3, m4] as const;
  const parcial = [aplicadoCasi, p2] as const;
  const pendiente = [aplicadoCero, ncNegativa, ncSatisfecha] as const;

  return {
    mora,
    parcial,
    pendiente,
    excluidas: [moraPagada, aplicadoTotal, ceroTotal],
    moraPagada,
    aplicadoTotal,
    aplicadoCasi,
    aplicadoCero,
    ncSatisfecha,
    ncNegativa,
    ceroTotal,
    clienteAlDia: alDia,
    // Creation order ascends with the emission date, so newest-first is ids-descending.
    servidasDesc: [...mora, ...parcial, ...pendiente].sort((a, b) => b - a),
  };
}

/** Read ONE vista page through the public application surface, with a FIXED clock. */
async function leerVista(
  vista: VistaTableroCxc,
  extra: Omit<ConsultarSaldoCxcPaginaInput, "vista" | "now"> = {},
): Promise<SaldoCxCVistaPagina> {
  return withTenantTransaction(ctx, async (tx) => {
    const result = await consultarSaldoCxcPaginado(tx, ctx, {
      now: AHORA_TABLERO,
      vista,
      pageSize: 100,
      ...extra,
    });
    if (!result.ok) throw new Error(result.message);
    return result.data;
  });
}

/** The FULL canonical read with the same fixed clock (derived facts included). */
async function leerCanonicoDerivado(): Promise<readonly SaldoCxCVista[]> {
  return withTenantTransaction(ctx, async (tx) => {
    const result = await consultarSaldoCxC(tx, ctx, { now: AHORA_TABLERO });
    if (!result.ok) throw new Error(result.message);
    return result.data;
  });
}

/** The BOARD SERVED SET: `aplicado < total` — the SQL outstanding predicate, mirrored. */
function esServida(fila: { readonly cobrosAplicados: string; readonly total: string }): boolean {
  return new Decimal(fila.cobrosAplicados).lt(new Decimal(fila.total));
}

/** The EXACT ids each vista must serve, newest first (the seeded board). */
function idsEsperados(
  buckets: TableroBuckets,
  vista: VistaTableroCxc,
): readonly number[] {
  const porVista: Record<VistaTableroCxc, readonly number[]> = {
    TODAS: buckets.servidasDesc,
    EN_MORA: buckets.mora,
    PARCIAL: buckets.parcial,
    PENDIENTE: buckets.pendiente,
  };
  return [...porVista[vista]].sort((a, b) => b - a);
}

describe("CxC board bucket filter — SQL/TS parity (real DB, RLS on, cobros-bucket-filter S6)", () => {
  let ids: TableroBuckets;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = ctxA1(fixture);
    reciboSeq = 0;
    ncfSeq = 0;
    ids = await sembrarTablero();
  });

  it("each vista serves EXACTLY its bucket — row-for-row, and never the whole board", async () => {
    const todasP = await leerVista("TODAS");
    const todasIds = todasP.filas.map((f) => f.facturaId);
    expect(todasIds).toEqual(ids.servidasDesc);

    const esperadas: Record<VistaTableroCxc, readonly number[]> = {
      TODAS: ids.servidasDesc,
      EN_MORA: ids.mora,
      PARCIAL: ids.parcial,
      PENDIENTE: ids.pendiente,
    };
    const enMoraIds = new Set<number>();

    for (const vista of VISTAS_TABLERO) {
      const pagina = await leerVista(vista);
      const servidas = pagina.filas.map((f) => f.facturaId);

      // The EXACT bucket set, newest first (ordering never changes with the vista).
      expect(servidas).toEqual(idsEsperados(ids, vista));
      expect(pagina.total).toBe(esperadas[vista].length);
      // NON-VACUITY: a bucket is a STRICT narrowing of the board, so a filter that
      // silently degraded to TRUE would fail here.
      if (vista !== "TODAS") {
        expect(servidas.length).toBeLessThan(todasIds.length);
        expect(servidas).not.toEqual(todasIds);
      }

      // Row-level parity: every served row's own DERIVED facts agree with the bucket.
      for (const fila of pagina.filas) {
        if (vista === "EN_MORA") expect(fila.enMora).toBe(true);
        if (vista === "PARCIAL") {
          expect(fila.enMora).toBe(false);
          expect(fila.estadoPago).toBe(ESTADO_PAGO_DERIVADO.PARCIAL);
        }
        if (vista === "PENDIENTE") {
          expect(fila.enMora).toBe(false);
          expect(fila.estadoPago).toBe(ESTADO_PAGO_DERIVADO.PENDIENTE);
        }
        if (vista === "EN_MORA") enMoraIds.add(fila.facturaId);
      }
    }

    // The buckets are DISJOINT and their union is the served board.
    const parcialIds = new Set((await leerVista("PARCIAL")).filas.map((f) => f.facturaId));
    const pendienteIds = new Set((await leerVista("PENDIENTE")).filas.map((f) => f.facturaId));
    for (const id of parcialIds) expect(enMoraIds.has(id)).toBe(false);
    for (const id of pendienteIds) {
      expect(enMoraIds.has(id)).toBe(false);
      expect(parcialIds.has(id)).toBe(false);
    }
    expect(enMoraIds.size + parcialIds.size + pendienteIds.size).toBe(todasIds.length);
  });

  it("contadores match clasificarTableroCxc over the BOARD SERVED SET (never the raw canonical set)", async () => {
    const pagina = await leerVista("TODAS");
    const canonico = await leerCanonicoDerivado();

    // The TS reference: the canonical rows narrowed by the SAME served-set
    // predicate the SQL applies (`aplicado < total`), then classified purely.
    const servidas = canonico.filter(esServida);
    const ts = clasificarTableroCxc(servidas);

    expect(pagina.contadores).toEqual({
      enMora: ts.enMora.length,
      parcial: ts.parcial.length,
      pendiente: ts.pendiente.length,
      todas: servidas.length,
    });
    // ...and they are the seeded buckets, not an accidental agreement.
    expect(pagina.contadores).toEqual({ enMora: 4, parcial: 2, pendiente: 3, todas: 9 });

    // The served-set filter is LOAD-BEARING: the raw classifier over the WHOLE
    // canonical set would also keep the zero-total invoice (`aplicado <= 0` is
    // PENDIENTE), which the SQL correctly excludes (JD-A-011).
    const sinFiltro = clasificarTableroCxc(canonico);
    expect(sinFiltro.pendiente.length).toBeGreaterThan(ts.pendiente.length);
    expect(sinFiltro.pendiente.map((f) => f.facturaId)).toContain(ids.ceroTotal);
    expect(servidas.map((f) => f.facturaId)).not.toContain(ids.ceroTotal);
  });

  it("partition invariant: enMora + parciales + pendientesAlDia === pendientes", async () => {
    for (const busqueda of [undefined, "al dia"]) {
      const pagina = await leerVista("TODAS", busqueda === undefined ? {} : { busqueda });
      const c = pagina.contadores;
      // The four chips partition the served set exactly — no row counted twice,
      // none lost (the counts come from ONE statement, so this is also a
      // self-consistency check of the FILTER columns).
      expect(c.enMora + c.parcial + c.pendiente).toBe(c.todas);
      expect(c.todas).toBe(pagina.total);
      // ...and the per-bucket totals agree with the partition halves.
      expect(await leerVista("PARCIAL", busqueda === undefined ? {} : { busqueda })).toMatchObject({
        total: c.parcial,
      });
      expect(await leerVista("PENDIENTE", busqueda === undefined ? {} : { busqueda })).toMatchObject({
        total: c.pendiente,
      });
      expect(await leerVista("EN_MORA", busqueda === undefined ? {} : { busqueda })).toMatchObject({
        total: c.enMora,
      });
    }
  });

  it("page walk with AND without a vista keeps `fechaEmision DESC, facturaId DESC` (no overlap, no gap)", async () => {
    for (const vista of VISTAS_TABLERO) {
      const completa = await leerVista(vista);
      const esperado = completa.filas.map((f) => f.facturaId);
      // The walk must reproduce the BUCKET's set, not merely the board's.
      expect(esperado).toEqual(idsEsperados(ids, vista));
      const paginas = Math.max(1, Math.ceil(esperado.length / 2));

      const walk: number[] = [];
      for (let page = 1; page <= paginas; page += 1) {
        const data = await leerVista(vista, { page, pageSize: 2 });
        expect(data.totalPages).toBe(paginas);
        walk.push(...data.filas.map((f) => f.facturaId));
      }

      // The paged walk reproduces the single-read sequence EXACTLY.
      expect(walk).toEqual(esperado);
      // Unique ids: no page overlaps its neighbour and none is skipped.
      expect(new Set(walk).size).toBe(esperado.length);
      // The pinned order itself: ids descend with `fechaEmision DESC, id DESC`.
      expect(walk).toEqual([...walk].sort((a, b) => b - a));
    }
  });

  it("busqueda AND vista compose, and the chip counts stay search-scoped (S3)", async () => {
    // "Al Dia" is one client's NAME: the LIKE narrows to that client only.
    const todas = await leerVista("TODAS", { busqueda: "al dia" });
    expect(todas.filas.map((f) => f.facturaId)).toEqual(
      [...ids.parcial, ...ids.pendiente].sort((a, b) => b - a),
    );
    // Search-scoped counters: no mora row of the OTHER client is counted.
    expect(todas.contadores).toEqual({ enMora: 0, parcial: 2, pendiente: 3, todas: 5 });

    // The vista narrows the ALREADY narrowed set (both predicates ANDed).
    const parcial = await leerVista("PARCIAL", { busqueda: "al dia" });
    expect(parcial.filas.map((f) => f.facturaId).sort((a, b) => a - b)).toEqual(
      [...ids.parcial].sort((a, b) => a - b),
    );
    expect(parcial.total).toBe(2);

    // A bucket the search empties serves an EMPTY, honest page (no fallback to all).
    const mora = await leerVista("EN_MORA", { busqueda: "al dia" });
    expect(mora.filas).toHaveLength(0);
    expect(mora.total).toBe(0);
    expect(mora.totalPages).toBe(0);
    // ...while the mora chip still reports the mora count of the SEARCH (0 here).
    expect(mora.contadores.enMora).toBe(0);

    // The other client's mora rows are untouched by that search.
    const otros = await leerVista("EN_MORA", { busqueda: "morosos" });
    expect(otros.filas.map((f) => f.facturaId).sort((a, b) => a - b)).toEqual(
      [...ids.mora].sort((a, b) => a - b),
    );
  });

  it("boundaries: aplicado = total / total − 0.01 / 0, NC-satisfied, NC-negative, zero total", async () => {
    const todas = await leerVista("TODAS");
    const servidas = new Set(todas.filas.map((f) => f.facturaId));
    const porId = new Map(todas.filas.map((f) => [f.facturaId, f]));

    // aplicado = total → PAGADA → excluded from the page AND from every chip.
    expect(servidas.has(ids.aplicadoTotal)).toBe(false);
    // ...including an OVERDUE-but-settled invoice (the outstanding predicate is
    // ANDed with the vista fragment, so EN_MORA cannot resurrect it).
    expect(servidas.has(ids.moraPagada)).toBe(false);
    expect((await leerVista("EN_MORA")).filas.map((f) => f.facturaId)).not.toContain(
      ids.moraPagada,
    );

    // aplicado = total − 0.01 → PARCIAL and served.
    expect(porId.get(ids.aplicadoCasi)?.estadoPago).toBe(ESTADO_PAGO_DERIVADO.PARCIAL);
    const parcial = (await leerVista("PARCIAL")).filas.map((f) => f.facturaId);
    expect(parcial).toContain(ids.aplicadoCasi);
    // ...and ONLY in that bucket: the boundaries live in the split, not just in
    // the outstanding predicate.
    expect((await leerVista("EN_MORA")).filas.map((f) => f.facturaId)).not.toContain(
      ids.aplicadoCasi,
    );
    expect((await leerVista("PENDIENTE")).filas.map((f) => f.facturaId)).not.toContain(
      ids.aplicadoCasi,
    );

    // aplicado = 0 → PENDIENTE and served.
    expect(porId.get(ids.aplicadoCero)?.estadoPago).toBe(ESTADO_PAGO_DERIVADO.PENDIENTE);
    const pendienteIds = (await leerVista("PENDIENTE")).filas.map((f) => f.facturaId);
    expect(pendienteIds).toContain(ids.aplicadoCero);
    expect((await leerVista("PARCIAL")).filas.map((f) => f.facturaId)).not.toContain(
      ids.aplicadoCero,
    );

    // NC-satisfied (saldoPendiente = 0, aplicado = 0): SERVED and PENDIENTE both
    // sides — the board filters on applied-vs-total, never on the balance.
    const satisfecha = porId.get(ids.ncSatisfecha);
    expect(satisfecha).toBeDefined();
    expect(new Decimal(satisfecha!.saldoPendiente).lte(0)).toBe(true);
    expect(satisfecha!.estadoPago).toBe(ESTADO_PAGO_DERIVADO.PENDIENTE);
    expect(pendienteIds).toContain(ids.ncSatisfecha);

    // NC-negative (saldoPendiente < 0, aplicado = 0): same verdict on both sides.
    const negativa = porId.get(ids.ncNegativa);
    expect(negativa).toBeDefined();
    expect(new Decimal(negativa!.saldoPendiente).lt(0)).toBe(true);
    expect(negativa!.estadoPago).toBe(ESTADO_PAGO_DERIVADO.PENDIENTE);
    expect(pendienteIds).toContain(ids.ncNegativa);

    // Zero-total invoice: EXCLUDED from the page and from every chip.
    expect(servidas.has(ids.ceroTotal)).toBe(false);
    for (const vista of VISTAS_TABLERO) {
      const pagina = await leerVista(vista);
      expect(pagina.filas.map((f) => f.facturaId)).not.toContain(ids.ceroTotal);
    }
    expect(todas.contadores.todas).toBe(9);
  });

  it("total/totalPages are BUCKET-scoped, so a bucket never advertises an empty page", async () => {
    const casos: ReadonlyArray<readonly [VistaTableroCxc, number]> = [
      ["TODAS", 9],
      ["EN_MORA", 4],
      ["PARCIAL", 2],
      ["PENDIENTE", 3],
    ];

    for (const [vista, totalEsperado] of casos) {
      const pagina = await leerVista(vista, { pageSize: 2 });
      const paginas = Math.ceil(totalEsperado / 2);
      expect(pagina.total).toBe(totalEsperado);
      expect(pagina.totalPages).toBe(paginas);

      // The LAST advertised page really serves rows: the page count is the
      // BUCKET's, not the unfiltered board's (which would be 5 pages for every
      // vista and hand out empty pages).
      const ultima = await leerVista(vista, { page: paginas, pageSize: 2 });
      expect(ultima.filas.length).toBeGreaterThan(0);
      expect(ultima.page).toBe(paginas);

      // Asking precisely ONE page past the bucket's end yields nothing — proof the
      // metadata matches the data.
      const fuera = await leerVista(vista, { page: paginas + 1, pageSize: 2 });
      expect(fuera.filas).toHaveLength(0);
    }
  });
});
