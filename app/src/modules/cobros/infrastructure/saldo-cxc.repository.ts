/**
 * Cobros infrastructure — canonical derived CxC balance aggregate (R-B1, ADR-017).
 *
 * The single grouped SQL source of truth for every receivable view (board, aging,
 * mora and — in fase-6 PR-3 — the credit gate). It is NOT materialized and there
 * is NO cache: re-running it always reflects any committed payment immediately
 * (spec: "Never stale after a new payment"). `consultarSaldoCxC` (application,
 * PR-2) is the only consumer; nothing else queries these tables for a balance.
 *
 * Pending balance per invoice is
 *   FACTURA.total
 *     − Σ PAGO.monto            (tipo=COBRO AND estado=APLICADO)
 *     + Σ PAGO.monto            (tipo=REEMBOLSO AND estado IN REGISTRADO/APLICADO)
 *     − Σ VIGENTE nota-de-crédito (monto + itbis)
 *     + Σ VIGENTE nota-de-débito (monto + itbis)   (empty in V1; B03 deferred)
 * counting ONLY FACTURA.estado='VIGENTE'. It is ONE aggregate statement — the
 * per-invoice sums are pre-aggregated sub-joins, so there is no query-per-invoice
 * N+1 (AGENTS.md "No N+1", "Reports/KPIs via SQL aggregation").
 *
 * Multi-tenancy: the statement pins FACTURA by `empresaId` AND runs inside the
 * caller's `withTenantTransaction`, so the RLS GUCs are also in force (defense in
 * depth — AGENTS.md "Multi-tenancy ALWAYS"). The SQL scopes by `empresaId` only
 * — a customer owes the empresa, not a branch — but ROW VISIBILITY is bounded by
 * the FACTURA/PAGO/NOTA_* RLS policies to the ACTING branch unless the caller
 * runs the read under the company-wide widen (`conSucursalAmpliadaEnTx`). Who
 * widens today (v0.72.0): reportes cxc-aging + dashboard (role-pinned), cliente
 * desactivar/anonimizar probes, and the cobros credit gate (`credit-port.ts`).
 * Who stays branch-bounded (acting GUC): the cobros CxC board
 * (`consultar-saldo-cxc.ts`) and venta's invoice-print saldo
 * (`consultar-factura-impresion.ts`) — changing their visibility is an owner
 * decision, not a silent one. Money is cast to text so `Decimal(12,2)` strings
 * cross the boundary without a JS float (AGENTS.md "Money = Decimal").
 */

import { Prisma } from "@/generated/prisma/client";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { SaldoCxcFila } from "../domain/pago";
import type { VistaTableroCxc } from "../domain/vista-tablero";
import {
  limitePaginaSql,
  type Paginacion,
} from "@/modules/reportes/infrastructure/operacional-repository";
import { calcularOffset } from "@/shared/domain/pagination";
import type {
  FilaCxcAbierta,
  ResumenAging,
} from "@/modules/reportes/domain/aging";

/**
 * The quoted SQL aliases below (`AS "facturaId"` …) make Postgres preserve the
 * camelCase column names, so `$queryRaw` returns keys identical to the
 * `SaldoCxcFila` field names. Prisma maps the `::int` ids to JS numbers, the
 * `::text` money to strings, and the `timestamptz` to a `Date` — exactly the
 * interface shape, so the rows are returned verbatim with no field remap.
 */

/**
 * Runs the canonical aggregate for one tenant and returns one row per VIGENTE
 * invoice, newest emission first. Empty array when the tenant has no VIGENTE
 * invoices (never `null`). The pure classifier/mora rules are applied by the
 * caller — this repository only produces the summed facts.
 */
export async function consultarSaldoCxcEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<SaldoCxcFila[]> {
  const rows = await tx.$queryRaw<SaldoCxcFila[]>`
    SELECT
      f."id"::int                                                        AS "facturaId",
      f."clienteId"::int                                                 AS "clienteId",
      f."total"::numeric(12, 2)::text                                    AS "total",
      COALESCE(p."cobros", 0)::numeric(12, 2)::text                       AS "cobrosAplicados",
      COALESCE(nc."valor", 0)::numeric(12, 2)::text                       AS "ajustesCredito",
      COALESCE(nd."valor", 0)::numeric(12, 2)::text                       AS "ajustesDebito",
      (
        f."total"
        - COALESCE(p."cobros", 0)
        + COALESCE(r."reembolsos", 0)
        - COALESCE(nc."valor", 0)
        + COALESCE(nd."valor", 0)
      )::numeric(12, 2)::text                                             AS "saldoPendiente",
      f."fechaEmision"                                                    AS "fechaEmision"
    FROM "FACTURA" f
    LEFT JOIN (
      SELECT "facturaId", SUM("monto") AS "cobros"
      FROM "PAGO"
      WHERE "empresaId" = ${ctx.empresaId}
        AND "tipo" = 'COBRO'
        AND "estado" = 'APLICADO'
      GROUP BY "facturaId"
    ) p ON p."facturaId" = f."id"
    LEFT JOIN (
      SELECT "facturaId", SUM("monto") AS "reembolsos"
      FROM "PAGO"
      WHERE "empresaId" = ${ctx.empresaId}
        AND "tipo" = 'REEMBOLSO'
        AND "estado" IN ('REGISTRADO', 'APLICADO')
      GROUP BY "facturaId"
    ) r ON r."facturaId" = f."id"
    LEFT JOIN (
      SELECT "facturaOriginalId" AS "facturaId", SUM("monto" + "itbis") AS "valor"
      FROM "NOTA_CREDITO"
      WHERE "empresaId" = ${ctx.empresaId}
        AND "estado" = 'VIGENTE'
      GROUP BY "facturaOriginalId"
    ) nc ON nc."facturaId" = f."id"
    LEFT JOIN (
      SELECT "facturaOriginalId" AS "facturaId", SUM("monto" + "itbis") AS "valor"
      FROM "NOTA_DEBITO"
      WHERE "empresaId" = ${ctx.empresaId}
        AND "estado" = 'VIGENTE'
      GROUP BY "facturaOriginalId"
    ) nd ON nd."facturaId" = f."id"
    WHERE f."empresaId" = ${ctx.empresaId}
      AND f."estado" = 'VIGENTE'
    ORDER BY f."fechaEmision" DESC, f."id" DESC`;

  return rows;
}

/**
 * COUPLING FRAGMENT (R-C9): the canonical ADR-017 statement THIS FILE EMBEDS
 * above (`consultarSaldoCxcEnTx`), SELECT + JOINs + WHERE, as a composable
 * fragment — WITHOUT its `ORDER BY` (D2: an outer wrapper cannot rely on inner
 * order; the wrapper re-applies the pinned order itself). This is a deliberate
 * in-file coupling copy — the SAME discipline `bloquearYCalcularSaldoFacturaEnTx`
 * documents ("if the canonical formula ever changes, BOTH statements must change
 * together"): here the count and the board page must never disagree with the
 * canonical aggregate, so ALL THREE move together. The canonical function itself
 * stays byte-identical — the page cut lives ONLY in the outward queries.
 */
function saldoCxcFragmentoCanonico(ctx: TenantCtx): Prisma.Sql {
  return Prisma.sql`
    SELECT
      f."id"::int                                                        AS "facturaId",
      f."clienteId"::int                                                 AS "clienteId",
      f."total"::numeric(12, 2)::text                                    AS "total",
      COALESCE(p."cobros", 0)::numeric(12, 2)::text                       AS "cobrosAplicados",
      COALESCE(nc."valor", 0)::numeric(12, 2)::text                       AS "ajustesCredito",
      COALESCE(nd."valor", 0)::numeric(12, 2)::text                       AS "ajustesDebito",
      (
        f."total"
        - COALESCE(p."cobros", 0)
        + COALESCE(r."reembolsos", 0)
        - COALESCE(nc."valor", 0)
        + COALESCE(nd."valor", 0)
      )::numeric(12, 2)::text                                             AS "saldoPendiente",
      f."fechaEmision"                                                    AS "fechaEmision"
    FROM "FACTURA" f
    LEFT JOIN (
      SELECT "facturaId", SUM("monto") AS "cobros"
      FROM "PAGO"
      WHERE "empresaId" = ${ctx.empresaId}
        AND "tipo" = 'COBRO'
        AND "estado" = 'APLICADO'
      GROUP BY "facturaId"
    ) p ON p."facturaId" = f."id"
    LEFT JOIN (
      SELECT "facturaId", SUM("monto") AS "reembolsos"
      FROM "PAGO"
      WHERE "empresaId" = ${ctx.empresaId}
        AND "tipo" = 'REEMBOLSO'
        AND "estado" IN ('REGISTRADO', 'APLICADO')
      GROUP BY "facturaId"
    ) r ON r."facturaId" = f."id"
    LEFT JOIN (
      SELECT "facturaOriginalId" AS "facturaId", SUM("monto" + "itbis") AS "valor"
      FROM "NOTA_CREDITO"
      WHERE "empresaId" = ${ctx.empresaId}
        AND "estado" = 'VIGENTE'
      GROUP BY "facturaOriginalId"
    ) nc ON nc."facturaId" = f."id"
    LEFT JOIN (
      SELECT "facturaOriginalId" AS "facturaId", SUM("monto" + "itbis") AS "valor"
      FROM "NOTA_DEBITO"
      WHERE "empresaId" = ${ctx.empresaId}
        AND "estado" = 'VIGENTE'
      GROUP BY "facturaOriginalId"
    ) nd ON nd."facturaId" = f."id"
    WHERE f."empresaId" = ${ctx.empresaId}
      AND f."estado" = 'VIGENTE'`;
}

/**
 * The BOARD page's row: the canonical aggregate columns plus the two facts only
 * the board needs (board-03 S10): the client NAME and the SD calendar days the
 * invoice has been outstanding (`dias`). Both are projected by
 * {@link consultarSaldoCxcTableroEnTx}; every money field stays the canonical
 * `Decimal(12,2)` text.
 */
export interface FilaCxcTablero extends SaldoCxcFila {
  readonly clienteNombre: string;
  /** Whole SD calendar days since `fechaEmision` (0 = issued today). */
  readonly dias: number;
}

/**
 * The board page's narrowed read intent: the SD clock the Días column needs, the
 * ALREADY-NORMALIZED search term (`normalizarBusquedaCxc` → `null` = no filter) and
 * the bucket the board is serving (cobros-bucket-filter S2; `TODAS` = no filter).
 * Paging still rides `Paginacion` (R-C9: LIMIT/OFFSET in SQL).
 */
export interface FiltroTableroCxc {
  readonly now: Date;
  readonly busqueda: string | null;
  /** The bucket the board serves; `TODAS` composes the `TRUE` fragment. */
  readonly vista: VistaTableroCxc;
}

/**
 * The board query's OPTIONAL search predicate (board-03 S12): a literal
 * case-insensitive LIKE over the client NAME or the invoice number. `busqueda`
 * arrives already trimmed/collapsed/escaped and lowercased by the domain
 * normalizer, so `%` and `_` match literally; when it is `null` the predicate
 * collapses to `TRUE` (no filter, never a wildcard-only pattern). The same
 * fragment is interpolated by BOTH the page query and the counts query, so the
 * rows, the pagination total and the KPI strip can never disagree about what
 * the current search matches.
 */
function busquedaWhereSql(busqueda: string | null): Prisma.Sql {
  if (busqueda === null) return Prisma.sql`TRUE`;
  const patron = `%${busqueda}%`;
  return Prisma.sql`(COALESCE(c."nombre", '') ILIKE ${patron}
        OR s."facturaId"::text ILIKE ${patron})`;
}

/**
 * The board's bucket predicate (cobros-bucket-filter S2/S6/S8) — the ONE SQL
 * encoding of the vista rule, mapped from the closed enum onto a CONSTANT
 * `Prisma.sql` fragment. The user-derived value is never interpolated (S8: the
 * `switch` returns a fixed fragment; `vista` itself reaches Postgres as a value
 * nowhere).
 *
 * It composes UNCONDITIONALLY as `... AND ${fragmento}` right after the
 * outstanding predicate, so EVERY value — `TODAS` included — must be valid SQL on
 * its own: `TODAS` is the literal `TRUE` (an empty fragment would produce
 * `... AND ORDER BY ...` and fail with 42601 on every default load).
 *
 * The PARCIAL/PENDIENTE split mirrors `clasificarTableroCxc` precedence exactly
 * (mora wins over the split; settled rows never reach here — the outstanding
 * predicate already drops them):
 *   • EN_MORA   → `vencido`
 *   • PARCIAL   → `NOT vencido AND aplicado`
 *   • PENDIENTE → `NOT vencido AND NOT aplicado`
 * `vencido` reuses `diasVencidoSql(now, plazoClienteSql()) > 0` — the same mora
 * term the KPI count applies — and `aplicado` is `cobrosAplicados > 0`.
 *
 * The SQL/TS equivalence of these fragments is pinned by the tablero integration
 * suite over seeded rows (a unit test cannot prove Postgres semantics).
 */
export function fragmentoVistaTablero(
  vista: VistaTableroCxc,
  ahora: Date,
): Prisma.Sql {
  const vencido = Prisma.sql`${diasVencidoSql(ahora, plazoClienteSql())} > 0`;
  const aplicado = Prisma.sql`s."cobrosAplicados"::numeric > 0`;
  switch (vista) {
    case "EN_MORA":
      return vencido;
    case "PARCIAL":
      return Prisma.sql`(NOT (${vencido}) AND ${aplicado})`;
    case "PENDIENTE":
      return Prisma.sql`(NOT (${vencido}) AND NOT ${aplicado})`;
    case "TODAS":
      return Prisma.sql`TRUE`;
  }
}

/**
 * The board's SERVED set: the canonical fragment narrowed to the OUTSTANDING
 * receivables (`cobrosAplicados < total`), enriched with the client NAME and the
 * SD-past-emission day count (board-03 S10), optionally narrowed by the
 * normalized search term (S12) and by the bucket fragment of the vista the board
 * is serving (cobros-bucket-filter S2), with the pinned `fechaEmision DESC,
 * "facturaId" DESC` order re-applied by the WRAPPER (identical to the canonical
 * order — the inner alias IS the canonical `f."id"`) and the page cut executed
 * in SQL via the shared `limitePaginaSql` tail (D1 OFFSET, D2 pin) — the R-C9
 * cut is untouched and the bucket filter never touches it (page-boundary parity
 * stays pinned by the tablero integration suite).
 *
 * Two predicates re-encode the pure classifiers in SQL, and they do it through
 * SHARED, parity-tested fragments only: the `clasificarEstadoPago` PAGADA
 * threshold (rows the pure classifier would call PAGADA — applied ≥ total, raw
 * or via nota-de-débito re-inflation — can never appear) and the
 * `clasificarTableroCxc` bucket rule via {@link fragmentoVistaTablero}. Both are
 * pinned against their TS counterparts by the tablero integration suite (R-C9,
 * cobros-bucket-filter S6); nothing else about mora/estado is re-derived here.
 *
 * The `dias` column reuses the SAME SD day expression the aging order pins
 * (`diasVencidoSql` with a `0`-day term ⇒ days since emission): `date − date` in
 * `America/Santo_Domingo`, never manual hour arithmetic. `CLIENTE` is joined
 * with the explicit `empresaId` pin (defense in depth over the RLS GUCs).
 */
export async function consultarSaldoCxcTableroEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  opts: { readonly pag?: Paginacion } & FiltroTableroCxc,
): Promise<FilaCxcTablero[]> {
  return tx.$queryRaw<FilaCxcTablero[]>`
    SELECT
      s.*,
      COALESCE(c."nombre", '')                                         AS "clienteNombre",
      ${diasDesdeEmisionSql(opts.now)}                                   AS "dias"
    FROM (${saldoCxcFragmentoCanonico(ctx)}) s
    LEFT JOIN "CLIENTE" c
      ON c."id" = s."clienteId"
      AND c."empresaId" = ${ctx.empresaId}
    WHERE s."cobrosAplicados"::numeric < s."total"::numeric
      AND ${busquedaWhereSql(opts.busqueda)}
      AND ${fragmentoVistaTablero(opts.vista, opts.now)}
    ORDER BY s."fechaEmision" DESC, s."facturaId" DESC
    ${limitePaginaSql(opts.pag)}`;
}

/** The board page/KPI counts, computed over the SAME fragment and search predicate. */
export interface SaldoCxcConteo {
  /** VIGENTE invoices of every derived payment state. */
  readonly total: number;
  /** The board's filtered set: VIGENTE with `cobrosAplicados < total`. */
  readonly pendientes: number;
  /** Σ open balance over the WHOLE filtered set (never page-scoped), as text. */
  readonly saldoPendienteTotal: string;
  /** How many of the filtered set are in mora (≥ 1 full SD day past due). */
  readonly enMora: number;
  /** Σ open balance of the en-mora subset, as `Decimal(12,2)` text. */
  readonly saldoEnMora: string;
  /**
   * How many of the filtered set are NOT in mora with cobros applied — the PARCIAL
   * bucket (cobros-bucket-filter S3). Counted by the SAME statement as `enMora`, so
   * the chip, the KPI and the page metadata can never disagree.
   */
  readonly parciales: number;
  /** How many of the filtered set are NOT in mora with no cobros applied — PENDIENTE at due date. */
  readonly pendientesAlDia: number;
}

/**
 * Server-side filtered total (R-C9 "the server MUST compute … the filtered total
 * count") plus the board's GLOBAL KPI figures (board-03 S11), in ONE statement
 * over the same canonical fragment with the SAME filtering threshold and search
 * predicate as the page query: never a page-limited subset, never a second
 * balance formula, never a query per row (no N+1).
 *
 * `enMora` re-encodes the {@link enMora} rule as `diasVencido > 0`, where
 * `diasVencido` is the age-pinned SD day expression over the client's own
 * `plazoCreditoDias` (0 when absent) — exactly the term `derivarVista` resolves
 * for the JS flag, so the KPI count and the rows' badges cannot disagree.
 *
 * The two bucket columns (cobros-bucket-filter S3) ride the SAME statement, built
 * from the SAME {@link fragmentoVistaTablero} fragments the page selection applies
 * — `parciales` and `pendientesAlDia` — so the chip counts, the KPI strip and the
 * bucket pagination metadata cannot drift apart and no second query is added.
 *
 * Money is summed NUMERICALLY and crosses as `Decimal(12,2)` text (the canonical
 * columns are text — summing them lexicographically would be wrong).
 */
export async function contarSaldoCxcEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  filtro: FiltroTableroCxc,
): Promise<SaldoCxcConteo> {
  const pendiente = Prisma.sql`s."cobrosAplicados"::numeric < s."total"::numeric`;
  // ONE bucket vocabulary: the count columns and the page filter share the
  // fragments, so a bucket cannot be counted one way and served another.
  const mora = fragmentoVistaTablero("EN_MORA", filtro.now);
  const parcial = fragmentoVistaTablero("PARCIAL", filtro.now);
  const pendienteAlDia = fragmentoVistaTablero("PENDIENTE", filtro.now);
  const rows = await tx.$queryRaw<
    {
      total: number;
      pendientes: number;
      saldoPendienteTotal: string;
      enMora: number;
      saldoEnMora: string;
      parciales: number;
      pendientesAlDia: number;
    }[]
  >`
    SELECT
      COUNT(*)::int                                                      AS "total",
      COUNT(*) FILTER (WHERE ${pendiente})::int                          AS "pendientes",
      COALESCE(SUM(s."saldoPendiente"::numeric) FILTER (WHERE ${pendiente}), 0)::numeric(12, 2)::text AS "saldoPendienteTotal",
      COUNT(*) FILTER (WHERE ${pendiente} AND ${mora})::int              AS "enMora",
      COALESCE(SUM(s."saldoPendiente"::numeric) FILTER (WHERE ${pendiente} AND ${mora}), 0)::numeric(12, 2)::text AS "saldoEnMora",
      COUNT(*) FILTER (WHERE ${pendiente} AND ${parcial})::int           AS "parciales",
      COUNT(*) FILTER (WHERE ${pendiente} AND ${pendienteAlDia})::int    AS "pendientesAlDia"
    FROM (${saldoCxcFragmentoCanonico(ctx)}) s
    LEFT JOIN "CLIENTE" c
      ON c."id" = s."clienteId"
      AND c."empresaId" = ${ctx.empresaId}
    WHERE ${busquedaWhereSql(filtro.busqueda)}`;
  return (
    rows[0] ?? {
      total: 0,
      pendientes: 0,
      saldoPendienteTotal: "0.00",
      enMora: 0,
      saldoEnMora: "0.00",
      parciales: 0,
      pendientesAlDia: 0,
    }
  );
}

/** How many "Próximas a vencer" entries the board's side panel shows (S12). */
export const LIMITE_PROXIMAS_A_VENCER = 5;
/** How many SD days BEFORE its due date an invoice still counts as "próxima". */
export const DIAS_VENTANA_PROXIMAS_A_VENCER = 7;
/** How far BACK an already-overdue invoice may be listed in the panel. */
export const DIAS_VENTANA_VENCIDAS_PROXIMAS = 30;

/**
 * One "Próximas a vencer" candidate: the invoice identity, the client name, its
 * open balance and the two facts the pure panel derivation needs — the emission
 * instant and the client's resolved credit term. The SQL only selects and orders
 * the WINDOW; the day count, the due date and the badge are recomputed PURELY in
 * the application (`diasHastaVencimientoEnSD` + `clasificarProximidadVencimiento`),
 * the same way the aging page recomputes its day/bucket facts on the served rows.
 */
export interface FilaProximaVencer {
  readonly facturaId: number;
  readonly clienteId: number;
  readonly clienteNombre: string;
  readonly saldoPendiente: string;
  readonly fechaEmision: Date;
  readonly plazoCreditoDias: number;
}

/**
 * The board's "Próximas a vencer" window (board-03 S12): the open receivables
 * NEAREST their SD due date on either side — not page-scoped, so a page cut can
 * never hide the invoice that is due tomorrow. `ABS(dias)` orders by proximity,
 * the window bounds the list to [-{@link DIAS_VENTANA_VENCIDAS_PROXIMAS},
 * {DIAS_VENTANA_PROXIMAS_A_VENCER}] days around today, and `facturaId ASC`
 * breaks ties deterministically. `saldoPendiente > 0` keeps genuinely
 * collectable invoices only (a fully credited row is not "about to be due").
 */
export async function consultarProximasAVencerEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  opts: {
    readonly now: Date;
    readonly limite: number;
  },
): Promise<FilaProximaVencer[]> {
  const dias = diasHastaVencimientoSql(opts.now, plazoClienteSql());
  const desde = -DIAS_VENTANA_VENCIDAS_PROXIMAS;
  const hasta = DIAS_VENTANA_PROXIMAS_A_VENCER;
  return tx.$queryRaw<FilaProximaVencer[]>`
    SELECT
      s."facturaId"::int                                                AS "facturaId",
      s."clienteId"::int                                                AS "clienteId",
      COALESCE(c."nombre", '')                                         AS "clienteNombre",
      s."saldoPendiente"                                                AS "saldoPendiente",
      s."fechaEmision"                                                  AS "fechaEmision",
      ${plazoClienteSql()}                                              AS "plazoCreditoDias"
    FROM (${saldoCxcFragmentoCanonico(ctx)}) s
    LEFT JOIN "CLIENTE" c
      ON c."id" = s."clienteId"
      AND c."empresaId" = ${ctx.empresaId}
    WHERE s."cobrosAplicados"::numeric < s."total"::numeric
      AND s."saldoPendiente"::numeric > 0
      AND ${dias} BETWEEN ${desde} AND ${hasta}
    ORDER BY ABS(${dias}) ASC, s."facturaId" ASC
    LIMIT ${opts.limite}`;
}

/**
 * How many VIGENTE invoices of ONE branch still carry a derived balance above
 * zero (`saldoPendiente > 0`) — the "unpaid customer balances" blocker of a
 * branch deactivation. ONE aggregate over the canonical fragment verbatim
 * (ADR-017: no second balance formula; only `COBRO`/`APLICADO` payments reduce
 * a balance, so an invoice whose payments are only `REGISTRADO` still counts as
 * unpaid). The branch narrowing joins the invoice by id and pins `empresaId`.
 *
 * RLS pins FACTURA/PAGO/NOTA_* to the session branch: a caller that counts a
 * branch OTHER than its own must run this under the company-wide widen.
 */
export async function contarFacturasConSaldoDeSucursalEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  sucursalId: number,
): Promise<number> {
  const rows = await tx.$queryRaw<{ total: number }[]>`
    SELECT COUNT(*)::int AS "total"
    FROM (${saldoCxcFragmentoCanonico(ctx)}) s
    JOIN "FACTURA" f
      ON f."id" = s."facturaId"
      AND f."empresaId" = ${ctx.empresaId}
    WHERE f."sucursalId" = ${sucursalId}
      AND s."saldoPendiente"::numeric > 0`;
  return rows[0]?.total ?? 0;
}

/**
 * One OPEN receivable with the SQL-computed SD past-due day count that orders
 * the aging page (design D2's computed-field case). The aging MATH itself stays
 * pure — `construirFilaAging` recomputes day/date/bucket on the page rows — so
 * the only aging rule encoded here is the DAY COUNT expression the ORDER BY
 * needs, pinned equal to `diasVencidoEnSD` by the aging-sql-pin unit suite and
 * by the aging-paginado integration suite over 500+ boundary fixtures.
 */
export interface FilaCxcAgingSql extends FilaCxcAbierta {
  /** SQL SD-calendar days past due — the value the pinned `ORDER BY` uses (D2). */
  readonly diasVencido: number;
}

/**
 * The RESOLVED credit term expression (D2): the client's term wins when > 0,
 * else the DB `PLAZO_CREDITO` parameter bind (`dbPlazo`, 0 when absent). This
 * IS the paralización resolution `leerTerminosCreditoEnTx` + `leerPlazoCreditoEnTx`
 * produce in the pure mapping — never a hardcoded term (FIN-2).
 */
function plazoResueltoSql(dbPlazo: number | null): Prisma.Sql {
  return Prisma.sql`(CASE WHEN c."plazoCreditoDias" > 0 THEN c."plazoCreditoDias" ELSE COALESCE(${dbPlazo}::int, 0) END)::int`;
}

/**
 * The signed SD day distance to the due date (D2, computed-field case), the ONE
 * day-count expression of the module: `> 0` = that many full SD days PAST the
 * due date, `0` = due today, `< 0` = the absolute value is the days REMAINING.
 * The due date is `fechaEmision + plazo days` resolved with the
 * `AT TIME ZONE 'America/Santo_Domingo'` idiom the codebase already ratifies for
 * SD calendar days (no manual hour arithmetic); `date - date` subtracts whole SD
 * days. Needs the `s."fechaEmision"` alias of the enclosing fragment.
 */
function diasHastaVencimientoSql(now: Date, plazo: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(((${now} AT TIME ZONE 'America/Santo_Domingo')::date
         - ((s."fechaEmision" + (${plazo}::text || ' days')::interval)
            AT TIME ZONE 'America/Santo_Domingo')::date))::int`;
}

/**
 * The SD past-due day-count expression (D2, computed-field case): the signed
 * distance clamped at zero, exactly `GREATEST(diasHastaVencimientoEnSD, 0)` —
 * identical to `diasVencidoEnSD`'s rule. Run inside the fragment so
 * `s."fechaEmision"` and the CLIENTE alias exist.
 */
function diasVencidoSql(now: Date, plazo: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`GREATEST(${diasHastaVencimientoSql(now, plazo)}, 0)`;
}

/**
 * The CLIENT's resolved credit term as SQL, mirroring `TerminosCredito`'s board
 * resolution exactly (`terminos?.plazoCreditoDias ?? 0` in the application): a
 * missing client row or a `0` term means "due on issuance". Deliberately NOT the
 * DB `PLAZO_CREDITO` fallback the aging report uses — the board's rows derive
 * their mora from the client term only, so the SQL and the pure derivation stay
 * term-for-term identical.
 */
function plazoClienteSql(): Prisma.Sql {
  return Prisma.sql`COALESCE(c."plazoCreditoDias", 0)::int`;
}

/**
 * The SD days OUTSTANDING of an invoice (board-03 S10): the same padded day count
 * with a `0`-day term, i.e. SD calendar days since `fechaEmision` (0 = issued
 * today). Uses the aging-pinned expression, so the board's Días column and the
 * aging order can never disagree about what a calendar day means.
 */
function diasDesdeEmisionSql(now: Date): Prisma.Sql {
  return diasVencidoSql(now, Prisma.sql`0`);
}

/**
 * The OPEN (`saldoPendiente > 0`) receivable set of the CANONICAL fragment,
 * enriched with the CLIENTE plazo join + `dbPlazo` bind and the SQL
 * `diasVencido`. This is the aging data layer (FIN-6): it shares the canonical
 * balance fragment verbatim (ADR-017 — the balances can never drift from the
 * canonical digest) and narrows it to the open receivables the aging set owns,
 * mirroring the old in-app `saldoPendiente > 0` filter.
 */
function fragmentoAgingAbiertas(
  ctx: TenantCtx,
  now: Date,
  dbPlazo: number | null,
): Prisma.Sql {
  const plazo = plazoResueltoSql(dbPlazo);
  return Prisma.sql`
    SELECT
      s."facturaId"                                       AS "facturaId",
      s."clienteId"                                       AS "clienteId",
      s."saldoPendiente"                                  AS "saldoPendiente",
      s."fechaEmision"                                    AS "fechaEmision",
      ${plazo}                                            AS "plazoCreditoDias",
      ${diasVencidoSql(now, plazo)}                       AS "diasVencido"
    FROM (${saldoCxcFragmentoCanonico(ctx)}) s
    LEFT JOIN "CLIENTE" c
      ON c."id" = s."clienteId"
      AND c."empresaId" = ${ctx.empresaId}
    WHERE s."saldoPendiente"::numeric > 0`;
}

/**
 * ONE page of the CxC aging set, cut with `LIMIT`/`OFFSET` in SQL (FIN-6):
 * the pinned D2 order `diasVencido DESC, saldoPendiente::numeric DESC,
 * facturaId ASC` — identical to the pre-slice sort `cxc-aging.ts` applied —
 * plus the page tail via the shared `limitePaginaSql` contract (D1 OFFSET;
 * the offset is derived from the shared `calcularOffset`). The aging set is
 * smaller than the board's, so an OFFSET plan stays far below any interactive
 * budget; keyset was rejected by D1.
 */
export async function consultarSaldoCxcAgingEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  opts: {
    readonly page: number;
    readonly pageSize: number;
    readonly now: Date;
    readonly dbPlazo: number | null;
  },
): Promise<FilaCxcAgingSql[]> {
  return tx.$queryRaw<FilaCxcAgingSql[]>`
    SELECT
      a."facturaId"                                       AS "facturaId",
      a."clienteId"                                       AS "clienteId",
      a."saldoPendiente"                                  AS "saldoPendiente",
      a."fechaEmision"                                    AS "fechaEmision",
      a."plazoCreditoDias"                                AS "plazoCreditoDias",
      a."diasVencido"                                     AS "diasVencido"
    FROM (${fragmentoAgingAbiertas(ctx, opts.now, opts.dbPlazo)}) a
    ORDER BY a."diasVencido" DESC, a."saldoPendiente"::numeric DESC, a."facturaId" ASC
    ${limitePaginaSql({
      offset: calcularOffset(opts.page, opts.pageSize),
      limit: opts.pageSize,
    })}`;
}

/**
 * The page-independent bucket summary as a SQL aggregate (FIN-6 "the server
 * computes pages and total"): Σ open balance + open-invoice count + the four
 * bucket Σ/count pairs, with the bucket boundaries re-encoded ONLY as the
 * frozen `CASE` D2 sanctions (mirroring `clasificarBucketAging`; the
 * equivalence is pinned by aging-sql-pin over 0..400 and by the
 * aging-paginado SQL-vs-domain parity over 500+ fixtures). `saldoPendiente`
 * is summed NUMERICALLY — the canonical column is `::text`, and money
 * ordering/summing must never lean on lexicographic text.
 */
export async function resumirAgingSqlEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  opts: { readonly now: Date; readonly dbPlazo: number | null },
): Promise<ResumenAging> {
  const bucket = Prisma.sql`(CASE
        WHEN a."diasVencido" = 0 THEN 'AL_DIA'
        WHEN a."diasVencido" <= 30 THEN 'VENCIDO_1_30'
        WHEN a."diasVencido" <= 60 THEN 'VENCIDO_31_60'
        ELSE 'MAYOR_60'
      END)`;
  const rows = await tx.$queryRaw<{
    saldoTotal: string;
    facturasAbiertas: number;
    al_dia: string;
    vencido_1_30: string;
    vencido_31_60: string;
    mayor_60: string;
    al_dia_cnt: number;
    vencido_1_30_cnt: number;
    vencido_31_60_cnt: number;
    mayor_60_cnt: number;
  }[]>`
    SELECT
      COALESCE(SUM(a."saldoPendiente"::numeric), 0)::numeric(12, 2)::text   AS "saldoTotal",
      COUNT(*)::int                                                       AS "facturasAbiertas",
      COALESCE(SUM(a."saldoPendiente"::numeric) FILTER (WHERE ${bucket} = 'AL_DIA'), 0)::numeric(12, 2)::text AS "al_dia",
      COALESCE(SUM(a."saldoPendiente"::numeric) FILTER (WHERE ${bucket} = 'VENCIDO_1_30'), 0)::numeric(12, 2)::text AS "vencido_1_30",
      COALESCE(SUM(a."saldoPendiente"::numeric) FILTER (WHERE ${bucket} = 'VENCIDO_31_60'), 0)::numeric(12, 2)::text AS "vencido_31_60",
      COALESCE(SUM(a."saldoPendiente"::numeric) FILTER (WHERE ${bucket} = 'MAYOR_60'), 0)::numeric(12, 2)::text AS "mayor_60",
      COUNT(*) FILTER (WHERE ${bucket} = 'AL_DIA')::int                   AS "al_dia_cnt",
      COUNT(*) FILTER (WHERE ${bucket} = 'VENCIDO_1_30')::int             AS "vencido_1_30_cnt",
      COUNT(*) FILTER (WHERE ${bucket} = 'VENCIDO_31_60')::int            AS "vencido_31_60_cnt",
      COUNT(*) FILTER (WHERE ${bucket} = 'MAYOR_60')::int                 AS "mayor_60_cnt"
    FROM (${fragmentoAgingAbiertas(ctx, opts.now, opts.dbPlazo)}) a`;
  const fila = rows[0] ?? {
    saldoTotal: "0.00",
    facturasAbiertas: 0,
    al_dia: "0.00",
    vencido_1_30: "0.00",
    vencido_31_60: "0.00",
    mayor_60: "0.00",
    al_dia_cnt: 0,
    vencido_1_30_cnt: 0,
    vencido_31_60_cnt: 0,
    mayor_60_cnt: 0,
  };
  return {
    saldoTotal: fila.saldoTotal,
    facturasAbiertas: fila.facturasAbiertas,
    porBucket: {
      AL_DIA: fila.al_dia,
      VENCIDO_1_30: fila.vencido_1_30,
      VENCIDO_31_60: fila.vencido_31_60,
      MAYOR_60: fila.mayor_60,
    },
    conteoPorBucket: {
      AL_DIA: fila.al_dia_cnt,
      VENCIDO_1_30: fila.vencido_1_30_cnt,
      VENCIDO_31_60: fila.vencido_31_60_cnt,
      MAYOR_60: fila.mayor_60_cnt,
    },
  };
}

/**
 * One VIGENTE invoice's frozen total, its recomputed pending balance, and the net
 * cash actually collected on it, all as `Decimal(12,2)` strings. Produced by
 * {@link bloquearYCalcularSaldoFacturaEnTx}.
 */
export interface SaldoFacturaBloqueado {
  readonly total: string;
  readonly saldoPendiente: string;
  /**
   * Net cash collected = Σ COBRO/APLICADO − Σ committed refund (REEMBOLSO in
   * REGISTRADO or APLICADO). A refund-bound-only fact (audit run-3): the
   * ADR-017 canonical payable state (`saldoPendiente`) intentionally does NOT
   * count refunds, so the refund guard gets its own signed term on the SAME
   * locked recompute.
   */
  readonly cobradoNeto: string;
}

/**
 * Re-reads a single invoice's pending balance INSIDE the caller's transaction
 * while taking a `FOR UPDATE` row lock on the `FACTURA` row (R-C2). This is the
 * serialization point for concurrent collections: every `registrarCobro` on the
 * same invoice blocks here until the prior transaction commits, so each one
 * judges its amount against the balance AS OF its own snapshot — never a stale
 * read. Returns `null` when the invoice is missing, not owned by this tenant, or
 * not `VIGENTE`; the caller maps that to `FACTURA_COBRO_NO_VIGENTE`.
 *
 * The pending-balance expression is the SINGLE canonical ADR-017 derivation,
 * term-for-term identical to {@link consultarSaldoCxcEnTx} (total − Σ COBRO/APLICADO
 * − Σ VIGENTE credit-note + Σ VIGENTE debit-note); it is written as correlated
 * scalar subqueries only to (a) avoid scanning the whole board for a one-invoice
 * revalidation and (b) hold the row lock in the same statement. If the canonical
 * formula ever changes, BOTH statements must change together — that coupling is
  * deliberate (the board and the over-payment guard must never disagree).
  *
  * The lock and the balance read are TWO statements, not one: under READ
  * COMMITTED the scalar subqueries of a single locking statement still evaluate
  * against that statement's snapshot, so a tx that waited on the lock would
  * recompute the balance WITHOUT the payment the winner just committed. Statement
  * 1 parks on the row lock; statement 2 runs after the lock is held and gets a
  * fresh snapshot — the twice-serialized ordering the R-C2 test demands.
  *
  * Both statements run under the app role's RLS (empresa GUC enforced, branch
  * GUC bounding the sums), so the recomputed balance is tenant-scoped by
  * construction.
  */
export async function bloquearYCalcularSaldoFacturaEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  facturaId: number,
): Promise<SaldoFacturaBloqueado | null> {
  // Statement 1: take the blocking `FOR UPDATE` row lock FIRST. When two
  // concurrent cobros race, the loser parks here until the winner's
  // transaction commits or aborts.
  const locked = await tx.$queryRaw<{ id: number }[]>`
    SELECT f."id"
    FROM "FACTURA" f
    WHERE f."id" = ${facturaId}
      AND f."empresaId" = ${ctx.empresaId}
      AND f."estado" = 'VIGENTE'
    FOR UPDATE`;
  if (locked.length === 0) return null;

  // Statement 2: under READ COMMITTED every statement takes a fresh snapshot,
  // so this recomputation sees the cobros the winner committed while we were
  // waiting (the old single-statement version evaluated its SUM() subqueries
  // against the pre-lock snapshot and let both payments through — R-C2). The
  // audit run-3 `cobradoNeto` column rides the same snapshot: Σ COBRO/APLICADO
  // − Σ committed REEMBOLSO, signed under the SAME row lock.
  const rows = await tx.$queryRaw<SaldoFacturaBloqueado[]>`
    SELECT
      f."total"::numeric(12, 2)::text AS "total",
      (
        COALESCE((
          SELECT SUM("monto") FROM "PAGO"
          WHERE "facturaId" = f."id"
            AND "empresaId" = ${ctx.empresaId}
            AND "tipo" = 'COBRO'
            AND "estado" = 'APLICADO'
        ), 0)
        - COALESCE((
            SELECT SUM("monto") FROM "PAGO"
            WHERE "facturaId" = f."id"
              AND "empresaId" = ${ctx.empresaId}
              AND "tipo" = 'REEMBOLSO'
              AND "estado" IN ('REGISTRADO', 'APLICADO')
          ), 0)
      )::numeric(12, 2)::text AS "cobradoNeto",
      (
        f."total"
        - COALESCE((
            SELECT SUM("monto") FROM "PAGO"
            WHERE "facturaId" = f."id"
              AND "empresaId" = ${ctx.empresaId}
              AND "tipo" = 'COBRO'
              AND "estado" = 'APLICADO'
          ), 0)
        + COALESCE((
            SELECT SUM("monto") FROM "PAGO"
            WHERE "facturaId" = f."id"
              AND "empresaId" = ${ctx.empresaId}
              AND "tipo" = 'REEMBOLSO'
              AND "estado" IN ('REGISTRADO', 'APLICADO')
          ), 0)
        - COALESCE((
            SELECT SUM("monto" + "itbis") FROM "NOTA_CREDITO"
            WHERE "facturaOriginalId" = f."id"
              AND "empresaId" = ${ctx.empresaId}
              AND "estado" = 'VIGENTE'
          ), 0)
        + COALESCE((
            SELECT SUM("monto" + "itbis") FROM "NOTA_DEBITO"
            WHERE "facturaOriginalId" = f."id"
              AND "empresaId" = ${ctx.empresaId}
              AND "estado" = 'VIGENTE'
          ), 0)
      )::numeric(12, 2)::text AS "saldoPendiente"
    FROM "FACTURA" f
    WHERE f."id" = ${facturaId}
      AND f."empresaId" = ${ctx.empresaId}
      AND f."estado" = 'VIGENTE'`;

  return rows[0] ?? null;
}

/** Client credit terms a CxC row needs for mora, aging and the credit gate. */
export interface TerminosCredito {
  readonly plazoCreditoDias: number;
  readonly creditoHabilitado: boolean;
  /** Frozen `Decimal(12,2)` limit as a string (never a float). */
  readonly limiteCredito: string;
}

/**
 * Batched read of CLIENTE credit terms for the distinct clients in a CxC result
 * set (ONE query for all ids — no per-invoice N+1, AGENTS.md "No N+1"). Feeds
 * `consultarSaldoCxC` (application), the sole entry point for board / aging /
 * mora / credit, so those views never re-query CLIENTE themselves. The explicit
 * `empresaId` filter plus the RLS GUC keep it tenant-bound; `limiteCredito` is
 * projected as a Decimal-string. Returns an empty map when there are no clients.
 */
export async function leerTerminosCreditoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  clienteIds: readonly number[],
): Promise<ReadonlyMap<number, TerminosCredito>> {
  if (clienteIds.length === 0) return new Map();
  const clientes = await tx.cliente.findMany({
    where: { id: { in: [...clienteIds] }, empresaId: ctx.empresaId },
    select: { id: true, plazoCreditoDias: true, creditoHabilitado: true, limiteCredito: true },
  });
  return new Map(
    clientes.map((c) => [
      c.id,
      {
        plazoCreditoDias: c.plazoCreditoDias,
        creditoHabilitado: c.creditoHabilitado,
        limiteCredito: c.limiteCredito.toFixed(2),
      },
    ]),
  );
}

/**
 * A single client's full credit profile for the fase-6 credit gate (R-K1/R-K2):
 * the fiscal classification needed to tell a CREDIT sale (a `CREDITO` client that
 * is not the generic Consumidor Final) from a contado one, plus the enabled flag,
 * frozen limit and payment term the rules consume. Owned here so the gate's
 * client reads live in exactly one module — `venta` never queries `CLIENTE` for a
 * credit decision (the port is its only window into cobros).
 *
 * Tenant-pinned by `empresaId` and run inside the caller's `withTenantTransaction`
 * (RLS GUCs in force). Returns `null` when the id is missing or foreign so the
 * caller can fail closed. `limiteCredito` is a `Decimal(12,2)` string.
 */
export async function leerPerfilCreditoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  clienteId: number,
): Promise<PerfilCredito | null> {
  const row = await tx.cliente.findFirst({
    where: { id: clienteId, empresaId: ctx.empresaId },
    select: {
      tipoCliente: true,
      esConsumidorFinal: true,
      creditoHabilitado: true,
      limiteCredito: true,
      plazoCreditoDias: true,
    },
  });
  if (row === null) return null;
  return {
    // A credit sale is a non-CF client classified `CREDITO`; everything else
    // (CF, MINORISTA, MAYORISTA) is a contado sale that skips the gate.
    esVentaCredito:
      !row.esConsumidorFinal && row.tipoCliente === "CREDITO",
    creditoHabilitado: row.creditoHabilitado,
    limiteCredito: row.limiteCredito.toFixed(2),
    plazoCreditoDias: row.plazoCreditoDias,
  };
}

/**
 * Serialize credit confirms per client (credit-limit race, T5). Takes
 * `FOR NO KEY UPDATE` on the CLIENTE row inside the caller's transaction: two
 * confirms of the same client queue here, so the second one's balance read (a NEW
 * statement after the lock grant) sees everything the first committed. NO KEY
 * UPDATE (not UPDATE) on purpose: it self-conflicts but does not conflict with the
 * FOR KEY SHARE that FACTURA/VENTA/NOTA_* inserts take through their FKs, so a
 * concurrent devolucion cannot form a deadlock cycle with a confirm.
 *
 * Returns the COMMITTED credit terms from the locked row, so the gate never
 * evaluates a stale limit. Throws when the row is missing: nothing would be
 * serialized, and that must never pass silently.
 */
export async function bloquearClienteParaCreditoEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  clienteId: number,
): Promise<Pick<PerfilCredito, "creditoHabilitado" | "limiteCredito" | "plazoCreditoDias">> {
  const rows = await tx.$queryRaw<
    { creditoHabilitado: boolean; limiteCredito: string; plazoCreditoDias: number }[]
  >`
    SELECT "creditoHabilitado", "limiteCredito"::text AS "limiteCredito", "plazoCreditoDias"
    FROM "CLIENTE"
    WHERE "id" = ${clienteId} AND "empresaId" = ${ctx.empresaId}
    FOR NO KEY UPDATE`;
  if (rows.length !== 1) {
    throw new Error(
      `bloquearClienteParaCreditoEnTx: cliente ${String(clienteId)} no encontrado para bloqueo`,
    );
  }
  const row = rows[0];
  return {
    creditoHabilitado: row.creditoHabilitado,
    limiteCredito: new Prisma.Decimal(row.limiteCredito).toFixed(2),
    plazoCreditoDias: row.plazoCreditoDias,
  };
}

/** Client facts the credit gate needs (produced by {@link leerPerfilCreditoEnTx}). */
export interface PerfilCredito {
  /** `true` only for a non-CF `tipoCliente=CREDITO` client → the gate applies. */
  readonly esVentaCredito: boolean;
  readonly creditoHabilitado: boolean;
  /** Frozen `Decimal(12,2)` limit as a string. */
  readonly limiteCredito: string;
  readonly plazoCreditoDias: number;
}

/**
 * ONE invoice's header as the per-invoice detail page renders it (board-03 S13):
 * the canonical derived balance of that invoice (total / abonado / saldo) plus
 * the fiscal identity (NCF, correlativo) and the client facts (name, RNC,
 * `tipoCliente`, credit term) the header needs. Money stays the canonical
 * `Decimal(12,2)` text.
 *
 * Only VIGENTE invoices exist in the canonical fragment — a cancelled, annulled,
 * foreign or missing invoice yields `null`, and the use case maps that to the
 * catalog's `FACTURA_COBRO_NO_VIGENTE` (a screen never invents a balance for a
 * document that is no longer collectable).
 */
export interface FilaDetalleCxc {
  readonly facturaId: number;
  readonly clienteId: number;
  readonly ncf: string;
  readonly correlativoInterno: string;
  readonly fechaEmision: Date;
  readonly total: string;
  readonly cobrosAplicados: string;
  readonly saldoPendiente: string;
  readonly clienteNombre: string;
  readonly clienteIdentificacionFiscal: string | null;
  /** Schema `TipoCliente` literal (`MINORISTA` / `MAYORISTA` / `CREDITO`). */
  readonly clienteTipoCliente: string;
  readonly plazoCreditoDias: number;
}

/**
 * The per-invoice detail header (board-03 S13). It reads the SAME canonical
 * ADR-017 fragment the board, the aging report and the over-payment guard use —
 * narrowed to one invoice — and adds the identity joins, so the detail page can
 * never show a balance that differs from the board's row for that invoice
 * (single formula; no second derivation). The invoice narrowing is applied on
 * the fragment alias and every join re-pins `empresaId` (defense in depth over
 * the RLS GUCs already in force inside the caller's transaction). This read is
 * BRANCH-BOUNDED by the FACTURA/PAGO/NOTA_* RLS policies (the empresa-only SQL
 * pin does not widen row visibility — see the file header for who widens and
 * who does not); it does NOT run under the company-wide widen.
 */
export async function consultarDetalleCxcEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  facturaId: number,
): Promise<FilaDetalleCxc | null> {
  const rows = await tx.$queryRaw<FilaDetalleCxc[]>`
    SELECT
      s."facturaId"                                                    AS "facturaId",
      s."clienteId"                                                    AS "clienteId",
      f."ncf"                                                          AS "ncf",
      f."correlativoInterno"                                           AS "correlativoInterno",
      s."fechaEmision"                                                 AS "fechaEmision",
      s."total"                                                        AS "total",
      s."cobrosAplicados"                                              AS "cobrosAplicados",
      s."saldoPendiente"                                               AS "saldoPendiente",
      COALESCE(c."nombre", '')                                         AS "clienteNombre",
      c."identificacionFiscal"                                         AS "clienteIdentificacionFiscal",
      COALESCE(c."tipoCliente"::text, '')                              AS "clienteTipoCliente",
      COALESCE(c."plazoCreditoDias", 0)::int                           AS "plazoCreditoDias"
    FROM (${saldoCxcFragmentoCanonico(ctx)}) s
    JOIN "FACTURA" f
      ON f."id" = s."facturaId"
      AND f."empresaId" = ${ctx.empresaId}
    LEFT JOIN "CLIENTE" c
      ON c."id" = s."clienteId"
      AND c."empresaId" = ${ctx.empresaId}
    WHERE s."facturaId" = ${facturaId}`;
  return rows[0] ?? null;
}
