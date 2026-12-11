/**
 * Unit — the subscription write gate (odd/tasks/billing-feature.md v4 D4, PR3).
 *
 * The decision is DERIVED from the open ledger row's dates through the existing pure
 * `derivarEstadoSuscripcion` (never from the stored estado). No DB: the transaction is
 * stubbed at the three reads the derivation needs, so these tests exercise the real
 * repository → derivation → decision chain.
 *
 * Covered: dormant platform (never blocks), covered trial, expired trial, expired paid
 * period, and fail-CLOSED when the platform is activated but the open row is missing.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  CODIGO_SUSCRIPCION_VENCIDA,
  MENSAJE_SUSCRIPCION_VENCIDA,
  SuscripcionVencidaError,
  verificarSuscripcionVigenteEnTx,
} from "./verificar-suscripcion";

/** Fixed clock: every boundary below is anchored to this instant. */
const AHORA = new Date("2026-12-11T15:00:00.000Z");
const FUTURO = new Date("2027-01-11T04:00:00.000Z");
const PASADO = new Date("2026-12-01T04:00:00.000Z");

interface FilaAbiertaSpec {
  readonly estado: "PRUEBA" | "ACTIVA" | "VENCIDA" | "CANCELADA";
  readonly plan?: string | null;
  readonly trialFin?: Date | null;
  readonly fin?: Date | null;
  readonly inicio?: Date;
}

interface TxSpec {
  /** FECHA_INICIO_FACTURACION: `undefined`/`null` means the platform is NOT activated. */
  readonly fechaInicioFacturacion?: string | null;
  readonly abierta?: FilaAbiertaSpec | null;
  readonly solicitud?: { readonly efectivoDesde: Date } | null;
}

/**
 * Stub of the three tenant reads the derivation performs. Each Prisma call is a jest
 * mock, so a test can also assert the gate never writes anything.
 */
function txCon(spec: TxSpec): PrismaTx {
  const fecha = spec.fechaInicioFacturacion ?? null;
  const abierta =
    spec.abierta === undefined || spec.abierta === null
      ? null
      : {
          id: 1,
          empresaId: 1,
          estado: spec.abierta.estado,
          plan: spec.abierta.plan ?? null,
          inicio: spec.abierta.inicio ?? new Date("2026-12-01T00:00:00.000Z"),
          trialFin: spec.abierta.trialFin ?? null,
          fin: spec.abierta.fin ?? null,
          closedAt: null,
        };

  return {
    configuracionPlataforma: {
      findFirst: jest.fn(async () => (fecha === null ? null : { valor: fecha })),
    },
    suscripcion: { findFirst: jest.fn(async () => abierta) },
    solicitudCancelacion: { findFirst: jest.fn(async () => spec.solicitud ?? null) },
  } as unknown as PrismaTx;
}

describe("verificarSuscripcionVigenteEnTx", () => {
  it("stays DORMANT while FECHA_INICIO_FACTURACION is unset: an expired trial never blocks", async () => {
    const tx = txCon({
      fechaInicioFacturacion: null,
      abierta: { estado: "PRUEBA", plan: "MENSUAL", trialFin: PASADO },
    });

    await expect(verificarSuscripcionVigenteEnTx(tx, 1, AHORA)).resolves.toBeUndefined();
  });

  it("stays DORMANT when the platform was never activated, even with no open row (no fail-closed while dormant)", async () => {
    const tx = txCon({ fechaInicioFacturacion: null, abierta: null });

    await expect(verificarSuscripcionVigenteEnTx(tx, 1, AHORA)).resolves.toBeUndefined();
  });

  it("allows the write while the active trial still covers today", async () => {
    const tx = txCon({
      fechaInicioFacturacion: "2026-12-01",
      abierta: { estado: "PRUEBA", plan: "MENSUAL", trialFin: FUTURO },
    });

    await expect(verificarSuscripcionVigenteEnTx(tx, 1, AHORA)).resolves.toBeUndefined();
  });

  it("allows the write while a paid period still covers today", async () => {
    const tx = txCon({
      fechaInicioFacturacion: "2026-12-01",
      abierta: { estado: "ACTIVA", plan: "ANUAL", fin: FUTURO },
    });

    await expect(verificarSuscripcionVigenteEnTx(tx, 1, AHORA)).resolves.toBeUndefined();
  });

  it("blocks a write when the trial expired, with the frozen code and the Spanish user message", async () => {
    const tx = txCon({
      fechaInicioFacturacion: "2026-12-01",
      abierta: { estado: "PRUEBA", plan: "MENSUAL", trialFin: PASADO },
    });

    const error = await verificarSuscripcionVigenteEnTx(tx, 1, AHORA).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SuscripcionVencidaError);
    expect((error as SuscripcionVencidaError).code).toBe(CODIGO_SUSCRIPCION_VENCIDA);
    expect(CODIGO_SUSCRIPCION_VENCIDA).toBe("SUSCRIPCION_VENCIDA");
    expect((error as SuscripcionVencidaError).message).toBe(
      "Tu suscripción está vencida. Renueva tu plan en la pantalla Suscripción para volver a registrar movimientos.",
    );
    expect((error as SuscripcionVencidaError).message).toBe(MENSAJE_SUSCRIPCION_VENCIDA);
  });

  it("blocks a write when the paid period expired (derived from fin, never from the stored estado)", async () => {
    const tx = txCon({
      fechaInicioFacturacion: "2026-12-01",
      abierta: { estado: "ACTIVA", plan: "MENSUAL", fin: PASADO },
    });

    await expect(verificarSuscripcionVigenteEnTx(tx, 1, AHORA)).rejects.toMatchObject({
      code: "SUSCRIPCION_VENCIDA",
    });
  });

  it("fails CLOSED when the platform is activated but the open row is missing", async () => {
    const tx = txCon({ fechaInicioFacturacion: "2026-12-01", abierta: null });

    await expect(verificarSuscripcionVigenteEnTx(tx, 1, AHORA)).rejects.toMatchObject({
      code: "SUSCRIPCION_VENCIDA",
    });
  });

  it("fails CLOSED when an activated trial row has no trialFin (provisioning bug)", async () => {
    const tx = txCon({
      fechaInicioFacturacion: "2026-12-01",
      abierta: { estado: "PRUEBA", plan: null, trialFin: null },
    });

    await expect(verificarSuscripcionVigenteEnTx(tx, 1, AHORA)).rejects.toMatchObject({
      code: "SUSCRIPCION_VENCIDA",
    });
  });

  it("never writes: the decision is read-only", async () => {
    const tx = txCon({
      fechaInicioFacturacion: "2026-12-01",
      abierta: { estado: "PRUEBA", trialFin: FUTURO },
    });

    await verificarSuscripcionVigenteEnTx(tx, 1, AHORA);

    const escrituras = Object.values(
      tx as unknown as Record<string, Record<string, unknown>>,
    ).flatMap((modelo) =>
      Object.entries(modelo ?? {}).filter(
        ([metodo]) => /^(create|update|delete|upsert|createMany|updateMany|deleteMany)$/.test(metodo),
      ),
    );
    expect(escrituras).toHaveLength(0);
  });
});
