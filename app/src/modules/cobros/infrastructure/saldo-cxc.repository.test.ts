import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  contarFacturasConSaldoDeSucursalEnTx,
  contarSaldoCxcEnTx,
  consultarProximasAVencerEnTx,
  consultarSaldoCxcTableroEnTx,
  consultarDetalleCxcEnTx,
  fragmentoVistaTablero,
} from "./saldo-cxc.repository";
import { VISTAS_TABLERO, type VistaTableroCxc } from "../domain/vista-tablero";

/** Unit stub of the client has no `Prisma.sql`: a minimal tagged-template fragment (strings + values). */
interface FragmentoSql {
  readonly strings: readonly string[];
  readonly values: readonly unknown[];
  readonly sql: string;
}

jest.mock("@/generated/prisma/client", () => ({
  Prisma: {
    sql: (strings: readonly string[], ...values: unknown[]) => ({
      strings,
      values,
      sql: strings.join("?"),
    }),
    empty: { strings: [""], values: [], sql: "" },
  },
}));

const ctx: TenantCtx = { empresaId: 4, sucursalId: 5, usuarioId: 6, esAdmin: true };

function txCon(filas: unknown[]) {
  const queryRaw = jest.fn().mockResolvedValue(filas);
  return { tx: { $queryRaw: queryRaw } as unknown as PrismaTx, queryRaw };
}

describe("contarFacturasConSaldoDeSucursalEnTx", () => {
  it("runs ONE aggregate over the canonical fragment, narrowed by branch, pinned by empresa", async () => {
    const { tx, queryRaw } = txCon([{ total: 3 }]);

    await expect(contarFacturasConSaldoDeSucursalEnTx(tx, ctx, 9)).resolves.toBe(3);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = queryRaw.mock.calls[0] as [string[], ...unknown[]];
    const sql = strings.join("?");
    expect(sql).toContain("COUNT(*)");
    expect(sql).toContain('f."sucursalId" =');
    expect(sql).toContain('s."saldoPendiente"::numeric > 0');
    expect(values).toContain(9);
    expect(values).toContain(ctx.empresaId);

    // The canonical fragment is embedded verbatim: only APLICADO cobros reduce the balance.
    const fragmento = values.find(
      (v): v is FragmentoSql =>
        typeof v === "object" && v !== null && "strings" in v && "sql" in v,
    );
    expect(fragmento?.sql).toContain(`"estado" = 'APLICADO'`);
    expect(fragmento?.sql).toContain(`f."estado" = 'VIGENTE'`);
  });

  it("returns 0 when the aggregate yields no row", async () => {
    const { tx } = txCon([]);
    await expect(contarFacturasConSaldoDeSucursalEnTx(tx, ctx, 9)).resolves.toBe(0);
  });
});

/** The full SQL text of one `$queryRaw` call, flattening nested `Prisma.Sql` fragments. */
function textoDeSql(strings: readonly string[], valores: readonly unknown[]): string {
  const anidados = valores
    .filter(
      (v): v is FragmentoSql =>
        typeof v === "object" && v !== null && "strings" in v && "sql" in v,
    )
    .map((f) => textoDeSql(f.strings, f.values));
  return [strings.join("?"), ...anidados].join(" ");
}

/** Every scalar bind of the statement, flattening the nested `Prisma.Sql` fragments. */
function aplanarValores(valores: readonly unknown[]): unknown[] {
  return valores.flatMap((v) =>
    typeof v === "object" && v !== null && "strings" in v && "values" in v
      ? aplanarValores((v as FragmentoSql).values)
      : [v],
  );
}

function sqlDe(queryRaw: jest.Mock, llamada = 0): { sql: string; valores: unknown[] } {
  const [strings, ...valores] = queryRaw.mock.calls[llamada] as [
    readonly string[],
    ...unknown[],
  ];
  return { sql: textoDeSql(strings, valores), valores: aplanarValores(valores) };
}

/**
 * The RAW statement template (literal text with `?` at every interpolation slot) —
 * the only reliable way to pin WHERE-clause COMPOSITION ORDER, because
 * {@link textoDeSql} appends the nested fragments after the whole literal text.
 */
function plantillaDe(queryRaw: jest.Mock, llamada = 0): string {
  const [strings] = queryRaw.mock.calls[llamada] as [readonly string[], ...unknown[]];
  return strings.join("?");
}

/** The flattened text of each TOP-LEVEL nested `Prisma.Sql` fragment of one call. */
function textosDeFragmentos(queryRaw: jest.Mock, llamada = 0): string[] {
  const [, ...valores] = queryRaw.mock.calls[llamada] as [readonly string[], ...unknown[]];
  return valores
    .filter(
      (v): v is FragmentoSql =>
        typeof v === "object" && v !== null && "strings" in v && "sql" in v,
    )
    .map((f) => textoDeSql(f.strings, f.values));
}

const AHORA = new Date("2026-04-15T14:00:00.000Z");

/**
 * cobros-bucket-filter S2/S6/S8 — the bucket fragments. COMPOSITION-ONLY pins:
 * the Postgres-side semantics (which row a fragment selects) ride
 * `diasVencidoSql`/`plazoClienteSql` and need a real database, so they are pinned
 * by the tablero integration suite; here we pin the fragment SHAPE, the fact that
 * the user-derived value is never interpolated, and the mapping enum → fragment.
 */
describe("fragmentoVistaTablero (S2/S6/S8 — one fixed fragment per bucket)", () => {
  function texto(vista: VistaTableroCxc): string {
    const frag = fragmentoVistaTablero(vista, AHORA);
    return textoDeSql(frag.strings, frag.values);
  }

  it("TODAS is the literal TRUE predicate — NEVER an empty fragment (the composition is an unconditional `AND ${frag}`)", () => {
    const frag = fragmentoVistaTablero("TODAS", AHORA);
    expect(frag.strings.join("").trim()).toBe("TRUE");
    expect(frag.values).toEqual([]);
  });

  it("EN_MORA reuses the sanctioned mora fragment (SD past-due day count over the client term > 0)", () => {
    const t = texto("EN_MORA");
    expect(t).toContain("GREATEST(");
    expect(t).toContain("AT TIME ZONE 'America/Santo_Domingo'");
    expect(t).toContain('COALESCE(c."plazoCreditoDias", 0)');
    // The outer literal is exactly `<day-count> > 0`: the positive comparison is
    // what makes this the mora predicate (no sign flipping, no clamping here).
    expect(t.replace(/\s+/g, " ")).toMatch(/^\? > 0 /);
    // Mora wins over the split (S6): no negated term and no applied-cobros term.
    expect(t).not.toContain("NOT");
    expect(t).not.toContain('s."cobrosAplicados"');
  });

  it("PARCIAL is `NOT vencido AND aplicado` (mirrors clasificarTableroCxc precedence)", () => {
    const t = texto("PARCIAL");
    expect(t).toContain("NOT (");
    expect(t).toContain("GREATEST(");
    expect(t).toContain('s."cobrosAplicados"::numeric > 0');
    // The applied term is NOT negated — that is what separates PARCIAL from PENDIENTE.
    expect(t).not.toContain("AND NOT");
  });

  it("PENDIENTE is `NOT vencido AND NOT aplicado`", () => {
    const t = texto("PENDIENTE");
    expect(t).toContain("NOT (");
    expect(t).toContain("GREATEST(");
    expect(t.match(/AND NOT /g) ?? []).toHaveLength(1);
    expect(t).toContain('s."cobrosAplicados"::numeric > 0');
  });

  it("never interpolates the vista value itself into the SQL (S8)", () => {
    for (const vista of VISTAS_TABLERO) {
      const frag = fragmentoVistaTablero(vista, AHORA);
      expect(aplanarValores(frag.values)).not.toContain(vista);
    }
  });
});

describe("consultarSaldoCxcTableroEnTx (S10 cliente name + SD días, S12 search)", () => {
  it("joins CLIENTE tenant-pinned, projects the SD days column and keeps the R-C9 page cut", async () => {
    const { tx, queryRaw } = txCon([
      {
        facturaId: 7,
        clienteId: 3,
        clienteNombre: "Ferretería del Valle",
        dias: 12,
      },
    ]);

    await expect(
      consultarSaldoCxcTableroEnTx(tx, ctx, {
        pag: { offset: 0, limit: 25 },
        now: AHORA,
        busqueda: null,
        vista: "TODAS",
      }),
    ).resolves.toHaveLength(1);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const { sql, valores } = sqlDe(queryRaw);
    // S10: the client-name join is TENANT-PINNED.
    expect(sql).toContain('LEFT JOIN "CLIENTE" c');
    expect(sql).toContain('c."nombre"');
    expect(sql).toContain('c."empresaId" =');
    // S10: the Días column is the SD calendar-day count (no manual hour math).
    expect(sql).toContain('AS "dias"');
    expect(sql).toContain("AT TIME ZONE 'America/Santo_Domingo'");
    expect(valores).toContain(AHORA);
    // R-C9: pinned order + the paging tail, unchanged.
    expect(sql).toContain('ORDER BY s."fechaEmision" DESC, s."facturaId" DESC');
    expect(sql).toContain("LIMIT");
    expect(sql).toContain("OFFSET");
    expect(valores).toContain(25);
    expect(valores).toContain(0);
    // The canonical ADR-017 fragment rides verbatim (single balance formula).
    expect(sql).toContain(`"estado" = 'APLICADO'`);
    expect(sql).toContain(`f."estado" = 'VIGENTE'`);
    expect(valores).toContain(ctx.empresaId);
    // No search → no LIKE predicate at all.
    expect(sql).not.toContain("ILIKE");
  });

  it("narrows by client name or invoice number with a normalized LIKE pattern", async () => {
    const { tx, queryRaw } = txCon([]);

    await consultarSaldoCxcTableroEnTx(tx, ctx, {
      now: AHORA,
      busqueda: "ferretería",
      vista: "TODAS",
    });

    const { sql, valores } = sqlDe(queryRaw);
    expect(sql).toContain("ILIKE");
    expect(sql).toContain('c."nombre"');
    expect(sql).toContain('s."facturaId"::text');
    expect(valores).toContain("%ferretería%");
  });
});

describe("consultarSaldoCxcTableroEnTx — bucket composition (cobros-bucket-filter S2/S6)", () => {
  it("ANDs the bucket fragment right after the outstanding predicate, keeping the pinned order and page tail", async () => {
    const { tx, queryRaw } = txCon([]);

    await consultarSaldoCxcTableroEnTx(tx, ctx, {
      pag: { offset: 50, limit: 25 },
      now: AHORA,
      busqueda: null,
      vista: "TODAS",
    });

    // `outstanding` first, then the search slot, then the vista slot — the vista
    // fragment is ALWAYS composed (unconditionally), so TODAS must be valid SQL.
    expect(plantillaDe(queryRaw)).toMatch(
      /WHERE s\."cobrosAplicados"::numeric < s\."total"::numeric\s+AND \?\s+AND \?\s+ORDER BY/,
    );
    // TODAS composes its TRUE predicate into the statement...
    expect(textosDeFragmentos(queryRaw)).toContain("TRUE");
    // ...and the user-derived value never reaches the SQL.
    expect(sqlDe(queryRaw).valores).not.toContain("TODAS");
    // R-C9 pins untouched (S6 page-boundary parity).
    const { sql, valores } = sqlDe(queryRaw);
    expect(sql).toContain('ORDER BY s."fechaEmision" DESC, s."facturaId" DESC');
    // The page tail is untouched: OFFSET then LIMIT, both bound.
    expect(valores).toContain(50);
    expect(valores).toContain(25);
  });

  it("serves only the requested bucket: PARCIAL ANDs the not-mora + applied fragment", async () => {
    const { tx, queryRaw } = txCon([]);

    await consultarSaldoCxcTableroEnTx(tx, ctx, {
      now: AHORA,
      busqueda: "ana",
      vista: "PARCIAL",
    });

    const textos = textosDeFragmentos(queryRaw);
    const parcial = textos.find((t) =>
      t.includes('s."cobrosAplicados"::numeric > 0'),
    );
    expect(parcial).toBeDefined();
    expect(parcial).toContain("GREATEST(");
    expect(parcial).toContain("NOT (");
    // No TRUE placeholder (a search IS active here, so TRUE could only be the
    // TODAS fragment) and the user value never rides the SQL.
    expect(textos).not.toContain("TRUE");
    expect(sqlDe(queryRaw).valores).not.toContain("PARCIAL");
  });
});

describe("contarSaldoCxcEnTx (S11 KPI strip, global — never page-scoped)", () => {
  it("returns the pending-set sum/count plus the en-mora count/sum from ONE FILTER statement", async () => {
    const { tx, queryRaw } = txCon([
      {
        total: 9,
        pendientes: 6,
        saldoPendienteTotal: "4500.00",
        enMora: 2,
        saldoEnMora: "1500.00",
        parciales: 3,
        pendientesAlDia: 1,
      },
    ]);

    await expect(
      contarSaldoCxcEnTx(tx, ctx, { now: AHORA, busqueda: null, vista: "TODAS" }),
    ).resolves.toEqual({
      total: 9,
      pendientes: 6,
      saldoPendienteTotal: "4500.00",
      enMora: 2,
      saldoEnMora: "1500.00",
      parciales: 3,
      pendientesAlDia: 1,
    });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const { sql, valores } = sqlDe(queryRaw);
    expect(sql).toContain("COUNT(*) FILTER (WHERE");
    // Money sums stay numeric then cross as Decimal(12,2) text (never a float).
    expect(sql).toContain('SUM(s."saldoPendiente"::numeric)');
    expect(sql).toContain("::numeric(12, 2)::text");
    // Mora predicate: the SAME SD day expression, fires at ONE full SD day.
    expect(sql).toContain("AT TIME ZONE 'America/Santo_Domingo'");
    expect(sql).toContain("> 0");
    // The client term is the board's own resolution (client plazo, 0 when absent).
    expect(sql).toContain('COALESCE(c."plazoCreditoDias", 0)');
    expect(valores).toContain(AHORA);
    expect(valores).toContain(ctx.empresaId);
    // No LIMIT/OFFSET: the KPIs and the bucket chips are global, not page-scoped.
    expect(sql).not.toContain("LIMIT");
    expect(sql).not.toContain("OFFSET");
  });

  it("carries the PARTIAL and PENDING-AT-DUE-DATE bucket counts in the SAME statement (chips never drift from the KPI)", async () => {
    const { tx, queryRaw } = txCon([
      {
        total: 9,
        pendientes: 6,
        saldoPendienteTotal: "4500.00",
        enMora: 2,
        saldoEnMora: "1500.00",
        parciales: 3,
        pendientesAlDia: 1,
      },
    ]);

    await contarSaldoCxcEnTx(tx, ctx, { now: AHORA, busqueda: "ana", vista: "TODAS" });

    const { sql } = sqlDe(queryRaw);
    const plantilla = plantillaDe(queryRaw);
    // Two ADDITIONAL COUNT(*) FILTER columns on the existing statement.
    expect(plantilla).toMatch(
      /COUNT\(\*\) FILTER \(WHERE \? AND \?\)::int\s+AS "parciales"/,
    );
    expect(plantilla).toMatch(
      /COUNT\(\*\) FILTER \(WHERE \? AND \?\)::int\s+AS "pendientesAlDia"/,
    );
    // ...built from the SAME mora/estado fragments the page selection uses.
    const textos = textosDeFragmentos(queryRaw);
    expect(
      textos.some((t) => t.includes('s."cobrosAplicados"::numeric > 0')),
    ).toBe(true);
    expect(
      textos.some((t) => t.includes("GREATEST(") && t.includes("NOT (")),
    ).toBe(true);
    // The statement still applies the search predicate and stays ONE query.
    expect(sql).toContain("ILIKE");
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it("falls back to zeroed KPI figures when the aggregate yields no row", async () => {
    const { tx } = txCon([]);
    await expect(
      contarSaldoCxcEnTx(tx, ctx, { now: AHORA, busqueda: null, vista: "TODAS" }),
    ).resolves.toEqual({
      total: 0,
      pendientes: 0,
      saldoPendienteTotal: "0.00",
      enMora: 0,
      saldoEnMora: "0.00",
      parciales: 0,
      pendientesAlDia: 0,
    });
  });
});

describe("consultarProximasAVencerEnTx (S12 side panel)", () => {
  it("selects the open receivables nearest their due date inside a bounded window", async () => {
    const { tx, queryRaw } = txCon([
      {
        facturaId: 11,
        clienteId: 4,
        clienteNombre: "Colmado Ana",
        saldoPendiente: "900.00",
        fechaEmision: AHORA,
        plazoCreditoDias: 30,
      },
    ]);

    await expect(
      consultarProximasAVencerEnTx(tx, ctx, { now: AHORA, limite: 5 }),
    ).resolves.toHaveLength(1);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const { sql, valores } = sqlDe(queryRaw);
    // Only genuinely collectable invoices.
    expect(sql).toContain('s."saldoPendiente"::numeric > 0');
    expect(sql).toContain('s."cobrosAplicados"::numeric < s."total"::numeric');
    // Nearest due in EITHER direction, on the SD calendar, bounded both ways.
    expect(sql).toContain("BETWEEN");
    expect(sql).toContain("ABS(");
    expect(sql).toContain("ORDER BY");
    expect(valores).toContain(-30);
    expect(valores).toContain(7);
    expect(valores).toContain(5);
    // Tenant pins preserved on the fragment and the client join.
    expect(sql).toContain('c."empresaId" =');
    expect(valores).toContain(ctx.empresaId);
  });
});

describe("consultarDetalleCxcEnTx (S13 per-invoice header)", () => {
  it("embeds the ONE canonical fragment narrowed to the invoice, tenant-pinned end to end", async () => {
    const { tx, queryRaw } = txCon([
      {
        facturaId: 12,
        clienteId: 3,
        ncf: "B0200001218",
        correlativoInterno: "FAC-001218",
        fechaEmision: AHORA,
        total: "82500.00",
        cobrosAplicados: "0.00",
        saldoPendiente: "82500.00",
        clienteNombre: "Ana Martínez",
        clienteIdentificacionFiscal: "123-45678-9",
        clienteTipoCliente: "CREDITO",
        plazoCreditoDias: 30,
      },
    ]);

    const detalle = await consultarDetalleCxcEnTx(tx, ctx, 12);

    expect(detalle?.facturaId).toBe(12);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const { sql, valores } = sqlDe(queryRaw);
    // ONE balance formula: the canonical fragment rides verbatim — only an
    // APLICADO cobro / a committed refund / a VIGENTE note move the balance.
    expect(sql).toContain(`"estado" = 'APLICADO'`);
    expect(sql).toContain(`"estado" IN ('REGISTRADO', 'APLICADO')`);
    expect(sql).toContain(`f."estado" = 'VIGENTE'`);
    // ... and no SECOND formula: no correlated per-invoice SUM statement.
    expect(sql).not.toContain("SELECT SUM");
    // The invoice narrowing plus the three tenant pins (fragment, FACTURA, CLIENTE).
    expect(sql).toContain('s."facturaId" =');
    expect(sql).toContain('f."empresaId" =');
    expect(sql).toContain('c."empresaId" =');
    expect(valores).toContain(12);
    expect(valores).toContain(ctx.empresaId);
    // Header projection: NCF/correlativo, client identity/type and the credit term.
    expect(sql).toContain('f."ncf"');
    expect(sql).toContain('f."correlativoInterno"');
    expect(sql).toContain('c."identificacionFiscal"');
    expect(sql).toContain('c."tipoCliente"::text');
    expect(sql).toContain('COALESCE(c."plazoCreditoDias", 0)');
    // Money crosses as Decimal(12,2) text of the canonical columns (never a float).
    expect(sql).toContain('s."total"');
    expect(sql).toContain('s."cobrosAplicados"');
    expect(sql).toContain('s."saldoPendiente"');
    // A single invoice by id: no paging tail.
    expect(sql).not.toContain("LIMIT");
    expect(sql).not.toContain("OFFSET");
  });

  it("returns null for a missing, foreign or non-VIGENTE invoice", async () => {
    const { tx } = txCon([]);
    await expect(consultarDetalleCxcEnTx(tx, ctx, 99)).resolves.toBeNull();
  });
});
