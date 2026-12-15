/**
 * Cobros application — the board serving mode's bucket fold (cobros-bucket-filter
 * S2/S3, design D-3).
 *
 * The repository is mocked: what is pinned here is the APPLICATION contract, not
 * SQL. Two rules live in this file and nowhere else:
 *
 *   1. the chip counters are the ONE count statement's figures, mapped once
 *      (`enMora` → `enMora`, `parciales` → `parcial`, `pendientesAlDia` →
 *      `pendiente`, `pendientes` → `todas`), so the chips, the KPI strip and the
 *      pagination metadata can never disagree;
 *   2. when a bucket is selected the pagination metadata is BUCKET-SCOPED
 *      (`total` = that bucket's count, `totalPages` derived from it), so a bucket
 *      with 3 rows never claims 8 pages; `TODAS` keeps the previous numbers
 *      byte-for-byte.
 *
 * Scope is not re-decided here: the same calls, the same `withTenantTransaction`
 * boundary, no branch widening (S5).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { PAGINA_MAXIMA } from "@/lib/paginacion";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  consultarSaldoCxcPaginado,
  type ConsultarSaldoCxcPaginaInput,
  type SaldoCxCVistaPagina,
} from "./consultar-saldo-cxc";
import {
  consultarProximasAVencerEnTx,
  consultarSaldoCxcTableroEnTx,
  contarSaldoCxcEnTx,
  leerTerminosCreditoEnTx,
} from "../infrastructure/saldo-cxc.repository";

jest.mock("../infrastructure/saldo-cxc.repository", () => ({
  LIMITE_PROXIMAS_A_VENCER: 5,
  contarSaldoCxcEnTx: jest.fn(),
  consultarSaldoCxcTableroEnTx: jest.fn(),
  consultarProximasAVencerEnTx: jest.fn(),
  leerTerminosCreditoEnTx: jest.fn(),
  consultarSaldoCxcEnTx: jest.fn(),
}));

const contar = jest.mocked(contarSaldoCxcEnTx);
const tablero = jest.mocked(consultarSaldoCxcTableroEnTx);
const proximas = jest.mocked(consultarProximasAVencerEnTx);
const terminos = jest.mocked(leerTerminosCreditoEnTx);

const tx = {} as unknown as PrismaTx;
const ctx: TenantCtx = { empresaId: 4, sucursalId: 5, usuarioId: 6, esAdmin: true };
const AHORA = new Date("2026-04-15T14:00:00.000Z");

/** The ONE count statement's output for a tenant with 3 mora / 2 parcial / 5 pendientes. */
const CONTEO = {
  total: 12,
  pendientes: 10,
  saldoPendienteTotal: "5000.00",
  enMora: 3,
  saldoEnMora: "1500.00",
  parciales: 2,
  pendientesAlDia: 5,
};

beforeEach(() => {
  contar.mockReset();
  tablero.mockReset();
  proximas.mockReset();
  terminos.mockReset();
  contar.mockResolvedValue(CONTEO);
  tablero.mockResolvedValue([]);
  proximas.mockResolvedValue([]);
  terminos.mockResolvedValue(new Map());
});

async function servir(
  input: ConsultarSaldoCxcPaginaInput = {},
): Promise<SaldoCxCVistaPagina> {
  const r = await consultarSaldoCxcPaginado(tx, ctx, { now: AHORA, ...input });
  if (!r.ok) throw new Error(`esperaba ok, recibí ${r.code}`);
  return r.data;
}

describe("consultarSaldoCxcPaginado — contadores (S3: one coherent number set)", () => {
  it("maps the ONE count statement onto the four chip counters", async () => {
    const pagina = await servir();

    expect(pagina.contadores).toEqual({
      enMora: 3,
      parcial: 2,
      pendiente: 5,
      todas: 10,
    });
    // The KPI strip keeps reading the same figures (S3: the chip does not move it).
    expect(pagina.resumen).toEqual({
      totalPendiente: "5000.00",
      facturasPendientes: 10,
      enMora: 3,
      saldoEnMora: "1500.00",
    });
    // Exactly ONE count statement serves chips + KPI + pagination.
    expect(contar).toHaveBeenCalledTimes(1);
  });

  it("leaves the board WITHOUT a vista byte-identical (TODAS = the previous numbers)", async () => {
    const pagina = await servir({ pageSize: 4 });

    expect(pagina.total).toBe(10);
    expect(pagina.totalPages).toBe(3);
    expect(tablero).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({ now: AHORA, busqueda: null, vista: "TODAS" }),
    );
    expect(contar).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({ now: AHORA, busqueda: null, vista: "TODAS" }),
    );
  });
});

describe("consultarSaldoCxcPaginado — page ceiling (PAGINA_MAXIMA)", () => {
  it("serves the last allowed page with the matching bounded offset", async () => {
    const pagina = await servir({ page: PAGINA_MAXIMA, pageSize: 25 });

    expect(pagina.page).toBe(PAGINA_MAXIMA);
    expect(tablero).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({
        pag: { offset: (PAGINA_MAXIMA - 1) * 25, limit: 25 },
      }),
    );
  });

  it("clamps a page above PAGINA_MAXIMA to PAGINA_MAXIMA", async () => {
    const pagina = await servir({ page: PAGINA_MAXIMA + 1, pageSize: 25 });

    expect(pagina.page).toBe(PAGINA_MAXIMA);
    expect(tablero).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({
        pag: { offset: (PAGINA_MAXIMA - 1) * 25, limit: 25 },
      }),
    );
  });

  it("still floors absent/zero/negative pages to 1 (previous behavior)", async () => {
    expect((await servir({})).page).toBe(1);
    expect((await servir({ page: 0 })).page).toBe(1);
    expect((await servir({ page: -5 })).page).toBe(1);
  });
});

describe("consultarSaldoCxcPaginado — bucket-scoped pagination (S3/D-3)", () => {
  it.each([
    ["EN_MORA", 3],
    ["PARCIAL", 2],
    ["PENDIENTE", 5],
    ["TODAS", 10],
  ] as const)(
    "serves %s with its OWN total and page count",
    async (vista, esperado) => {
      // pageSize 2 → the bucket's count decides how many pages exist.
      const pagina = await servir({ vista, pageSize: 2 });

      expect(pagina.total).toBe(esperado);
      expect(pagina.totalPages).toBe(Math.ceil(esperado / 2));
      // The counters are NEVER narrowed by the selected bucket (S3: a chip shows
      // the whole-tenant count of its bucket, not the filtered page's).
      expect(pagina.contadores).toEqual({
        enMora: 3,
        parcial: 2,
        pendiente: 5,
        todas: 10,
      });
    },
  );

  it("carries the selected vista into BOTH reads and never into the unfiltered panel", async () => {
    await servir({ vista: "EN_MORA", busqueda: "ana" });

    expect(tablero).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({ vista: "EN_MORA", busqueda: "ana" }),
    );
    expect(contar).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({ vista: "EN_MORA", busqueda: "ana" }),
    );
    // S3: «Próximas a vencer» stays unfiltered — no vista in its options at all.
    expect(proximas).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.not.objectContaining({ vista: expect.anything() }),
    );
  });
});
