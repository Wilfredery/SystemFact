/**
 * Integration — suscripcion (real DB `systemfact_test`, RLS ON, as the least-privilege
 * app role through `withTenantTransaction`).
 *
 * Proves the subscription ledger guarantees (odd/tasks/billing-feature.md v4 D2/D4):
 *   - EVERY new empresa gets an open PRUEBA row automatically (the EMPRESA AFTER INSERT
 *     trigger covers provisioning, seeds, fixtures and integration tests — no per-script
 *     hook can be forgotten);
 *   - the tenant reads its own open row, never another company's;
 *   - tenants can NEVER write SUSCRIPCION (INSERT guard + append-only trigger: the
 *     ledger changes only through the bootstrap context);
 *   - the append-only trigger refuses UPDATE/DELETE even for a superuser session;
 *   - the partial unique index enforces exactly one OPEN row per empresa;
 *   - SOLICITUD_CANCELACION: the Administrador inserts (es_admin GUC wall), a non-admin
 *     session cannot, and UPDATE/DELETE are revoked + append-only;
 *   - CONFIGURACION_PLATAFORMA: tenant sessions read (banner), never write.
 */

import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { buscarSuscripcionAbiertaEnTx } from "@/modules/suscripciones/infrastructure/suscripcion-repository";
import { leerNumeroPlataformaEnTx } from "@/shared/infrastructure/configuracion-plataforma";
import { getHarnessDb, seedTenantFixture, truncateAll, type TenantFixture } from "./setup/fixtures";

describe("suscripcion integration (real DB)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    // The platform parameters are operator data (truncateAll wipes them like any other
    // table): the test seeds its own copy as the operator would (superuser context).
    await getHarnessDb().configuracionPlataforma.create({
      data: { clave: "DIAS_PRUEBA", valor: "7", tipo: "DECIMAL" },
    });
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
      roles: ["Administrador"],
    } as TenantCtx;
  });

  afterAll(async () => {
    await truncateAll();
  });

  it("creates an open PRUEBA row for every new empresa automatically (the trigger covers all creation paths)", async () => {
    const abierta = await buscarSuscripcionAbiertaEnTx(
      getHarnessDb() as unknown as Parameters<typeof buscarSuscripcionAbiertaEnTx>[0],
      fixture.empresaA.id,
    );

    expect(abierta).not.toBeNull();
    expect(abierta?.estado).toBe("PRUEBA");
    expect(abierta?.closedAt).toBeNull();
  });

  it("the tenant reads its own open row and never another company's", async () => {
    const propia = await withTenantTransaction(ctxA, async (tx) =>
      buscarSuscripcionAbiertaEnTx(tx, ctxA.empresaId),
    );
    expect(propia?.empresaId).toBe(ctxA.empresaId);

    const ajena = await withTenantTransaction(ctxA, async (tx) =>
      buscarSuscripcionAbiertaEnTx(tx, fixture.empresaB.id),
    );
    expect(ajena).toBeNull();
  });

  it("tenants can NEVER insert SUSCRIPCION (the ledger changes only via bootstrap)", async () => {
    await expect(
      withTenantTransaction(ctxA, async (tx) =>
        tx.suscripcion.create({
          data: { empresaId: ctxA.empresaId, estado: "ACTIVA", plan: "ANUAL" },
        }),
      ),
    ).rejects.toThrow(/SUSCRIPCION_SOLO_BOOTSTRAP/);
  });

  it("SUSCRIPCION is append-only even for a superuser session (UPDATE and DELETE refused)", async () => {
    const abierta = await getHarnessDb().suscripcion.findFirstOrThrow({
      where: { empresaId: fixture.empresaA.id },
    });

    await expect(
      getHarnessDb().suscripcion.update({
        where: { id: abierta.id },
        data: { estado: "ACTIVA" },
      }),
    ).rejects.toThrow(/SUSCRIPCION_INMUTABLE/);

    await expect(
      getHarnessDb().suscripcion.delete({ where: { id: abierta.id } }),
    ).rejects.toThrow(/SUSCRIPCION_INMUTABLE/);
  });

  it("the partial unique index enforces exactly one OPEN row per empresa", async () => {
    await expect(
      getHarnessDb().suscripcion.create({
        data: { empresaId: fixture.empresaA.id, estado: "ACTIVA", plan: "ANUAL" },
      }),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });

  it("the Administrador inserts a cancellation request; the row is then immutable", async () => {
    const efectivo = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const creada = await withTenantTransaction(ctxA, async (tx) =>
      tx.solicitudCancelacion.create({
        data: { empresaId: ctxA.empresaId, efectivoDesde: efectivo },
        select: { id: true },
      }),
    );

    // Append-only: the tenant (and anyone through the app role) can never edit or erase it,
    // so a locked tenant can never move its own efectivoDesde.
    await expect(
      withTenantTransaction(ctxA, async (tx) =>
        tx.solicitudCancelacion.update({
          where: { id: creada.id },
          data: { efectivoDesde: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) },
        }),
      ),
    ).rejects.toThrow(/SOLICITUD_INMUTABLE|permission denied/i);
  });

  it("a non-Administrador session cannot even insert a cancellation request (es_admin wall)", async () => {
    await expect(
      withTenantTransaction(ctxA, async (tx) => {
        // Simulate a session whose es_admin GUC is false (the policy reads it at
        // statement time); the wrapper pinned 'true', so lower it locally for this probe.
        await tx.$queryRaw`SELECT set_config('app.current_es_admin', 'false', true)`;
        return tx.solicitudCancelacion.create({
          data: { empresaId: ctxA.empresaId, efectivoDesde: new Date() },
        });
      }),
    ).rejects.toThrow();
  });

  it("tenant sessions read the platform parameters but can never write them", async () => {
    const dias = await withTenantTransaction(ctxA, async (tx) =>
      leerNumeroPlataformaEnTx(tx, "DIAS_PRUEBA"),
    );
    expect(dias).toBe(7);

    await expect(
      withTenantTransaction(ctxA, async (tx) =>
        tx.configuracionPlataforma.create({
          data: { clave: "PRECIO_MENSUAL_USD", valor: "0.00", tipo: "DECIMAL" },
        }),
      ),
    ).rejects.toThrow();
  });
});
