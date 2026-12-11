/**
 * Unit — `derivarEstadoSuscripcion` × cancellation (billing PR4, D5; Judgment Day
 * round-1 SEVERE-3/A1+B3): the gate/banner block at max(governing end, efectivoDesde) —
 * the unsold notice days are honored, never charged, and a trial cancellation locks at
 * confirmation ("no paid period").
 */

import { derivarEstadoSuscripcion } from "./estado-suscripcion";

const FIN = "2026-12-20T03:00:00.000Z"; // paid period end (exclusive)
const AVISO = "2026-12-27T04:00:00.000Z"; // notice end (exclusive) — later than FIN

function activa(efectivoDesde: string | null) {
  return {
    fechaInicioFacturacion: "2026-01-01",
    abierta: {
      estado: "ACTIVA",
      plan: "MENSUAL",
      trialFin: null,
      fin: FIN,
      efectivoDesde,
    },
    ahora: "2026-12-21T15:00:00.000Z",
  };
}

describe("derivarEstadoSuscripcion with a pending cancellation", () => {
  it("does NOT lock at fin while the notice end is later (unsold notice days honored)", () => {
    const r = derivarEstadoSuscripcion(activa(AVISO));
    expect(r).toMatchObject({
      visible: true,
      tipo: "ACTIVA",
      bloqueada: false,
      cancelacionEfectiva: AVISO,
    });
    // Covered days from Dec 21 through Dec 26 = 6 whole days of service left.
    expect(r.visible && r.diasRestantes).toBe(6);
  });

  it("locks the instant max(fin, efectivoDesde) passes", () => {
    const r = derivarEstadoSuscripcion({
      ...activa(AVISO),
      ahora: "2026-12-27T04:00:00.001Z",
    });
    expect(r).toMatchObject({ visible: true, tipo: "ACTIVA", bloqueada: true });
  });

  it("still locks at fin when the notice ends earlier (no request)", () => {
    const r = derivarEstadoSuscripcion(activa(null));
    expect(r).toMatchObject({ visible: true, bloqueada: true });
  });

  it("a trial cancellation locks at confirmation (efectivoDesde = now)", () => {
    const r = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2026-01-01",
      abierta: {
        estado: "PRUEBA",
        plan: null,
        trialFin: "2026-12-20T04:00:00.000Z",
        fin: null,
        efectivoDesde: "2026-12-11T22:00:00.000Z",
      },
      ahora: "2026-12-11T22:00:00.000Z",
    });
    expect(r).toMatchObject({
      visible: true,
      tipo: "PRUEBA",
      bloqueada: true,
      diasRestantes: 0,
    });
  });

  it("a trial without a request keeps working through trialFin (unchanged)", () => {
    const r = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2026-01-01",
      abierta: {
        estado: "PRUEBA",
        plan: null,
        trialFin: "2026-12-20T04:00:00.000Z",
        fin: null,
        efectivoDesde: null,
      },
      ahora: "2026-12-15T15:00:00.000Z",
    });
    expect(r).toMatchObject({ visible: true, bloqueada: false });
  });
});
