/**
 * Integration — bootstrap-only writes on the tenant root "EMPRESA" (real DB, app role).
 *
 * Migration `20261215120000_empresa_writes_bootstrap_only` (run-5 primitive
 * F-e0a8fe874f): `empresa_modify` was FOR ALL with an own-empresa branch, so ANY
 * tenant session (any role) could UPDATE (non-activa columns) and DELETE its own
 * EMPRESA row outside bootstrap — a DELETE cascades the tenant's data per the FK
 * design. `empresa_modify` is dropped and replaced by INSERT/UPDATE policies whose
 * WITH CHECK requires `app.is_bootstrap = 'true'`; no DELETE policy exists (DELETE
 * is denied by default). `empresa_select` is untouched, so a tenant keeps reading
 * its own company row.
 *
 * The UPDATE policy keeps the own-empresa branch in USING because the app's
 * company-wide serialization helpers run `SELECT ... FOR UPDATE` on "EMPRESA"
 * with a tenant session and PostgreSQL applies the UPDATE USING clause to that
 * lock (WITH CHECK is what refuses a tenant write). The `FOR UPDATE` test below
 * pins that lock visibility.
 *
 * Everything under test runs through `@/lib/prisma` (least-privilege
 * `systemfact_app`, FORCE RLS). The harness superuser client only seeds and reads
 * stored data back, so every "refused" assertion also proves that the stored row
 * is unchanged.
 */

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  codigoEmpresaUnico,
  getHarnessDb,
  seedTenantFixture,
  type TenantFixture,
} from "./setup/fixtures";

const RLS_VIOLATION = /row-level security|violates|policy/i;

const leerEmpresa = (empresaId: number) =>
  getHarnessDb().empresa.findUniqueOrThrow({ where: { id: empresaId } });

const datosEmpresa = (codigo: string) => {
  const sufijo = randomUUID();
  return {
    nombreComercial: `Rls-${sufijo}`,
    rnc: `RNC-RLS-${sufijo}`,
    codigo,
    razonSocial: `Rls-${sufijo}`,
    direccionFiscal: "x",
    telefono: "0",
    correo: "rls@integration.test",
    logo: "",
    regimenFiscal: "NORMAL",
  };
};

/**
 * Bare empresa (no child rows): a DELETE the policy allowed would really succeed,
 * so the zero-row result proves the RLS wall and not the FK RESTRICT.
 */
const crearEmpresaVacia = () =>
  getHarnessDb().empresa.create({ data: datosEmpresa(codigoEmpresaUnico()) });

describe("EMPRESA write policies are bootstrap-only (real DB)", () => {
  let fx: TenantFixture;
  let ctxAdmin: TenantCtx;
  let ctxOperador: TenantCtx;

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

  // ── UPDATE refused for tenant sessions ────────────────────────────────
  describe("tenant sessions cannot UPDATE their own EMPRESA row", () => {
    it.each([
      ["Administrador", () => ctxAdmin],
      ["Operador", () => ctxOperador],
    ] as const)(
      "%s: UPDATE raises an RLS violation and the row is unchanged",
      async (_rol, pick) => {
        const before = await leerEmpresa(fx.empresaA.id);
        await expect(
          withTenantTransaction(pick(), (tx) =>
            tx.empresa.updateMany({
              where: { id: fx.empresaA.id },
              data: { nombreComercial: "Tenant Hackeada SA" },
            }),
          ),
        ).rejects.toThrow(RLS_VIOLATION);
        expect(await leerEmpresa(fx.empresaA.id)).toEqual(before);
      },
    );

    it("a tenant UPDATE that reproduces every value is refused too (WITH CHECK)", async () => {
      const before = await leerEmpresa(fx.empresaA.id);
      await expect(
        withTenantTransaction(ctxAdmin, (tx) =>
          tx.empresa.updateMany({
            where: { id: fx.empresaA.id },
            data: { nombreComercial: before.nombreComercial },
          }),
        ),
      ).rejects.toThrow(RLS_VIOLATION);
      expect(await leerEmpresa(fx.empresaA.id)).toEqual(before);
    });

    it("cannot UPDATE another empresa's row (zero rows) and B stays unchanged", async () => {
      const before = await leerEmpresa(fx.empresaB.id);
      const res = await withTenantTransaction(ctxAdmin, (tx) =>
        tx.empresa.updateMany({
          where: { id: fx.empresaB.id },
          data: { nombreComercial: "Tomada SA" },
        }),
      );
      expect(res.count).toBe(0);
      expect(await leerEmpresa(fx.empresaB.id)).toEqual(before);
    });
  });

  // ── DELETE refused for tenant sessions ────────────────────────────────
  describe("tenant sessions cannot DELETE an EMPRESA row", () => {
    it.each([
      ["Administrador", true],
      ["Operador", false],
    ] as const)(
      "%s: DELETE of its own childless empresa touches zero rows and the row stays",
      async (_rol, esAdmin) => {
        const propia = await crearEmpresaVacia();
        const ctx: TenantCtx = { ...ctxAdmin, empresaId: propia.id, esAdmin };

        const res = await withTenantTransaction(ctx, (tx) =>
          tx.empresa.deleteMany({ where: { id: propia.id } }),
        );
        expect(res.count).toBe(0);
        expect(await getHarnessDb().empresa.count({ where: { id: propia.id } })).toBe(1);
      },
    );

    it("cannot DELETE another empresa's row (zero rows) and B stays", async () => {
      const res = await withTenantTransaction(ctxAdmin, (tx) =>
        tx.empresa.deleteMany({ where: { id: fx.empresaB.id } }),
      );
      expect(res.count).toBe(0);
      expect(await getHarnessDb().empresa.count({ where: { id: fx.empresaB.id } })).toBe(1);
    });
  });

  // ── INSERT refused for tenant sessions ────────────────────────────────
  describe("tenant sessions cannot INSERT an EMPRESA row", () => {
    it("INSERT raises an RLS violation and stores nothing", async () => {
      const before = await getHarnessDb().empresa.count();
      await expect(
        withTenantTransaction(ctxAdmin, (tx) =>
          tx.empresa.create({ data: datosEmpresa(codigoEmpresaUnico()) }),
        ),
      ).rejects.toThrow(RLS_VIOLATION);
      expect(await getHarnessDb().empresa.count()).toBe(before);
    });
  });

  // ── SELECT / row-lock visibility unchanged ────────────────────────────
  describe("SELECT behaviour is unchanged", () => {
    it.each([
      ["admin", () => ctxAdmin],
      ["non-admin", () => ctxOperador],
    ] as const)("%s still reads only its own empresa row", async (_label, pick) => {
      const rows = await withTenantTransaction(pick(), (tx) =>
        tx.empresa.findMany({ select: { id: true }, orderBy: { id: "asc" } }),
      );
      expect(rows.map((r) => r.id)).toEqual([fx.empresaA.id]);
    });

    it("a tenant session can still lock its own EMPRESA row with SELECT ... FOR UPDATE", async () => {
      // Company-wide serialization helpers (recibo, compra, devolucion, venta
      // repositories) run exactly this statement inside withTenantTransaction.
      const locked = await withTenantTransaction(ctxAdmin, (tx) =>
        tx.$queryRaw<{ id: number }[]>`
          SELECT "id" FROM "EMPRESA" WHERE "id" = ${fx.empresaA.id} FOR UPDATE`,
      );
      expect(locked).toEqual([{ id: fx.empresaA.id }]);
    });

    it("a tenant session cannot lock ANOTHER empresa's row with SELECT ... FOR UPDATE", async () => {
      const locked = await withTenantTransaction(ctxAdmin, (tx) =>
        tx.$queryRaw<{ id: number }[]>`
          SELECT "id" FROM "EMPRESA" WHERE "id" = ${fx.empresaB.id} FOR UPDATE`,
      );
      expect(locked).toEqual([]);
    });
  });

  // ── Bootstrap ─────────────────────────────────────────────────────────
  describe("bootstrap exception", () => {
    it("is_bootstrap can UPDATE an EMPRESA row (no tenant, no admin)", async () => {
      const res = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
        return tx.empresa.updateMany({
          where: { id: fx.empresaA.id },
          data: { nombreComercial: "Bootstrap SA" },
        });
      });
      expect(res.count).toBe(1);
      expect((await leerEmpresa(fx.empresaA.id)).nombreComercial).toBe("Bootstrap SA");
    });

    it("is_bootstrap can INSERT an EMPRESA row", async () => {
      const creadaId = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
        const e = await tx.empresa.create({ data: datosEmpresa(codigoEmpresaUnico()) });
        return e.id;
      });
      expect(await getHarnessDb().empresa.count({ where: { id: creadaId } })).toBe(1);
    });

    it("DELETE is denied by default, even with app.is_bootstrap (zero rows)", async () => {
      const propia = await crearEmpresaVacia();

      const res = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
        return tx.empresa.deleteMany({ where: { id: propia.id } });
      });

      expect(res.count).toBe(0);
      expect(await getHarnessDb().empresa.count({ where: { id: propia.id } })).toBe(1);
    });
  });
});
