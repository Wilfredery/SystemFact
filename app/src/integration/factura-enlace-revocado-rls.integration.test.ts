/**
 * Integration — FACTURA_ENLACE_REVOCADO (factura-pdf-qr T2, S7/S12): tenant + branch
 * isolation, FACTURA-exists INSERT check and insert-only behaviour, through the APP ROLE
 * (systemfact_app) inside withTenantTransaction, real Postgres, RLS ON.
 *
 * Migration: 20261223150000_factura_enlace_revocado.
 *
 * Fixture teardown: none. The append-only trigger blocks DELETE on this table, and
 * `setup-env.ts` runs `TRUNCATE ... RESTART IDENTITY CASCADE` before every test.
 *
 * The trigger itself is proven through the harness superuser (privileges bypassed): the
 * app role has UPDATE and DELETE REVOKED, so Postgres rejects it with "permission denied"
 * BEFORE the statement trigger runs. App-role tests accept either rejection; superuser
 * tests pin the exact ENLACE_REVOCADO_INMUTABLE error.
 */
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { closeHarnessDb, getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const RLS_VIOLATION = /row-level security|violates|policy/i;
const INMUTABLE = /ENLACE_REVOCADO_INMUTABLE/;
const INMUTABLE_O_PERMISO = /ENLACE_REVOCADO_INMUTABLE|permission denied/i;
const PK_DUPLICADA = /unique constraint|duplicate key/i;
const TABLA = `public."FACTURA_ENLACE_REVOCADO"`;

afterAll(async () => {
  await closeHarnessDb();
});

describe("FACTURA_ENLACE_REVOCADO — RLS + insert-only (real DB, app role)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx; // empresa A, sucursal A1
  let ctxA2: TenantCtx; // empresa A, sucursal A2
  let ctxB: TenantCtx;
  let facturaA1: number;
  let facturaA2: number;
  let facturaB: number;
  let seq = 0;

  /** Create a CREDITO client for the tenant on the trusted harness; returns its id. */
  async function crearCliente(empresaId: number, nombre: string): Promise<number> {
    const cliente = await getHarnessDb().cliente.create({
      data: {
        empresaId,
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

  /** Create a VIGENTE invoice for ctx's empresa + sucursal; returns its id. */
  async function crearFacturaVigente(c: TenantCtx, clienteId: number): Promise<number> {
    seq += 1;
    const ncf = `B01${String(seq).padStart(9, "0")}`;
    const f = await getHarnessDb().factura.create({
      data: {
        empresaId: c.empresaId,
        sucursalId: c.sucursalId,
        clienteId,
        usuarioId: c.usuarioId,
        tipoNcf: "B01",
        ncf,
        correlativoInterno: `FAC-${ncf}`,
        estado: "VIGENTE",
        subtotalGravado: new Prisma.Decimal("100.00"),
        itbis: new Prisma.Decimal("0.00"),
        subtotalExento: new Prisma.Decimal("0.00"),
        descuento: new Prisma.Decimal("0.00"),
        total: new Prisma.Decimal("100.00"),
        fechaEmision: new Date("2026-09-01T12:00:00.000Z"),
      },
      select: { id: true },
    });
    return f.id;
  }

  async function contarComoSuperusuario(where = ""): Promise<number> {
    const [fila] = await getHarnessDb().$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM ${TABLA} ${where}`,
    );
    return Number(fila?.n ?? -1);
  }

  /** Repository-style revoke: insert, a repeated revoke is a no-op. */
  function revocar(c: TenantCtx, facturaId: number) {
    return withTenantTransaction(c, (tx) =>
      tx.facturaEnlaceRevocado.createMany({
        data: [
          {
            facturaId,
            empresaId: c.empresaId,
            sucursalId: c.sucursalId,
            revocadoPorUsuarioId: c.usuarioId,
          },
        ],
        skipDuplicates: true,
      }),
    );
  }

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
    ctxA2 = { ...ctxA, sucursalId: fixture.sucursalA2.id };
    ctxB = {
      empresaId: fixture.empresaB.id,
      sucursalId: fixture.sucursalB1.id,
      usuarioId: fixture.usuarios.adminB.id,
      esAdmin: true,
    };
    const clienteA = await crearCliente(ctxA.empresaId, "Cliente A");
    const clienteB = await crearCliente(ctxB.empresaId, "Cliente B");
    facturaA1 = await crearFacturaVigente(ctxA, clienteA);
    facturaA2 = await crearFacturaVigente(ctxA2, clienteA);
    facturaB = await crearFacturaVigente(ctxB, clienteB);
  });

  it("lets tenant A insert a revocation for its own factura and read it back", async () => {
    await withTenantTransaction(ctxA, (tx) =>
      tx.facturaEnlaceRevocado.create({
        data: {
          facturaId: facturaA1,
          empresaId: ctxA.empresaId,
          sucursalId: ctxA.sucursalId,
          revocadoPorUsuarioId: ctxA.usuarioId,
        },
      }),
    );

    const filas = await withTenantTransaction(ctxA, (tx) =>
      tx.facturaEnlaceRevocado.findMany({ where: { facturaId: facturaA1 } }),
    );
    expect(filas).toHaveLength(1);
    expect(filas[0]?.empresaId).toBe(ctxA.empresaId);
    expect(filas[0]?.sucursalId).toBe(ctxA.sucursalId);
    expect(filas[0]?.revocadoPorUsuarioId).toBe(ctxA.usuarioId);
    expect(filas[0]?.revocadoEn.getTime()).toBeGreaterThan(0);
  });

  it("tenant B sees 0 rows of tenant A, even without a filter", async () => {
    await revocar(ctxA, facturaA1);

    const visibles = await withTenantTransaction(ctxB, (tx) =>
      tx.facturaEnlaceRevocado.findMany(),
    );
    expect(visibles).toHaveLength(0);
    expect(await contarComoSuperusuario()).toBe(1);
  });

  it("rejects an insert carrying another tenant's empresaId (RLS WITH CHECK), writing nothing", async () => {
    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.facturaEnlaceRevocado.create({
          data: {
            facturaId: facturaB,
            empresaId: ctxB.empresaId,
            sucursalId: ctxB.sucursalId,
            revocadoPorUsuarioId: ctxB.usuarioId,
          },
        }),
      ),
    ).rejects.toThrow(RLS_VIOLATION);
    expect(await contarComoSuperusuario()).toBe(0);
  });

  it("rejects an insert whose facturaId belongs to ANOTHER empresa (EXISTS check), writing nothing", async () => {
    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.facturaEnlaceRevocado.create({
          data: {
            facturaId: facturaB,
            empresaId: ctxA.empresaId,
            sucursalId: ctxA.sucursalId,
            revocadoPorUsuarioId: ctxA.usuarioId,
          },
        }),
      ),
    ).rejects.toThrow(RLS_VIOLATION);
    expect(await contarComoSuperusuario()).toBe(0);
  });

  it("rejects an insert whose facturaId belongs to ANOTHER sucursal of the same empresa", async () => {
    // Session pinned to A1, row claims A1, but the factura lives in A2.
    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.facturaEnlaceRevocado.create({
          data: {
            facturaId: facturaA2,
            empresaId: ctxA.empresaId,
            sucursalId: ctxA.sucursalId,
            revocadoPorUsuarioId: ctxA.usuarioId,
          },
        }),
      ),
    ).rejects.toThrow(RLS_VIOLATION);

    // Branch-pinned ctx A1 also cannot claim A2 for the row itself.
    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.facturaEnlaceRevocado.create({
          data: {
            facturaId: facturaA2,
            empresaId: ctxA.empresaId,
            sucursalId: ctxA2.sucursalId,
            revocadoPorUsuarioId: ctxA.usuarioId,
          },
        }),
      ),
    ).rejects.toThrow(RLS_VIOLATION);
    expect(await contarComoSuperusuario()).toBe(0);
  });

  it("EXISTS check holds even with an empty (company-wide) branch GUC", async () => {
    // The ctx wrapper always pins a branch; set the GUCs by hand to exercise the
    // company-wide disjunct. The row claims A1 but the factura is A2's: the EXISTS
    // (same empresaId + sucursalId) must still refuse it.
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_empresa_id', ${String(ctxA.empresaId)}, true)`;
        await tx.$executeRaw`SELECT set_config('app.current_sucursal_id', '', true)`;
        await tx.facturaEnlaceRevocado.create({
          data: {
            facturaId: facturaA2,
            empresaId: ctxA.empresaId,
            sucursalId: ctxA.sucursalId,
            revocadoPorUsuarioId: ctxA.usuarioId,
          },
        });
      }),
    ).rejects.toThrow(RLS_VIOLATION);
    expect(await contarComoSuperusuario()).toBe(0);
  });

  it("a branch-pinned ctx (A1) cannot read rows of A2", async () => {
    await revocar(ctxA2, facturaA2);
    await revocar(ctxA, facturaA1);

    const deA1 = await withTenantTransaction(ctxA, (tx) =>
      tx.facturaEnlaceRevocado.findMany(),
    );
    expect(deA1.map((f) => f.facturaId)).toEqual([facturaA1]);

    const deA2 = await withTenantTransaction(ctxA2, (tx) =>
      tx.facturaEnlaceRevocado.findMany(),
    );
    expect(deA2.map((f) => f.facturaId)).toEqual([facturaA2]);
    expect(await contarComoSuperusuario()).toBe(2);
  });

  it("a second insert for the same factura is rejected by the PK; createMany skipDuplicates is a no-op", async () => {
    await revocar(ctxA, facturaA1);

    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.facturaEnlaceRevocado.create({
          data: {
            facturaId: facturaA1,
            empresaId: ctxA.empresaId,
            sucursalId: ctxA.sucursalId,
            revocadoPorUsuarioId: ctxA.usuarioId,
          },
        }),
      ),
    ).rejects.toThrow(PK_DUPLICADA);

    const repetido = await revocar(ctxA, facturaA1);
    expect(repetido.count).toBe(0);
    expect(await contarComoSuperusuario()).toBe(1);
  });

  it("app role: UPDATE and DELETE are refused and the row is unchanged", async () => {
    await revocar(ctxA, facturaA1);
    const [antes] = await getHarnessDb().facturaEnlaceRevocado.findMany();

    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.facturaEnlaceRevocado.updateMany({
          where: { facturaId: facturaA1 },
          data: { revocadoPorUsuarioId: ctxB.usuarioId },
        }),
      ),
    ).rejects.toThrow(INMUTABLE_O_PERMISO);

    await expect(
      withTenantTransaction(ctxA, (tx) =>
        tx.facturaEnlaceRevocado.deleteMany({ where: { facturaId: facturaA1 } }),
      ),
    ).rejects.toThrow(INMUTABLE_O_PERMISO);

    const filas = await getHarnessDb().facturaEnlaceRevocado.findMany();
    expect(filas).toEqual([antes]);
  });

  it("trigger: UPDATE and DELETE raise ENLACE_REVOCADO_INMUTABLE (superuser, privileges bypassed)", async () => {
    await revocar(ctxA, facturaA1);
    const db = getHarnessDb();

    await expect(
      db.$executeRawUnsafe(`UPDATE ${TABLA} SET "revocadoPorUsuarioId" = ${ctxB.usuarioId} WHERE "facturaId" = ${facturaA1}`),
    ).rejects.toThrow(INMUTABLE);
    await expect(
      db.$executeRawUnsafe(`DELETE FROM ${TABLA} WHERE "facturaId" = ${facturaA1}`),
    ).rejects.toThrow(INMUTABLE);

    expect(await contarComoSuperusuario(`WHERE "facturaId" = ${facturaA1}`)).toBe(1);
  });

  it("has RLS enabled and FORCED", async () => {
    const [fila] = await prisma.$queryRawUnsafe<{ rls: boolean; forced: boolean }[]>(
      `SELECT relrowsecurity AS rls, relforcerowsecurity AS forced
         FROM pg_class WHERE oid = '${TABLA}'::regclass`,
    );
    expect(fila?.rls).toBe(true);
    expect(fila?.forced).toBe(true);
  });

  it("pins search_path on systemfact_enlace_revocado_readonly", async () => {
    const [fila] = await prisma.$queryRawUnsafe<{ proconfig: string[] | null }[]>(
      `SELECT proconfig FROM pg_proc
        WHERE proname = 'systemfact_enlace_revocado_readonly'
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
