/**
 * Integration — per-company export repository against REAL Postgres RLS
 * (`systemfact_test`, app role `systemfact_app` through `withTenantTransaction`),
 * billing PR3b, Judgment Day round-1 SEVERE.
 *
 * Proves the `evento_paddle_select` tenant policy (migration
 * 20261211020000_evento_paddle_export): a tenant session reads its OWN
 * EVENTO_PADDLE rows and never another company's, while NULL-empresa rows stay
 * bootstrap-only. Without that policy the read returns [] silently and the
 * promised billing section of the export would always be empty.
 */

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { eventosPaddleParaExportarEnEmpresa } from "./exportar-empresa-repository";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "@/integration/setup/fixtures";

describe("eventoPaddle export rows under real RLS", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
      roles: ["Administrador"],
    } as TenantCtx;
  });

  it("reads the company's own Paddle events and nothing else", async () => {
    const db = getHarnessDb();
    await db.eventoPaddle.createMany({
      data: [
        {
          empresaId: fixture.empresaA.id,
          eventoExterno: "evt-own-1",
          tipo: "subscription.activated",
          payload: { plan: "MENSUAL" },
        },
        {
          empresaId: fixture.empresaB.id,
          eventoExterno: "evt-other-1",
          tipo: "subscription.activated",
          payload: { plan: "ANUAL" },
        },
        {
          empresaId: null,
          eventoExterno: "evt-unmapped-1",
          tipo: "transaction.completed",
          payload: {},
        },
      ],
    });

    const filas = await withTenantTransaction(ctxA, (tx) =>
      eventosPaddleParaExportarEnEmpresa(tx, ctxA.empresaId, 1000),
    );

    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      eventoExterno: "evt-own-1",
      tipo: "subscription.activated",
      payload: { plan: "MENSUAL" },
    });
  });
});
