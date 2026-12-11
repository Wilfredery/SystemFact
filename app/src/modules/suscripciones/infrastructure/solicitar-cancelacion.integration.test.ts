/**
 * Integration — cancellation request + withdrawal through REAL Postgres RLS
 * (`systemfact_test`, app role, `withTenantTransaction`), billing PR4 (D5).
 *
 * Proves end to end: an admin session requests a cancellation (INSERT accepted by the
 * RLS policy, efectivoDesde computed from the seeded AVISO_CANCELACION_DIAS); a second
 * request while pending is refused by the ledger semantics; the withdrawal appends a
 * typed RETIRO row and a NEW request becomes possible; a session whose es_admin GUC is
 * lowered cannot insert at all (the DB-level wall behind the server role check).
 */

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { solicitarCancelacionEnTx } from "../application/solicitar-cancelacion";
import { retirarCancelacionEnTx } from "../application/retirar-cancelacion";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "@/integration/setup/fixtures";

describe("cancellation flow under real RLS", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    await getHarnessDb().configuracionPlataforma.create({
      data: { clave: "AVISO_CANCELACION_DIAS", valor: "15", tipo: "DECIMAL" },
    });
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
      roles: ["Administrador"],
    } as TenantCtx;

    // The fixture company sits in trial (trial cancellation is effective immediately by
    // design, D5). These tests cover a PAID plan: build the ACTIVA row the way the
    // ledger demands — close the open PRUEBA row (close-only UPDATE) and insert the new
    // ACTIVA row — through the trusted harness client (owner, RLS-exempt).
    const abierta = await getHarnessDb().suscripcion.findFirstOrThrow({
      where: { empresaId: fixture.empresaA.id, closedAt: null },
    });
    await getHarnessDb().suscripcion.update({
      where: { id: abierta.id },
      data: { closedAt: new Date() },
    });
    await getHarnessDb().suscripcion.create({
      data: {
        empresaId: fixture.empresaA.id,
        estado: "ACTIVA",
        plan: "MENSUAL",
        inicio: new Date("2026-12-01T00:00:00.000Z"),
        fin: new Date("2026-12-20T03:00:00.000Z"),
      },
    });
  });

  it("an admin session requests a cancellation; the row lands typed SOLICITUD", async () => {
    const ahora = new Date("2026-12-11T22:00:00.000Z");
    const r = await withTenantTransaction(ctxA, (tx) =>
      solicitarCancelacionEnTx(tx, ctxA, ahora),
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // The paid period ends 2026-12-20, before the notice day, so the notice governs:
    // day 15 = 2026-12-26 SD; inclusive end = next SD midnight = 04:00Z.
    expect(r.efectivoDesde).toBe("2026-12-27T04:00:00.000Z");

    const fila = await getHarnessDb().solicitudCancelacion.findFirstOrThrow({
      where: { empresaId: fixture.empresaA.id },
      orderBy: { fechaSolicitada: "desc" },
    });
    expect(fila.tipo).toBe("SOLICITUD");
    expect(fila.efectivoDesde.toISOString()).toBe("2026-12-27T04:00:00.000Z");
  });

  it("a second request while one is pending is refused and writes nothing", async () => {
    const ahora = new Date("2026-12-11T22:00:00.000Z");
    await withTenantTransaction(ctxA, (tx) => solicitarCancelacionEnTx(tx, ctxA, ahora));

    const r = await withTenantTransaction(ctxA, (tx) => solicitarCancelacionEnTx(tx, ctxA, ahora));
    expect(r).toMatchObject({ ok: false, code: "CANCELACION_YA_PROGRAMADA" });

    expect(
      await getHarnessDb().solicitudCancelacion.count({ where: { empresaId: fixture.empresaA.id } }),
    ).toBe(1);
  });

  it("withdrawal appends a RETIRO row; a NEW request then becomes possible (append-only ledger)", async () => {
    const t1 = new Date("2026-12-11T22:00:00.000Z");
    const t2 = new Date("2026-12-12T22:00:00.000Z");
    await withTenantTransaction(ctxA, (tx) => solicitarCancelacionEnTx(tx, ctxA, t1));

    const retiro = await withTenantTransaction(ctxA, (tx) =>
      retirarCancelacionEnTx(tx, ctxA, t2),
    );
    expect(retiro.ok).toBe(true);

    const filas = await getHarnessDb().solicitudCancelacion.findMany({
      where: { empresaId: fixture.empresaA.id },
      orderBy: { fechaSolicitada: "asc" },
    });
    expect(filas).toHaveLength(2);
    expect(filas[1].tipo).toBe("RETIRO");

    // After the withdrawal, a fresh request is possible again (no pending one).
    const nueva = await withTenantTransaction(ctxA, (tx) =>
      solicitarCancelacionEnTx(tx, ctxA, new Date("2026-12-13T22:00:00.000Z")),
    );
    expect(nueva.ok).toBe(true);
  });

  it("a session whose es_admin GUC is lowered cannot insert (DB wall behind the role check)", async () => {
    await expect(
      withTenantTransaction(ctxA, async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_es_admin', 'false', true)`;
        return solicitarCancelacionEnTx(tx, ctxA, new Date());
      }),
    ).rejects.toThrow();
  });
});
