/**
 * Integration — subscription write gate (real DB `systemfact_test`, RLS ON, as the
 * least-privilege app role through `withTenantTransaction`). odd/tasks/billing-feature.md
 * v4 D4 / S-choke / S-wiring, billing PR3.
 *
 * Proves the choke point end to end:
 *   - an EXPIRED company (open ledger row with fin in the past, built exactly the way the
 *     ledger demands: close the open row with closedAt + INSERT a new ACTIVA row) has its
 *     opted-in WRITE refused with the stable code `SUSCRIPCION_VENCIDA` BEFORE the callback
 *     runs, so no money/inventory row is ever written;
 *   - the same write WITHOUT the opt-in (default "omitir") still runs — zero behavior
 *     change for every pre-existing call site;
 *   - READS stay open while blocked: the venta read use case and the /suscripcion reads
 *     (state + banner) still work, and the banner reports `bloqueada: true`;
 *   - a DORMANT platform (FECHA_INICIO_FACTURACION unset) never blocks, even for an expired
 *     row — the lock cannot fire before the owner activates billing;
 *   - a covered company is never blocked.
 */

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  CODIGO_SUSCRIPCION_VENCIDA,
  SuscripcionVencidaError,
} from "@/modules/suscripciones/application/verificar-suscripcion";
import { leerAvisoSuscripcionEnTx } from "@/modules/suscripciones/application/leer-aviso-suscripcion";
import { buscarSuscripcionAbiertaEnTx } from "@/modules/suscripciones/infrastructure/suscripcion-repository";
import { crearVenta, listarVentas } from "@/modules/venta/application/venta-service";
import { DESCUENTO_CERO } from "@/modules/venta/domain/venta";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "@/integration/setup/fixtures";

const DIA_MS = 24 * 60 * 60 * 1000;

describe("subscription write gate (real DB)", () => {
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

  /** Operator write of a platform parameter (the owner's operator CLI does the same). */
  const setFechaInicioFacturacion = (valor: string) =>
    getHarnessDb().configuracionPlataforma.create({
      data: { clave: "FECHA_INICIO_FACTURACION", valor, tipo: "FECHA" },
    });

  /**
   * Replace the company's open ledger row: the ledger is APPEND-ONLY, so a state change is
   * "close the open row + INSERT a new one" (migration 20261211010000_suscripcion_cierre
   * allows the operator/bootstrap context to set closedAt and nothing else).
   */
  const reemplazarSuscripcionAbierta = (datos: {
    estado: "PRUEBA" | "ACTIVA";
    plan?: "MENSUAL" | "ANUAL";
    trialFin?: Date;
    fin?: Date;
  }) =>
    getHarnessDb().$transaction(async (tx) => {
      const abierta = await tx.suscripcion.findFirstOrThrow({
        where: { empresaId: fixture.empresaA.id, closedAt: null },
        select: { id: true },
      });
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
      await tx.suscripcion.update({
        where: { id: abierta.id },
        data: { closedAt: new Date() },
      });
      await tx.suscripcion.create({
        data: { empresaId: fixture.empresaA.id, ...datos },
      });
    });

  /** A sale draft the fixture's own catalog can express (never created when blocked). */
  const ventaDePrueba = () => ({
    clienteId: null,
    fecha: new Date(),
    lineas: [
      {
        productoId: fixture.productos.prodA1.id,
        cantidad: "1.000",
        precioUnitario: "10.00",
        descuento: DESCUENTO_CERO,
      },
    ],
  });

  it("refuses an expired company's opted-in venta write with SUSCRIPCION_VENCIDA and writes nothing", async () => {
    await setFechaInicioFacturacion("2026-12-01");
    await reemplazarSuscripcionAbierta({
      estado: "ACTIVA",
      plan: "MENSUAL",
      fin: new Date(Date.now() - 2 * DIA_MS),
    });

    let corrioElCallback = false;
    await expect(
      withTenantTransaction(
        ctxA,
        async (tx) => {
          corrioElCallback = true;
          return crearVenta(tx, ctxA, ventaDePrueba());
        },
        { suscripcion: "verificar" },
      ),
    ).rejects.toBeInstanceOf(SuscripcionVencidaError);

    // The callback never ran, so nothing of the sale survived the refusal.
    expect(corrioElCallback).toBe(false);
    expect(await getHarnessDb().venta.count({ where: { empresaId: ctxA.empresaId } })).toBe(0);
    expect(
      await getHarnessDb().factura.count({ where: { empresaId: ctxA.empresaId } }),
    ).toBe(0);
  });

  it("reports the stable code SUSCRIPCION_VENCIDA on the thrown gate error", async () => {
    await setFechaInicioFacturacion("2026-12-01");
    await reemplazarSuscripcionAbierta({
      estado: "ACTIVA",
      plan: "ANUAL",
      fin: new Date(Date.now() - DIA_MS),
    });

    const error = await withTenantTransaction(ctxA, async () => "sin ejecutar", {
      suscripcion: "verificar",
    }).catch((e: unknown) => e);

    expect(CODIGO_SUSCRIPCION_VENCIDA).toBe("SUSCRIPCION_VENCIDA");
    expect((error as SuscripcionVencidaError).code).toBe("SUSCRIPCION_VENCIDA");
  });

  it("keeps the pre-existing behavior for every call site that does not opt in (default omitir)", async () => {
    await setFechaInicioFacturacion("2026-12-01");
    await reemplazarSuscripcionAbierta({
      estado: "ACTIVA",
      plan: "MENSUAL",
      fin: new Date(Date.now() - 2 * DIA_MS),
    });

    const valor = await withTenantTransaction(ctxA, async () => "corrio");
    expect(valor).toBe("corrio");
  });

  it("never blocks while the platform is DORMANT, even for an expired row", async () => {
    // No FECHA_INICIO_FACTURACION row: the owner has not activated billing.
    await reemplazarSuscripcionAbierta({
      estado: "ACTIVA",
      plan: "MENSUAL",
      fin: new Date(Date.now() - 30 * DIA_MS),
    });

    const valor = await withTenantTransaction(ctxA, async () => "corrio", {
      suscripcion: "verificar",
    });
    expect(valor).toBe("corrio");
  });

  it("allows the write while the trial still covers today", async () => {
    await setFechaInicioFacturacion("2026-12-01");
    await reemplazarSuscripcionAbierta({
      estado: "PRUEBA",
      plan: "MENSUAL",
      trialFin: new Date(Date.now() + 3 * DIA_MS),
    });

    const valor = await withTenantTransaction(ctxA, async () => "corrio", {
      suscripcion: "verificar",
    });
    expect(valor).toBe("corrio");
  });

  it("keeps READS open for a blocked company: the venta list still works", async () => {
    await setFechaInicioFacturacion("2026-12-01");
    await reemplazarSuscripcionAbierta({
      estado: "ACTIVA",
      plan: "MENSUAL",
      fin: new Date(Date.now() - 2 * DIA_MS),
    });

    const resultado = await withTenantTransaction(ctxA, (tx) =>
      listarVentas(tx, ctxA, { page: 1, limit: 25 }),
    );

    expect(resultado.ok).toBe(true);
    if (resultado.ok) expect(resultado.data.total).toBe(0);
  });

  it("keeps the /suscripcion reads working while blocked (row + banner state)", async () => {
    await setFechaInicioFacturacion("2026-12-01");
    await reemplazarSuscripcionAbierta({
      estado: "ACTIVA",
      plan: "MENSUAL",
      fin: new Date(Date.now() - 2 * DIA_MS),
    });

    const [abierta, aviso] = await withTenantTransaction(ctxA, async (tx) => [
      await buscarSuscripcionAbiertaEnTx(tx, ctxA.empresaId),
      await leerAvisoSuscripcionEnTx(tx, ctxA),
    ]);

    expect(abierta?.estado).toBe("ACTIVA");
    expect(aviso.ok).toBe(true);
    if (aviso.ok) {
      expect(aviso.estado.visible).toBe(true);
      expect(aviso.estado.bloqueada).toBe(true);
    }
  });

  it("never leaks the gate to another company: an expired company's neighbor keeps writing", async () => {
    await setFechaInicioFacturacion("2026-12-01");
    await reemplazarSuscripcionAbierta({
      estado: "ACTIVA",
      plan: "MENSUAL",
      fin: new Date(Date.now() - 2 * DIA_MS),
    });
    // Empresa B keeps a covered trial (the fixture-created open row + a future trialFin).
    await getHarnessDb().$transaction(async (tx) => {
      const abiertaB = await tx.suscripcion.findFirstOrThrow({
        where: { empresaId: fixture.empresaB.id, closedAt: null },
        select: { id: true },
      });
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
      await tx.suscripcion.update({
        where: { id: abiertaB.id },
        data: { closedAt: new Date() },
      });
      await tx.suscripcion.create({
        data: {
          empresaId: fixture.empresaB.id,
          estado: "PRUEBA",
          trialFin: new Date(Date.now() + 5 * DIA_MS),
        },
      });
    });

    const ctxB: TenantCtx = {
      empresaId: fixture.empresaB.id,
      sucursalId: fixture.sucursalB1.id,
      usuarioId: fixture.usuarios.adminB.id,
      esAdmin: true,
      roles: ["Administrador"],
    } as TenantCtx;

    await expect(
      withTenantTransaction(ctxA, async () => "bloqueada", { suscripcion: "verificar" }),
    ).rejects.toMatchObject({ code: "SUSCRIPCION_VENCIDA" });

    await expect(
      withTenantTransaction(ctxB, async () => "libre", { suscripcion: "verificar" }),
    ).resolves.toBe("libre");
  });
});
