/**
 * Integration — the FIRST TASA_ITBIS save under the EMPRESA row lock
 * (hardening slice C3, design D12) against the real `systemfact_test` DB
 * (app role, RLS on).
 *
 * The bug: `actual` was read before ANY lock, and the only unique is
 * `(empresaId, clave, vigenciaInicio)` — there is no single-open-window
 * constraint — so two concurrent first saves with DISTINCT timestamps both
 * read `null` and both inserted a far-future open window (no P2002, no
 * error, silently two open windows). The fix takes the EMPRESA row lock at
 * the TOP of `guardarTasasItbis`, before `leerTasaItbisConfigEnTx`.
 *
 * Determinism protocol (the deactivation-races gate pattern): the winner's
 * transaction runs its whole use case and parks OPEN (writes done, nothing
 * committed) behind a gate. The loser then runs against it:
 *  - unfixed code: the loser's read never blocks (no anchor exists), it
 *    reads `null` while the winner's row is still invisible, and BOTH
 *    commit far-future rows → the "exactly one open window" assertion fails
 *    SEMANTICALLY (observed: two) — a real RED, not a timeout;
 *  - fixed code: the loser parks on the winner's `FOR UPDATE` of the EMPRESA
 *    row (confirmed via `pg_stat_activity`), and only after the winner
 *    commits does it re-read — then it sees the committed window and takes
 *    the normal close-and-reopen path, so the final state has ONE open row.
 *
 * Outcome note pinned here deliberately: with distinct loser timestamps the
 * serialized loser legitimately SUCCEEDS as a later edit (that is correct
 * history-preserving behavior — the version check protects the close). The
 * typed-conflict refusal only materializes for the same-millisecond
 * double-submit, already pinned by config-tasas-edit's compound-unique and
 * lost-race tests. The invariant this suite owns is: NEVER two open windows.
 */

import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { guardarTasasItbis } from "@/modules/tenant/application/gestion-configuracion";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const VIGENCIA_FIN_LEJANO = new Date("2099-12-31T23:59:59.000Z");
// Distinct timestamps, loser later, both in the past inside the far-future span.
const AHORA_1 = new Date("2026-11-16T12:00:00.000Z");
const AHORA_2 = new Date("2026-11-16T12:01:00.000Z");

describe("guardarTasasItbis: first save serialized on the EMPRESA lock (D12)", () => {
  let fx: TenantFixture;
  let ctxAdmin: TenantCtx;

  const abiertas = async () =>
    getHarnessDb().configuracionEmpresa.count({
      where: {
        empresaId: fx.empresaA.id,
        clave: "TASA_ITBIS",
        activa: true,
        vigenciaFin: VIGENCIA_FIN_LEJANO,
      },
    });

  beforeEach(async () => {
    fx = await seedTenantFixture();
    ctxAdmin = {
      empresaId: fx.empresaA.id,
      sucursalId: fx.sucursalA1.id,
      usuarioId: fx.usuarios.adminA.id,
      esAdmin: true,
    };
    // First-save state: the empresa has NO TASA_ITBIS window at all
    // (the shared fixture seeds one; this suite owns the empty case).
    await getHarnessDb().configuracionEmpresa.deleteMany({
      where: { empresaId: fx.empresaA.id, clave: "TASA_ITBIS" },
    });
    expect(await abiertas()).toBe(0);
  });

  /** Run `guardarTasasItbis` in a tenant tx kept OPEN (uncommitted) behind a gate. */
  function retenerPrimeraGuardada(valor: string, ahora: Date) {
    let liberar!: () => void;
    const compuerta = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    let marcarListo!: () => void;
    const listo = new Promise<void>((resolve) => {
      marcarListo = resolve;
    });
    const resultado = withTenantTransaction(ctxAdmin, async (tx) => {
      try {
        const r = await guardarTasasItbis(tx, ctxAdmin, valor, ahora);
        marcarListo();
        await compuerta;
        return r;
      } catch (err) {
        marcarListo();
        throw err;
      }
    });
    return { listo, liberar, resultado };
  }

  /** Poll `pg_stat_activity` until a backend (not the poller) waits on a lock. */
  async function hayAlguienParkado(): Promise<boolean> {
    for (let i = 0; i < 100; i += 1) {
      const filas = await getHarnessDb().$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND wait_event IS NOT NULL
          AND datname = current_database() AND pid <> pg_backend_pid()`;
      if ((filas[0]?.n ?? 0) > 0) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  }

  it("two concurrent FIRST saves with distinct timestamps: NEVER two open windows", async () => {
    const primera = retenerPrimeraGuardada("18,16,0", AHORA_1);
    await primera.listo; // its write exists but is NOT committed yet

    const segundaP = withTenantTransaction(ctxAdmin, (tx) =>
      guardarTasasItbis(tx, ctxAdmin, "18,16,0,7", AHORA_2),
    );
    // Observation only (the invariant decides): with the anchor the loser is
    // parked on a lock while the winner holds the transaction open.
    const parkado = await hayAlguienParkado();

    primera.liberar();
    const [r1, r2] = await Promise.all([primera.resultado, segundaP]);

    // THE invariant (S13/D12): two concurrent first saves never leave two
    // open windows. On unfixed code the loser read `null` while the winner
    // was still open and committed a SECOND far-future window → RED here.
    expect(await abiertas()).toBe(1);
    // Both results stay typed results (ok or the existing conflict code).
    for (const r of [r1, r2]) {
      if (!r.ok) expect(r.code).toBe("TEN_CONCURRENCIA_CONFLICTO");
    }
    // Serialization witness: with the anchor the loser parked on the winner's
    // EMPRESA lock while its transaction stayed open.
    expect(parkado).toBe(true);
  }, 30_000);

  it("a first save then a second save keeps ONE open window and the history chain", async () => {
    // Ordinary (non-racy) control: the serialized loser behaves exactly like
    // this sequential pair — close the committed window, open one new.
    const a = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarTasasItbis(tx, ctxAdmin, "18,16,0", AHORA_1),
    );
    expect(a.ok).toBe(true);
    const b = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarTasasItbis(tx, ctxAdmin, "18,16,0,7", AHORA_2),
    );
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.data.cambioAplicado).toBe(true);

    const filas = await getHarnessDb().configuracionEmpresa.findMany({
      where: { empresaId: fx.empresaA.id, clave: "TASA_ITBIS" },
      orderBy: { vigenciaInicio: "asc" },
    });
    expect(filas).toHaveLength(2);
    const [primera, segunda] = filas;
    expect(primera!.vigenciaInicio).toEqual(AHORA_1);
    expect(primera!.vigenciaFin).toEqual(AHORA_2);
    expect(segunda!.vigenciaInicio).toEqual(AHORA_2);
    expect(segunda!.vigenciaFin).toEqual(VIGENCIA_FIN_LEJANO);
    expect(await abiertas()).toBe(1);
  });
});
