/**
 * Unit — `retirarCancelacionEnTx` (billing PR4, D5): withdrawal = a NEW typed RETIRO
 * ledger row (never an edit), allowed until efectivoDesde.
 */

import { retirarCancelacionEnTx } from "./retirar-cancelacion";
import { calcularEfectivoDesde } from "../domain/fechas-suscripcion";
import {
  buscarSuscripcionAbiertaEnTx,
  leerUltimaSolicitudCancelacionEnTx,
  registrarSolicitudCancelacionEnTx,
} from "../infrastructure/suscripcion-repository";

jest.mock("../infrastructure/suscripcion-repository", () => ({
  buscarSuscripcionAbiertaEnTx: jest.fn(),
  leerUltimaSolicitudCancelacionEnTx: jest.fn(),
  registrarSolicitudCancelacionEnTx: jest.fn(),
  registrarAuditoriaCancelacionEnTx: jest.fn(),
}));

const ctx = { empresaId: 7, sucursalId: 3, usuarioId: 11, esAdmin: true };
const ahora = new Date("2026-12-15T00:00:00.000Z");

beforeEach(() => {
  jest.clearAllMocks();
  (registrarSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue(11);
  // Invariant default: an open ACTIVA row opened before the request below.
  (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue({
    id: 2,
    estado: "ACTIVA",
    inicio: new Date("2026-12-01T00:00:00.000Z"),
    fin: new Date("2027-01-01T00:00:00.000Z"),
  });
});

describe("retirarCancelacionEnTx", () => {
  it("appends a typed RETIRO row when a request is pending and the window is open", async () => {
    (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue({
      id: 5,
      tipo: "SOLICITUD",
      fechaSolicitada: new Date("2026-12-10T00:00:00.000Z"),
      efectivoDesde: new Date("2026-12-27T04:00:00.000Z"),
    });
    const r = await retirarCancelacionEnTx({} as never, ctx, ahora);

    expect(r.ok).toBe(true);
    expect(registrarSolicitudCancelacionEnTx).toHaveBeenCalledWith(
      {} as never,
      {
        empresaId: 7,
        fechaSolicitada: ahora,
        efectivoDesde: ahora,
        tipo: "RETIRO",
      },
    );
    // Who unlocked the company is recoverable (append-only, atomic with the insert).
    const repo = jest.requireMock(
      "../infrastructure/suscripcion-repository",
    ) as Record<string, jest.Mock>;
    expect(repo.registrarAuditoriaCancelacionEnTx).toHaveBeenCalledWith(
      {} as never,
      ctx,
      11,
      "RETIRO",
    );
  });

  it("refuses when no request is pending (latest row is a previous withdrawal)", async () => {
    (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue({
      id: 6,
      tipo: "RETIRO",
      fechaSolicitada: new Date("2026-12-12T00:00:00.000Z"),
      efectivoDesde: new Date("2026-12-12T00:00:00.000Z"),
    });
    const r = await retirarCancelacionEnTx({} as never, ctx, ahora);
    expect(r).toEqual({
      ok: false,
      code: "CANCELACION_NO_PROGRAMADA",
      message: "No tienes una cancelación programada.",
    });
    expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
  });

  it("refuses a request superseded by a renewal (stale: fechaSolicitada < current row inicio)", async () => {
    // Judgment Day round-2 NEW-1: the webhook opened a fresh ACTIVA row after the
    // request; the stale request no longer governs, so there is nothing to withdraw.
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue({
      id: 3,
      estado: "ACTIVA",
      inicio: new Date("2026-12-12T00:00:00.000Z"),
      fin: null,
    });
    (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue({
      id: 5,
      tipo: "SOLICITUD",
      fechaSolicitada: new Date("2026-12-10T00:00:00.000Z"),
      efectivoDesde: new Date("2026-12-27T04:00:00.000Z"),
    });
    const r = await retirarCancelacionEnTx({} as never, ctx, ahora);

    expect(r).toEqual({
      ok: false,
      code: "CANCELACION_NO_PROGRAMADA",
      message: "No tienes una cancelación programada.",
    });
    expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
  });

  it("closes the withdraw-then-re-request loop when the row was already expired (run-5 X-db5e88df3e)", async () => {
    // The request is filed against an already-expired row: efectivoDesde clamps to the
    // past fin (calcularEfectivoDesde), so there is no open withdrawal window left — the
    // admin cannot withdraw and file again to restart the notice window indefinitely.
    const fechaSolicitada = new Date("2026-12-11T22:00:00.000Z");
    const finVencido = new Date("2026-12-06T04:00:00.000Z");
    (buscarSuscripcionAbiertaEnTx as jest.Mock).mockResolvedValue({
      id: 2,
      estado: "ACTIVA",
      inicio: new Date("2026-12-01T00:00:00.000Z"),
      fin: finVencido,
    });
    (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue({
      id: 5,
      tipo: "SOLICITUD",
      fechaSolicitada,
      efectivoDesde: calcularEfectivoDesde({
        fechaSolicitada,
        ahora: fechaSolicitada,
        avisoDias: 15,
        finPeriodo: finVencido,
        enPrueba: false,
      }),
    });
    const r = await retirarCancelacionEnTx({} as never, ctx, ahora);

    expect(r).toEqual({
      ok: false,
      code: "CANCELACION_VENTANA_CERRADA",
      message: "La cancelación ya es efectiva; contacta a soporte.",
    });
    expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
  });

  it("refuses after efectivoDesde (the window is closed)", async () => {
    (leerUltimaSolicitudCancelacionEnTx as jest.Mock).mockResolvedValue({
      id: 5,
      tipo: "SOLICITUD",
      fechaSolicitada: new Date("2026-12-01T00:00:00.000Z"),
      efectivoDesde: new Date("2026-12-14T04:00:00.000Z"),
    });
    const r = await retirarCancelacionEnTx({} as never, ctx, ahora);
    expect(r).toEqual({
      ok: false,
      code: "CANCELACION_VENTANA_CERRADA",
      message: "La cancelación ya es efectiva; contacta a soporte.",
    });
    expect(registrarSolicitudCancelacionEnTx).not.toHaveBeenCalled();
  });
});
