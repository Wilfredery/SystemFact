/**
 * Integration — the ULTIMA_ACTIVA race under the EMPRESA `FOR NO KEY UPDATE`
 * anchor (hardening slice C3, design D13) against the real `systemfact_test`
 * DB (app role, RLS on).
 *
 * The bug: `cambiarEstadoSucursal` locked ONLY the target SUCURSAL row and the
 * active-branch count ran unlocked, so two concurrent deactivations of the
 * last two active branches both read `2` and both committed → zero active
 * branches. The fix takes the EMPRESA row lock with FOR NO KEY UPDATE at the
 * TOP of the use case (design round 3: the SUCURSAL-set FOR UPDATE and the
 * plain EMPRESA FOR UPDATE variants were both rejected by Judgment Day for
 * deadlock; NO KEY UPDATE conflicts with itself and with the money paths'
 * FOR UPDATE but stays compatible with every FK FOR KEY SHARE — the audit
 * INSERT, PAGO, USUARIO).
 *
 * Determinism protocol (semantic, no scheduler dependence):
 *  - (a) the winner is parked INSIDE its open transaction after its deactivation
 *    wrote (retener gate). The loser is started, and the test RACES two facts:
 *    "the loser already finished" (the pre-fix world: nothing blocks it) vs
 *    "the loser is parked on a lock" (the fixed world). Whichever arrives
 *    first decides nothing about the assertion — the invariant
 *    "exactly one deactivation commits; an active branch always remains" is
 *    checked after both complete, so RED fails SEMANTICALLY (0 branches left),
 *    not on a poll timeout.
 *  - (b)/(c) mirror the existing `sucursal-activar.integration.test.ts` races
 *    (move/switch into X vs deactivation of X, both arrival orders) and prove
 *    the new EMPRESA NO KEY UPDATE anchor introduces NO deadlock (40P01 would
 *    reject the transaction and fail the run) and keeps the same invariant:
 *    never an ACTIVE user on an INACTIVE branch.
 */

import { randomUUID } from "node:crypto";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { cambiarEstadoSucursal } from "@/modules/tenant/application/estado-sucursal";
import { moverUsuarioDeSucursal } from "@/modules/tenant/application/gestion-usuarios";
import { cambiarSucursalActiva } from "@/modules/tenant/application/cambiarSucursalActiva";
import {
  TEN_SUCURSAL_CON_USUARIOS,
  TEN_SUCURSAL_NO_VALIDA,
  TEN_SUCURSAL_ULTIMA_ACTIVA,
} from "@/modules/tenant/domain/errors";
import { ROLES_GESTION_USUARIOS } from "@/modules/tenant/http/shared";
import {
  getHarnessDb,
  nombreUsuarioFixture,
  seedTenantFixture,
  type TenantFixture,
} from "./setup/fixtures";

const db = () => getHarnessDb();

describe("cambiarEstadoSucursal: ULTIMA_ACTIVA bajo el anchor EMPRESA NO KEY UPDATE (D13)", () => {
  let fx: TenantFixture;
  let rolAdminId: number;
  let rolOperadorId: number;

  async function findOrCreateRol(nombre: string): Promise<number> {
    const existente = await db().rol.findFirst({ where: { nombre, activo: true } });
    if (existente !== null) return existente.id;
    return (await db().rol.create({ data: { nombre, descripcion: `D13 ${nombre}` } })).id;
  }

  async function crearSucursal(nombre: string, activa = true): Promise<number> {
    return (
      await db().sucursal.create({
        data: { empresaId: fx.empresaA.id, nombre, direccion: "x", telefono: "0", activa },
        select: { id: true },
      })
    ).id;
  }

  async function crearUsuario(sucursalId: number, tag: string, rolId: number): Promise<number> {
    return (
      await db().usuario.create({
        data: {
          empresaId: fx.empresaA.id,
          sucursalId,
          nombre: tag,
          nombreUsuario: await nombreUsuarioFixture(fx.empresaA.id, tag),
          passwordHash: "test-hash",
          activo: true,
          roles: { create: { rolId } },
        },
        select: { id: true },
      })
    ).id;
  }

  beforeEach(async () => {
    fx = await seedTenantFixture();
    rolAdminId = await findOrCreateRol("Administrador");
    rolOperadorId = await findOrCreateRol("Operador");
  });

  const sucursalActiva = async (id: number) =>
    db().sucursal.findUniqueOrThrow({ where: { id }, select: { activa: true, version: true } });
  const activasDeA = async () =>
    db().sucursal.count({ where: { empresaId: fx.empresaA.id, activa: true } });

  /**
   * True once some backend (excluding the poller) is parked on a lock, polled
   * up to `intentos` times every 20 ms. Evidence of the anchor, never the
   * decision: the outcome assertions below hold for both fixed and unfixed
   * code paths.
   */
  async function esperarPark(intentos: number): Promise<boolean> {
    for (let i = 0; i < intentos; i += 1) {
      const filas = await db().$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND wait_event IS NOT NULL
          AND datname = current_database() AND pid <> pg_backend_pid()`;
      if ((filas[0]?.n ?? 0) > 0) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  }

  /**
   * Run `cambiarEstadoSucursal` in its own tenant transaction and park the
   * transaction OPEN (all its writes done, nothing committed) until the gate
   * releases — the deactivation-races protocol.
   */
  function retenerDesactivacion(ctx: TenantCtx, sucursalId: number) {
    let liberar!: () => void;
    const compuerta = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    let marcarListo!: () => void;
    const listo = new Promise<void>((resolve) => {
      marcarListo = resolve;
    });
    const resultado = withTenantTransaction(ctx, async (tx) => {
      try {
        const r = await cambiarEstadoSucursal(tx, ctx, {
          sucursalId,
          activa: false,
          versionEsperada: 1,
        });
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

  // --- (a) the last-two-active-branches race ---------------------------------

  it("(a) two concurrent deactivations of the last two active branches: one wins, one TEN_SUCURSAL_ULTIMA_ACTIVA, one branch stays active", async () => {
    // Leave exactly two active branches: X and Y. The session branch (A1) and
    // A2 go inactive via the trusted harness client; X and Y are empty, so the
    // only blocker that can ever apply to their deactivation is ULTIMA_ACTIVA.
    await db().sucursal.updateMany({
      where: { id: { in: [fx.sucursalA1.id, fx.sucursalA2.id] } },
      data: { activa: false },
    });
    const x = await crearSucursal(`D13-X-${randomUUID().slice(0, 8)}`);
    const y = await crearSucursal(`D13-Y-${randomUUID().slice(0, 8)}`);
    expect(await activasDeA()).toBe(2);

    const ctx: TenantCtx = {
      empresaId: fx.empresaA.id,
      sucursalId: fx.sucursalA1.id, // session branch is neither target → no PROPIA
      usuarioId: fx.usuarios.adminA.id,
      esAdmin: true,
    };

    // Winner parks INSIDE its open tx (deactivation written, nothing committed).
    const primera = retenerDesactivacion(ctx, x);
    await primera.listo;
    const segundaP = withTenantTransaction(ctx, (tx) =>
      cambiarEstadoSucursal(tx, ctx, { sucursalId: y, activa: false, versionEsperada: 1 }),
    );
    // Park observation (evidence, not the decision): fixed code parks the loser
    // on the EMPRESA anchor; unfixed code lets it finish against the stale
    // count. The invariant below decides either way, so RED fails semantically.
    const parqueado = await Promise.race([
      esperarPark(75).then(() => "lock" as const),
      segundaP.then(() => "termino" as const),
    ]);
    void parqueado;
    primera.liberar();
    const [r1, r2] = await Promise.all([primera.resultado, segundaP]);

    const exitos = [r1, r2].filter((r) => r.ok);
    expect(exitos).toHaveLength(1);
    const rechazado = [r1, r2].find((r) => !r.ok);
    expect(rechazado && !rechazado.ok && rechazado.code).toBe(TEN_SUCURSAL_ULTIMA_ACTIVA);
    // The invariant: the company NEVER ends with zero active branches, and the
    // refused deactivation wrote nothing (Y active at its original version).
    expect(await activasDeA()).toBe(1);
    expect(await sucursalActiva(y)).toEqual({ activa: true, version: 1 });
    expect((await sucursalActiva(x)).activa).toBe(false);
  }, 30_000);

  // --- (b) deactivation vs moverUsuarioDeSucursal: no deadlock ---------------

  it("(b) deactivation of X vs moving a user into X: both complete without deadlock; never an ACTIVE user on an INACTIVE branch", async () => {
    for (let i = 0; i < 3; i += 1) {
      const x = await crearSucursal(`D13-b-${i}`);
      const usuarioId = await crearUsuario(fx.sucursalA1.id, `b${i}-${randomUUID().slice(0, 6)}`, rolOperadorId);
      const ctx: TenantCtx = {
        empresaId: fx.empresaA.id,
        sucursalId: fx.sucursalA1.id,
        usuarioId: fx.usuarios.adminA.id,
        esAdmin: true,
      };
      const mover = () =>
        withTenantTransaction(ctx, (tx) =>
          moverUsuarioDeSucursal(
            tx,
            ctx,
            { usuarioId, sucursalDestinoId: x, versionEsperada: 1 },
            ROLES_GESTION_USUARIOS,
          ),
        );
      const baja = () =>
        withTenantTransaction(ctx, (tx) =>
          cambiarEstadoSucursal(tx, ctx, { sucursalId: x, activa: false, versionEsperada: 1 }),
        );
      const [resMover, resBaja] =
        i % 2 === 0
          ? await Promise.all([mover(), baja()])
          : await Promise.all([baja(), mover()]).then(([b, m]) => [m, b] as const);

      // A deadlock (40P01) rejects the transaction and fails this line.
      // Exactly one wins, the same outcome the pre-anchor race had.
      expect([resMover.ok, resBaja.ok].filter(Boolean)).toHaveLength(1);
      const sucursal = await sucursalActiva(x);
      const usuario = await db().usuario.findUniqueOrThrow({
        where: { id: usuarioId },
        select: { sucursalId: true, activo: true },
      });
      if (resMover.ok) {
        expect(resBaja.ok).toBe(false);
        expect(!resBaja.ok && resBaja.code).toBe(TEN_SUCURSAL_CON_USUARIOS);
        expect(sucursal.activa).toBe(true);
        expect(usuario.sucursalId).toBe(x);
      } else {
        expect(!resMover.ok && resMover.code).toBe(TEN_SUCURSAL_NO_VALIDA);
        expect(sucursal.activa).toBe(false);
        expect(usuario.sucursalId).toBe(fx.sucursalA1.id);
      }
      expect(
        await db().usuario.count({ where: { sucursalId: x, activo: true, sucursal: { activa: false } } }),
      ).toBe(0);
    }
  }, 60_000);

  // --- (c) deactivation vs cambiarSucursalActiva: no deadlock ----------------

  it("(c) deactivation of X vs an admin switch into X: both complete without deadlock; consistent end state", async () => {
    for (let i = 0; i < 3; i += 1) {
      const x = await crearSucursal(`D13-c-${i}`);
      // The switch needs TWO active administrators of the source branch (the
      // last-admin guard), so a second admin user joins A1.
      const admin2Id = await crearUsuario(fx.sucursalA1.id, `c${i}-${randomUUID().slice(0, 6)}`, rolAdminId);
      const ctxAdmin2: TenantCtx = {
        empresaId: fx.empresaA.id,
        sucursalId: fx.sucursalA1.id,
        usuarioId: admin2Id,
        esAdmin: true,
      };
      const ctxAdmin: TenantCtx = { ...ctxAdmin2, usuarioId: fx.usuarios.adminA.id };

      const cambiar = () =>
        withTenantTransaction(ctxAdmin2, (tx) => cambiarSucursalActiva(ctxAdmin2, { sucursalId: x }, tx));
      const baja = () =>
        withTenantTransaction(ctxAdmin, (tx) =>
          cambiarEstadoSucursal(tx, ctxAdmin, { sucursalId: x, activa: false, versionEsperada: 1 }),
        );
      const [resCambiar, resBaja] =
        i % 2 === 0
          ? await Promise.all([cambiar(), baja()])
          : await Promise.all([baja(), cambiar()]).then(([b, c]) => [c, b] as const);

      expect([resCambiar.ok, resBaja.ok].filter(Boolean)).toHaveLength(1);
      const sucursal = await sucursalActiva(x);
      if (resCambiar.ok) {
        expect(resBaja.ok).toBe(false);
        expect(sucursal.activa).toBe(true);
        expect(
          await db().usuario.count({ where: { sucursalId: x, activo: true, sucursal: { activa: false } } }),
        ).toBe(0);
      }
    }
  }, 60_000);
});
