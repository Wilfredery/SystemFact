/**
 * Integration — USUARIO_ACEPTACION (data-lifecycle S4): tenant isolation + append-only,
 * through the APP ROLE (systemfact_app) inside withTenantTransaction, real Postgres, RLS ON.
 *
 * Migration: 20261122120000_usuario_aceptacion.
 *
 * Fixture teardown: none needed. The append-only trigger blocks DELETE on this table, so
 * nothing here deletes rows. `setup-env.ts` runs `TRUNCATE ... RESTART IDENTITY CASCADE`
 * before every test (TRUNCATE does not fire the UPDATE/DELETE trigger), so each test starts
 * empty; probe values are unique per test anyway (versions carry a random suffix).
 *
 * The trigger itself is proven through the harness superuser: the app role has UPDATE and
 * DELETE REVOKED, so Postgres rejects it with "permission denied" BEFORE the statement trigger
 * runs. The app-role tests therefore accept either rejection; the superuser tests pin the
 * exact ACEPTACION_INMUTABLE error.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { insertarAceptacionEnTx } from "@/modules/auth/infrastructure/aceptacion-repository";
import { closeHarnessDb, getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const RLS_VIOLATION = /row-level security|violates|policy/i;
const INMUTABLE = /ACEPTACION_INMUTABLE/;
const INMUTABLE_O_PERMISO = /ACEPTACION_INMUTABLE|permission denied/i;
const TABLA = `public."USUARIO_ACEPTACION"`;

afterAll(async () => {
  await closeHarnessDb();
});

describe("USUARIO_ACEPTACION — RLS + append-only (real DB, app role)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;
  let ctxB: TenantCtx;
  let version: string;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
    ctxB = {
      empresaId: fixture.empresaB.id,
      sucursalId: fixture.sucursalB1.id,
      usuarioId: fixture.usuarios.adminB.id,
      esAdmin: true,
    };
    version = `probe-${randomUUID().slice(0, 8)}`;
  });

  async function insertarComoA(): Promise<boolean> {
    return withTenantTransaction(ctxA, (tx) =>
      insertarAceptacionEnTx(tx, ctxA.empresaId, ctxA.usuarioId, "terminos", version),
    );
  }

  it("lets tenant A insert a row and read it back", async () => {
    await withTenantTransaction(ctxA, (tx) =>
      tx.usuarioAceptacion.create({
        data: {
          empresaId: ctxA.empresaId,
          usuarioId: ctxA.usuarioId,
          documento: "privacidad",
          version,
        },
      }),
    );

    const filas = await withTenantTransaction(ctxA, (tx) =>
      tx.usuarioAceptacion.findMany({ where: { empresaId: ctxA.empresaId, version } }),
    );
    expect(filas).toHaveLength(1);
    expect(filas[0]?.usuarioId).toBe(ctxA.usuarioId);
    expect(filas[0]?.documento).toBe("privacidad");
  });

  it("repository insert writes once; the same insert again is a no-op (skipDuplicates)", async () => {
    await expect(insertarComoA()).resolves.toBe(true);
    await expect(insertarComoA()).resolves.toBe(false);

    const total = await withTenantTransaction(ctxA, (tx) =>
      tx.usuarioAceptacion.count({ where: { empresaId: ctxA.empresaId, version } }),
    );
    expect(total).toBe(1);
  });

  it("tenant B sees 0 rows of tenant A, even without an empresaId filter", async () => {
    await insertarComoA();

    const visibles = await withTenantTransaction(ctxB, (tx) =>
      tx.usuarioAceptacion.findMany({ where: { version } }),
    );
    expect(visibles).toHaveLength(0);
  });

  it("rejects an insert carrying another tenant's empresaId (RLS WITH CHECK), writing nothing", async () => {
    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.usuarioAceptacion.create({
          data: {
            empresaId: ctxB.empresaId,
            usuarioId: ctxB.usuarioId,
            documento: "terminos",
            version,
          },
        }),
      ),
    ).rejects.toThrow(RLS_VIOLATION);

    const [fila] = await getHarnessDb().$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM ${TABLA} WHERE "version" = '${version}'`,
    );
    expect(Number(fila?.n ?? -1)).toBe(0);
  });

  it("app role: UPDATE and DELETE are refused and the row is unchanged", async () => {
    await insertarComoA();

    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.usuarioAceptacion.updateMany({
          where: { empresaId: ctxA.empresaId, version },
          data: { version: `${version}-x` },
        }),
      ),
    ).rejects.toThrow(INMUTABLE_O_PERMISO);

    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.usuarioAceptacion.deleteMany({ where: { empresaId: ctxA.empresaId, version } }),
      ),
    ).rejects.toThrow(INMUTABLE_O_PERMISO);

    const filas = await withTenantTransaction(ctxA, (tx) =>
      tx.usuarioAceptacion.findMany({ where: { empresaId: ctxA.empresaId, version } }),
    );
    expect(filas).toHaveLength(1);
  });

  it("trigger: UPDATE and DELETE raise ACEPTACION_INMUTABLE (superuser, privileges bypassed)", async () => {
    await insertarComoA();
    const db = getHarnessDb();

    await expect(
      db.$executeRawUnsafe(`UPDATE ${TABLA} SET "version" = 'x' WHERE "version" = '${version}'`),
    ).rejects.toThrow(INMUTABLE);
    await expect(
      db.$executeRawUnsafe(`DELETE FROM ${TABLA} WHERE "version" = '${version}'`),
    ).rejects.toThrow(INMUTABLE);

    const [fila] = await db.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM ${TABLA} WHERE "version" = '${version}'`,
    );
    expect(Number(fila?.n ?? 0)).toBe(1);
  });

  it("has RLS enabled and FORCED", async () => {
    const [fila] = await prisma.$queryRawUnsafe<{ rls: boolean; forced: boolean }[]>(
      `SELECT relrowsecurity AS rls, relforcerowsecurity AS forced
         FROM pg_class WHERE oid = '${TABLA}'::regclass`,
    );
    expect(fila?.rls).toBe(true);
    expect(fila?.forced).toBe(true);
  });

  it("pins search_path on systemfact_aceptacion_readonly", async () => {
    const [fila] = await prisma.$queryRawUnsafe<{ proconfig: string[] | null }[]>(
      `SELECT proconfig FROM pg_proc
        WHERE proname = 'systemfact_aceptacion_readonly'
          AND pronamespace = 'public'::regnamespace`,
    );
    const config = fila?.proconfig ?? [];
    expect(config.some((c) => /^search_path=/.test(c))).toBe(true);
  });

  it("has only SELECT and INSERT policies, none for anon/authenticated", async () => {
    const politicas = await prisma.$queryRawUnsafe<{ polcmd: string }[]>(
      `SELECT polcmd::text AS polcmd FROM pg_policy WHERE polrelid = '${TABLA}'::regclass`,
    );
    // pg_policy.polcmd: 'r' = SELECT, 'a' = INSERT, 'w' = UPDATE, 'd' = DELETE, '*' = ALL.
    expect(politicas.map((p) => p.polcmd).sort()).toEqual(["a", "r"]);

    const [expuestas] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n
         FROM pg_policy p
        WHERE p.polrelid = '${TABLA}'::regclass
          AND EXISTS (
            SELECT 1 FROM pg_roles r
             WHERE r.oid = ANY (p.polroles) AND r.rolname IN ('anon', 'authenticated')
          )`,
    );
    expect(Number(expuestas?.n ?? -1)).toBe(0);
  });

  it("gives systemfact_app SELECT and INSERT but not UPDATE or DELETE", async () => {
    const esperado: Record<string, boolean> = {
      SELECT: true,
      INSERT: true,
      UPDATE: false,
      DELETE: false,
    };
    for (const [privilegio, ok] of Object.entries(esperado)) {
      const [fila] = await prisma.$queryRawUnsafe<{ ok: boolean }[]>(
        `SELECT has_table_privilege('systemfact_app', '${TABLA}', '${privilegio}') AS ok`,
      );
      expect({ privilegio, ok: fila?.ok }).toEqual({ privilegio, ok });
    }
  });
});
