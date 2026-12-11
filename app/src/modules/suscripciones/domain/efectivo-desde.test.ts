/**
 * Unit — `calcularEfectivoDesde` (billing PR4, D5): stored on the request row so the
 * gate reads a DATE, never a recomputation. max(request + N calendar days, open-row
 * fin); trial-time cancellation is effective at confirmation (no paid period).
 */

import { calcularEfectivoDesde } from "./fechas-suscripcion";

/** 2026-12-11 22:00Z = 2026-12-11 18:00 SD. */
const SOLICITUD = new Date("2026-12-11T22:00:00.000Z");
const AHORA = SOLICITUD;

describe("calcularEfectivoDesde", () => {
  it("ends access at the start of day avisoDias+1 in SD (the tenant keeps the whole 15th day)", () => {
    const r = calcularEfectivoDesde({
      fechaSolicitada: SOLICITUD,
      ahora: AHORA,
      avisoDias: 15,
      finPeriodo: null,
      enPrueba: false,
    });
    // Day 15 = 2026-12-26 SD; inclusive end = next SD midnight = 04:00Z.
    expect(r.toISOString()).toBe("2026-12-27T04:00:00.000Z");
  });

  it("honors a later paid-period end (the unsold notice days are honored, never charged)", () => {
    const r = calcularEfectivoDesde({
      fechaSolicitada: SOLICITUD,
      ahora: AHORA,
      avisoDias: 15,
      finPeriodo: new Date("2027-01-10T03:00:00.000Z"),
      enPrueba: false,
    });
    expect(r.toISOString()).toBe("2027-01-10T03:00:00.000Z");
  });

  it("keeps the notice day when the paid period ends sooner", () => {
    const r = calcularEfectivoDesde({
      fechaSolicitada: SOLICITUD,
      ahora: AHORA,
      avisoDias: 15,
      finPeriodo: new Date("2026-12-20T03:00:00.000Z"),
      enPrueba: false,
    });
    expect(r.toISOString()).toBe("2026-12-27T04:00:00.000Z");
  });

  it("is effective at confirmation for a trial (no paid period)", () => {
    const ahora = new Date("2026-12-11T22:00:00.000Z");
    const r = calcularEfectivoDesde({
      fechaSolicitada: ahora,
      ahora,
      avisoDias: 15,
      finPeriodo: new Date("2026-12-15T03:00:00.000Z"),
      enPrueba: true,
    });
    expect(r).toBe(ahora);
  });
});
