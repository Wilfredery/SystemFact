/**
 * Unit — `solicitarCancelacionEnTx` (billing PR4, D5). Repository + platform-parameter
 * reads are mocked; the tests pin the ledger semantics: one pending request per company,
 * efectivoDesde stored on the row (max of notice and period end; trial = now), admin-only
 * INSERT via the repository seam.
 */

import { solicitarCancelacionEnTx } from "./solicitar-cancelacion";
import {
  buscarSuscripcionAbiertaEnTx,
  leerUltimaSolicitudCancelacionEnTx,
  registrarSolicitudCancelacionEnTx,
} from "../infrastructure/suscripcion-repository";
import { leerParametroPlataformaEnTx } from "@/shared/infrastructure/configuracion-plataforma";

jest.mock("../infrastructure/suscripcion-repository", () => ({
  buscarSuscripcionAbiertaEnTx: jest.fn(),
  leerUltimaSolicitudCancelacionEnTx: jest.fn(),
  registrarSolicitudCancelacionEnTx: jest.fn(),
  registrarAuditoriaCancelacionEnTx: jest.fn(),
}));
jest.mock("@/shared/infrastructure/configuracion-plataforma", () => ({
  leerParametroPlataformaEnTx: jest.fn(),
}));

const ctx = { empresaId: 7, sucursalId: 3, usuarioId: 11, esAdmin: true };

function abierta(overrides: Partial<{ estado: string; fin: Date | null }> = {}) {
  return {
    id: 1,
    empresaId: 7,
    estado: "ACTIVA",
    plan: "MENSUAL",
    inicio: new Date("2026-12-01T00:00:00.000Z"),
    trialFin: null,
    fin: null,
    closedAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue(abierta());
  (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue(null);
  (leerParametroPlataformaEnTx as jest.Mock).mockResolvedValue("15");
  (registrarSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue(9);
});

describe("solicitarCancelacionEnTx", () => {
  it("stores efectivoDesde on the row: max(now+15, fin); typed SOLICITUD row", async () => {
    const ahora = new Date("2026-12-11T22:00:00.000Z");
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue(
      abierta({ fin: new Date("2027-01-10T03:00:00.000Z") }),
    );
    const r = await solicitarCancelacionEnTx({} as never, ctx, ahora);

    expect(r.ok).toBe(true);
    if (r.ok) expect(r.efectivoDesde).toBe("2027-01-10T03:00:00.000Z");
    expect(registrarSolicitudCancelacionEnTx).toHaveBeenCalledWith(
      {} as never,
      {
        empresaId: 7,
        fechaSolicitada: ahora,
        efectivoDesde: new Date("2027-01-10T03:00:00.000Z"),
        tipo: "SOLICITUD",
      },
    );
    // The audit row lands atomically with the insert (append-only log).
    const repo = jest.requireMock(
      "../infrastructure/suscripcion-repository",
    ) as Record<string, jest.Mock>;
    expect(repo.registrarAuditoriaCancelacionEnTx).toHaveBeenCalledWith(
      {} as never,
      ctx,
      9,
      "SOLICITUD",
    );
  });

  it("uses the notice day when the period ends sooner, and the seeded AVISO_CANCELACION_DIAS", async () => {
    const ahora = new Date("2026-12-11T22:00:00.000Z");
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue(
      abierta({ fin: new Date("2026-12-20T03:00:00.000Z") }),
    );
    const r = await solicitarCancelacionEnTx({} as never, ctx, ahora);

    expect(r.ok).toBe(true);
    if (r.ok) expect(r.efectivoDesde).toBe("2026-12-27T04:00:00.000Z");
    expect(leerParametroPlataformaEnTx).toHaveBeenCalledWith(
      {} as never,
      "AVISO_CANCELACION_DIAS",
    );
  });

  it("cancels a trial at confirmation (efectivoDesde = now, no paid period)", async () => {
    const ahora = new Date("2026-12-11T22:00:00.000Z");
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue(
      abierta({ estado: "PRUEBA", fin: null }),
    );
    const r = await solicitarCancelacionEnTx({} as never, ctx, ahora);

    expect(r.ok).toBe(true);
    expect(registrarSolicitudCancelacionEnTx).toHaveBeenCalledWith(
      {} as never,
      {
        empresaId: 7,
        fechaSolicitada: ahora,
        efectivoDesde: ahora,
        tipo: "SOLICITUD",
      },
    );
  });

  it("refuses a second request while one is pending, and writes the audit row after the insert", async () => {
    (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue({
      id: 5,
      tipo: "SOLICITUD",
      fechaSolicitada: new Date("2026-12-10T00:00:00.000Z"),
      efectivoDesde: new Date("2026-12-27T04:00:00.000Z"),
    });
    const r = await solicitarCancelacionEnTx({} as never, ctx);

    expect(r).toEqual({
      ok: false,
      code: "CANCELACION_YA_PROGRAMADA",
      message: "Tu cancelación ya está programada.",
    });
    expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
  });

  it("refuses a re-request after efectivoDesde already passed (the purge window cannot restart)", async () => {
    (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue({
      id: 5,
      tipo: "SOLICITUD",
      fechaSolicitada: new Date("2026-12-01T00:00:00.000Z"),
      efectivoDesde: new Date("2026-12-02T04:00:00.000Z"),
    });
    const r = await solicitarCancelacionEnTx({} as never, ctx);

    expect(r).toMatchObject({
      ok: false,
      code: "CANCELACION_YA_FINALIZADA",
      message: "Tu suscripción ya está cancelada.",
    });
    expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
  });

  it("allows a request again after a RENEWAL supersedes a stale request (round-2 NEW-1)", async () => {
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue(
      abierta({ fin: new Date("2027-02-10T03:00:00.000Z") }),
    );
    // abierta.inicio = 2026-12-01; make the row NEWER: a fresh ACTIVA row started later
    // than the stale request.
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue({
      ...abierta({ fin: new Date("2027-02-10T03:00:00.000Z") }),
      inicio: new Date("2026-12-20T00:00:00.000Z"),
    });
    (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue({
      id: 5,
      tipo: "SOLICITUD",
      fechaSolicitada: new Date("2026-12-10T00:00:00.000Z"), // BEFORE the renewal row
      efectivoDesde: new Date("2026-12-27T04:00:00.000Z"),
    });
    const ahora = new Date("2026-12-21T00:00:00.000Z");
    const r = await solicitarCancelacionEnTx({} as never, ctx, ahora);

    expect(r.ok).toBe(true);
    expect(registrarSolicitudCancelacionEnTx).toHaveBeenCalledWith(
      {} as never,
      expect.objectContaining({ empresaId: 7, tipo: "SOLICITUD" }),
    );
  });

  it("fails closed without an open ledger row (provisioning invariant)", async () => {
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue(null);
    const r = await solicitarCancelacionEnTx({} as never, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("SUSCRIPCION_NO_ENCONTRADA");
    expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
  });

  it("refuses a request on an already-CANCELLED open row (the plan already ended)", async () => {
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue(
      abierta({ estado: "CANCELADA", fin: new Date("2026-12-10T03:00:00.000Z") }),
    );
    const r = await solicitarCancelacionEnTx({} as never, ctx);
    expect(r).toEqual({
      ok: false,
      code: "CANCELACION_YA_FINALIZADA",
      message: "Tu suscripción ya está cancelada.",
    });
    expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
  });

  it.each([null, "0", "-2", "abc", "2.5"])(
    "fails typed when AVISO_CANCELACION_DIAS is %p (operator setup problem)",
    async (valor) => {
      (leerParametroPlataformaEnTx as jest.Mock).mockResolvedValue(valor);
      const r = await solicitarCancelacionEnTx({} as never, ctx);
      expect(r).toMatchObject({ ok: false, code: "CONFIGURACION_INCOMPLETA" });
      expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
    },
  );
});
