/**
 * Integration — the global margin set/clear use case against the real DB
 * (feature pricing-margin T3, S3/S8): history-preserving save through the RLS
 * wall.
 *
 * Proves:
 *   - with no row the reader returns null; an Administrador's SET opens ONE row
 *     (version 1, activa) and writes ONE ACTUALIZAR audit row;
 *   - setting the same value again is a no-op (no row, no audit);
 *   - CHANGING the value closes the old window (version bumped) and opens a
 *     new row from the change instant, with one audit row;
 *   - CLEAR closes the active window, opens nothing, writes one audit row, and
 *     the shared reader then returns null; clearing again is a no-op;
 *   - an invalid value is refused with zero writes;
 *   - a non-admin session is refused BY THE DATABASE (RLS policy
 *     configempresa_update, migration 20261116100000): zero changes, surfaced
 *     as TEN_OPS_NO_AUTORIZADO for both set and clear.
 */

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { guardarMargenGlobal } from "@/modules/tenant/application/gestion-margen-global";
import { leerMargenGlobalEnTx } from "@/shared/infrastructure/margen-global-config";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const AHORA = new Date("2026-12-06T12:00:00.000Z");
const DESPUES = new Date("2026-12-06T13:00:00.000Z");

describe("guardarMargenGlobal (real DB, RLS on)", () => {
  let fx: TenantFixture;
  let ctxAdmin: TenantCtx;
  let ctxOperador: TenantCtx;

  const margenRows = async (empresaId: number) =>
    getHarnessDb().configuracionEmpresa.findMany({
      where: { empresaId, clave: "MARGEN_GLOBAL_PCT" },
      orderBy: { vigenciaInicio: "asc" },
    });

  const auditoriaCount = async (empresaId: number) =>
    getHarnessDb().movimientoAuditoria.count({
      where: { empresaId, entidad: "ConfiguracionEmpresa" },
    });

  const leerMargen = (ctx: TenantCtx, fecha: Date) =>
    withTenantTransaction(ctx, (tx) => leerMargenGlobalEnTx(tx, ctx.empresaId, fecha));

  beforeEach(async () => {
    fx = await seedTenantFixture();
    ctxAdmin = {
      empresaId: fx.empresaA.id,
      sucursalId: fx.sucursalA1.id,
      usuarioId: fx.usuarios.adminA.id,
      esAdmin: true,
    };
    ctxOperador = { ...ctxAdmin, esAdmin: false };
  });

  it("reads null when no margin was ever set", async () => {
    expect(await leerMargen(ctxAdmin, AHORA)).toBeNull();
  });

  it("SET with no row opens one active row (version 1) and one audit row", async () => {
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, "30.50", null, AHORA),
    );
    expect(r).toEqual({ ok: true, data: { valor: "30.5", cambioAplicado: true } });
    const filas = await margenRows(fx.empresaA.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.valor).toBe("30.5");
    expect(filas[0]!.version).toBe(1);
    expect(filas[0]!.activa).toBe(true);
    expect(filas[0]!.vigenciaInicio).toEqual(AHORA);
    expect(await auditoriaCount(fx.empresaA.id)).toBe(1);
    expect(await leerMargen(ctxAdmin, DESPUES)).toBe("30.5");
  });

  it("setting the same value again is a no-op (no new row, no audit)", async () => {
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "30", null, AHORA));
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, "30.00", 1, DESPUES),
    );
    expect(r).toEqual({ ok: true, data: { valor: "30", cambioAplicado: false } });
    expect(await margenRows(fx.empresaA.id)).toHaveLength(1);
    expect(await auditoriaCount(fx.empresaA.id)).toBe(1);
  });

  it("CHANGE closes the old window and opens a new row from the change instant", async () => {
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "30", null, AHORA));
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, "35", 1, DESPUES),
    );
    expect(r.ok).toBe(true);
    const [vieja, nueva] = await margenRows(fx.empresaA.id);
    expect(vieja!.valor).toBe("30");
    expect(vieja!.vigenciaFin).toEqual(DESPUES);
    expect(vieja!.version).toBe(2);
    expect(nueva!.valor).toBe("35");
    expect(nueva!.vigenciaInicio).toEqual(DESPUES);
    expect(nueva!.activa).toBe(true);
    expect(await auditoriaCount(fx.empresaA.id)).toBe(2);
    expect(await leerMargen(ctxAdmin, new Date("2026-12-07T00:00:00.000Z"))).toBe("35");
    // History stays readable: before the change the old value governed.
    expect(await leerMargen(ctxAdmin, new Date("2026-12-06T12:30:00.000Z"))).toBe("30");
  });

  it("CLEAR closes the window, opens nothing, audits once, and the reader returns null", async () => {
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "30", null, AHORA));
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, null, 1, DESPUES),
    );
    expect(r).toEqual({ ok: true, data: { valor: null, cambioAplicado: true } });
    const filas = await margenRows(fx.empresaA.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.vigenciaFin).toEqual(DESPUES);
    expect(filas[0]!.activa).toBe(false);
    expect(filas[0]!.version).toBe(2);
    expect(await auditoriaCount(fx.empresaA.id)).toBe(2);
    // Null even at the exact closing instant (the row is inactive).
    expect(await leerMargen(ctxAdmin, DESPUES)).toBeNull();
    expect(await leerMargen(ctxAdmin, new Date("2026-12-07T00:00:00.000Z"))).toBeNull();
  });

  it("clearing when there is no margin is a no-op (no audit)", async () => {
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, null, null, AHORA),
    );
    expect(r).toEqual({ ok: true, data: { valor: null, cambioAplicado: false } });
    expect(await margenRows(fx.empresaA.id)).toHaveLength(0);
    expect(await auditoriaCount(fx.empresaA.id)).toBe(0);
  });

  it("SET after a CLEAR in the same millisecond never violates the compound unique", async () => {
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "30", null, AHORA));
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, null, 1, AHORA));
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, "40", null, AHORA),
    );
    expect(r.ok).toBe(true);
    const inicios = (await margenRows(fx.empresaA.id)).map((f) => f.vigenciaInicio.getTime());
    expect(new Set(inicios).size).toBe(inicios.length);
    expect(inicios).toContain(AHORA.getTime() + 1);
  });

  it("refuses an invalid value with zero writes", async () => {
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, "1000", null, AHORA),
    );
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_INVALIDO");
    expect(await margenRows(fx.empresaA.id)).toHaveLength(0);
    expect(await auditoriaCount(fx.empresaA.id)).toBe(0);
  });

  it("a stale expected version is refused with TEN_MARGEN_GLOBAL_CONFLICTO and writes nothing", async () => {
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "30", null, AHORA));
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "35", 1, DESPUES));
    const antes = await margenRows(fx.empresaA.id);
    const audAntes = await auditoriaCount(fx.empresaA.id);
    // A second admin still holds the screen of version 1 (the row is now version 2).
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, "50", 1, new Date("2026-12-06T14:00:00.000Z")),
    );
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    expect(await margenRows(fx.empresaA.id)).toEqual(antes);
    expect(await auditoriaCount(fx.empresaA.id)).toBe(audAntes);
  });

  it("an old screen's version never matches a LATER row (no ABA lost update)", async () => {
    // Admin A loaded row X at version 1. Admin B changes it (new row Y), then
    // A saves with the version it saw.
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "30", null, AHORA));
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "40", 1, DESPUES));
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, "50", 1, new Date("2026-12-06T14:00:00.000Z")),
    );
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    const filas = await margenRows(fx.empresaA.id);
    expect(filas.map((f) => f.valor)).toEqual(["30", "40"]);
    expect(filas[1]!.version).toBeGreaterThan(1);
  });

  it("two parallel FIRST saves: one wins, the other conflicts; never two active rows", async () => {
    const [a, b] = await Promise.all([
      withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "30", null, AHORA)),
      withTenantTransaction(ctxAdmin, (tx) =>
        guardarMargenGlobal(tx, ctxAdmin, "40", null, new Date(AHORA.getTime() + 5)),
      ),
    ]);
    const resultados = [a, b];
    expect(resultados.filter((r) => r.ok)).toHaveLength(1);
    expect(
      resultados.filter((r) => !r.ok && r.code === "TEN_MARGEN_GLOBAL_CONFLICTO"),
    ).toHaveLength(1);
    const activas = (await margenRows(fx.empresaA.id)).filter((f) => f.activa);
    expect(activas).toHaveLength(1);
  });

  it("parallel first saves where the lock LOSER has the EARLIER ahora: one ok, one active row", async () => {
    const tarde = new Date(AHORA.getTime() + 500);
    // B (later ahora) holds the lock; A (earlier ahora) starts while B is still
    // open, waits on the advisory lock, and only reads after B has committed.
    // A must start OUTSIDE B's callback: a nested withTenantTransaction call is
    // refused (same async context), so B signals once it holds the lock and the
    // test body starts A from its own context.
    let avisarLockTomado!: () => void;
    const lockTomado = new Promise<void>((resolve) => {
      avisarLockTomado = resolve;
    });
    const ganadorP = withTenantTransaction(ctxAdmin, async (tx) => {
      const r = await guardarMargenGlobal(tx, ctxAdmin, "40", null, tarde);
      avisarLockTomado();
      await new Promise((resolve) => setTimeout(resolve, 300));
      return r;
    });
    await lockTomado;
    const perdedorP = withTenantTransaction(ctxAdmin, (tx2) =>
      guardarMargenGlobal(tx2, ctxAdmin, "30", null, AHORA),
    );
    const [ganador, r2] = await Promise.all([ganadorP, perdedorP]);
    expect(ganador.ok).toBe(true);
    expect(!r2.ok && r2.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    const abiertas = (await margenRows(fx.empresaA.id)).filter(
      (f) => f.activa && f.vigenciaFin.getTime() === new Date("2099-12-31T23:59:59.000Z").getTime(),
    );
    expect(abiertas).toHaveLength(1);
    expect(abiertas[0]!.valor).toBe("40");
  });

  it("expecting no row (null) while one exists is refused with TEN_MARGEN_GLOBAL_CONFLICTO", async () => {
    await withTenantTransaction(ctxAdmin, (tx) => guardarMargenGlobal(tx, ctxAdmin, "30", null, AHORA));
    const r = await withTenantTransaction(ctxAdmin, (tx) =>
      guardarMargenGlobal(tx, ctxAdmin, "35", null, DESPUES),
    );
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    expect(await margenRows(fx.empresaA.id)).toHaveLength(1);
  });

  it("a non-admin session is refused BY THE DATABASE for set and clear (second wall)", async () => {
    await getHarnessDb().configuracionEmpresa.create({
      data: {
        empresaId: fx.empresaA.id,
        clave: "MARGEN_GLOBAL_PCT",
        valor: "30",
        vigenciaInicio: new Date("2026-01-01T00:00:00.000Z"),
        vigenciaFin: new Date("2099-12-31T23:59:59.000Z"),
        activa: true,
      },
    });
    const set = await withTenantTransaction(ctxOperador, (tx) =>
      guardarMargenGlobal(tx, ctxOperador, "50", 1, AHORA),
    );
    const clear = await withTenantTransaction(ctxOperador, (tx) =>
      guardarMargenGlobal(tx, ctxOperador, null, 1, AHORA),
    );
    expect(!set.ok && set.code).toBe("TEN_OPS_NO_AUTORIZADO");
    expect(!clear.ok && clear.code).toBe("TEN_OPS_NO_AUTORIZADO");
    const filas = await margenRows(fx.empresaA.id);
    expect(filas.map((f) => f.valor)).toEqual(["30"]);
    expect(filas[0]!.activa).toBe(true);
    expect(filas[0]!.version).toBe(1);
    expect(await auditoriaCount(fx.empresaA.id)).toBe(0);
  });
});
