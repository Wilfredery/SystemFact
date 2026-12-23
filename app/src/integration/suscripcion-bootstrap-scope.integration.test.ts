/**
 * Integration — transaction scope of `app.is_bootstrap` inside the
 * `empresa_crea_suscripcion` trigger (real DB `systemfact_test`, RLS ON).
 *
 * Hardening slice B3 (odd/tasks/hardening-slices-bc.md S5, design D5):
 * `systemfact_suscripcion_empresa_insert()` (migration 20261210230000:299-319,
 * AFTER INSERT ON "EMPRESA") set `app.is_bootstrap='true'` transaction-locally
 * and never restored it, so EVERY later statement of the inserting transaction
 * ran as bootstrap. Migration `20261223140000_suscripcion_bootstrap_scope`
 * captures the caller's previous value, sets 'true' only around the ledger
 * INSERT, and restores `COALESCE(v_prev, '')` ('' is equivalent to unset for
 * every `= 'true'` GUC policy check).
 *
 * Why scenarios (a)/(b) run on the privileged harness connection: the
 * least-privilege app role CANNOT insert an EMPRESA without the flag at all
 * (`empresa_insert` WITH CHECK = is_bootstrap, migration 20261215120000 —
 * asserted below and pinned by empresa-rls-writes.integration.test.ts), so the
 * "caller never set the flag" transaction shape only exists in privileged
 * seed/operator sessions — exactly the class that silently gained the
 * bootstrap escape for the rest of the transaction. The trigger body itself is
 * role-independent, so the GUC observation is the real contract.
 *
 * Harness conventions follow suscripcion-gate / rls-withcheck-sucursal:
 *   - `getHarnessDb()` (DIRECT_URL, superuser) models the privileged path and
 *     reads stored data back; the app-role client (`@/lib/prisma`,
 *     systemfact_app, NOBYPASSRLS, FORCE RLS) proves the non-privileged wall.
 *   - `truncateAll()` between tests (setup-env.ts), so rows may commit.
 */

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import {
  codigoEmpresaUnico,
  getHarnessDb,
  seedTenantFixture,
  type TenantFixture,
} from "./setup/fixtures";

const RLS_VIOLATION = /row-level security|violates|policy/i;

/** Transaction-local value of the bootstrap GUC (''/null = unset for policy checks). */
const leerFlag = async (tx: Prisma.TransactionClient): Promise<string | null> => {
  const rows = await tx.$queryRaw<{ v: string | null }[]>`
    SELECT current_setting('app.is_bootstrap', true) AS v`;
  return rows[0].v;
};

/** Same EMPRESA shape the harness fixtures use (codigo unique, RLS-free client). */
const datosEmpresa = () => {
  const sufijo = randomUUID();
  return {
    nombreComercial: `B3-${sufijo}`,
    rnc: `RNC-B3-${sufijo}`,
    codigo: codigoEmpresaUnico(),
    razonSocial: `B3-${sufijo}`,
    direccionFiscal: "x",
    telefono: "0",
    correo: "b3@integration.test",
    logo: "",
    regimenFiscal: "NORMAL",
  };
};

describe("empresa_crea_suscripcion keeps app.is_bootstrap scoped to the ledger insert (real DB)", () => {
  let fx: TenantFixture;

  beforeEach(async () => {
    fx = await seedTenantFixture();
  });

  // ── (a) the leak is closed: an unset caller stays unset ──────────────
  it("inserting an EMPRESA with the flag unset leaves current_setting('app.is_bootstrap') NOT 'true' while still creating the PRUEBA ledger row", async () => {
    const resultado = await getHarnessDb().$transaction(async (tx) => {
      const antes = await leerFlag(tx);
      const empresa = await tx.empresa.create({
        data: datosEmpresa(),
        select: { id: true },
      });
      const despues = await leerFlag(tx);
      const sus = await tx.suscripcion.findFirst({
        where: { empresaId: empresa.id },
        select: { estado: true },
      });
      return { antes, despues, estado: sus?.estado ?? null };
    });

    // The transaction really started with no flag (is_local settings die with
    // their transaction, so a pooled connection never carries one over).
    expect(resultado.antes ?? "").toBe("");
    // S5 RED (pre-migration the trigger left 'true' behind): after the fix the
    // value is restored to COALESCE(v_prev, '') = ''.
    expect(resultado.despues).not.toBe("true");
    expect(resultado.despues).toBe("");
    // The trigger's own write still happened inside its bootstrap window.
    expect(resultado.estado).toBe("PRUEBA");
  });

  // ── (b) the provisioning path keeps its own flag ─────────────────────
  it("a caller that already set app.is_bootstrap='true' (provision-empresa.ts) still has 'true' after the EMPRESA insert", async () => {
    const resultado = await getHarnessDb().$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
      const empresa = await tx.empresa.create({
        data: datosEmpresa(),
        select: { id: true },
      });
      const despues = await leerFlag(tx);
      const sus = await tx.suscripcion.findFirst({
        where: { empresaId: empresa.id },
        select: { estado: true },
      });
      return { despues, estado: sus?.estado ?? null };
    });

    // The restore puts back the CALLER's value, so every later statement of the
    // provisioning transaction keeps its intended bootstrap context.
    expect(resultado.despues).toBe("true");
    expect(resultado.estado).toBe("PRUEBA");
  });

  // ── (c) the ledger row still needs the flag for a non-privileged role ─
  it("the least-privilege role cannot write the ledger without the flag, yet the trigger-managed insert succeeds under it", async () => {
    // (c1) systemfact_app is NOBYPASSRLS: the `suscripcion_solo_bootstrap`
    // trigger wall (and the empresa-less suscripcion RLS) really gate the
    // ledger — the flag is not decoration, so (a)'s restore matters.
    await expect(
      prisma.$transaction((tx) =>
        tx.$executeRaw`
          INSERT INTO "SUSCRIPCION" ("empresaId", "estado", "inicio")
          VALUES (${fx.empresaA.id}, 'PRUEBA', CURRENT_TIMESTAMP)`,
      ),
    ).rejects.toThrow(/SUSCRIPCION_SOLO_BOOTSTRAP|row-level security/);

    // (c2) provisioning shape through the app role: the caller sets 'true',
    // the EMPRESA insert runs, and the trigger's own SUSCRIPCION insert (which
    // this role can only make while bootstrap is set) succeeds; the row
    // survives with the GUC restored to the caller's 'true' inside the
    // transaction and gone (never session-set) after it.
    const empresaId = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
      const empresa = await tx.empresa.create({
        data: datosEmpresa(),
        select: { id: true },
      });
      // The flag the trigger restores is still the caller's 'true' here.
      expect(await leerFlag(tx)).toBe("true");
      return empresa.id;
    });

    // `suscripcion_select` has no bootstrap escape (run-5 finding (b)), so the
    // stored ledger row is read back on the harness client.
    const sus = await getHarnessDb().suscripcion.findFirst({
      where: { empresaId },
      select: { estado: true },
    });
    expect(sus?.estado).toBe("PRUEBA");

    // A pooled app-role connection carries no leftover bootstrap after commit.
    const flagFuera = await prisma.$queryRaw<{ v: string | null }[]>`
      SELECT current_setting('app.is_bootstrap', true) AS v`;
    expect(flagFuera[0].v ?? "").toBe("");
  });

  // ── wall that scopes scenario (a) to privileged sessions ─────────────
  it("the app role cannot INSERT an EMPRESA without the flag (why (a) runs on the privileged lane)", async () => {
    await expect(
      prisma.$transaction((tx) => tx.empresa.create({ data: datosEmpresa(), select: { id: true } })),
    ).rejects.toThrow(RLS_VIOLATION);
  });
});
