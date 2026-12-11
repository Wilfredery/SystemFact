/**
 * Unit — `derivarFinAccesoParaPurga` (billing PR4, D7/A4): the purge DERIVES the
 * access-end instant from dates (never a stored flag). Precedence: a pending
 * cancellation request's efectivoDesde (already the max of notice and period end at
 * insert) governs; otherwise the open row's fin; otherwise its trialFin; otherwise
 * null (billing never started for this company — nothing may be purged).
 */

import { derivarFinAccesoParaPurga } from "./fin-acceso-suscripcion";

describe("derivarFinAccesoParaPurga", () => {
  it("a pending cancellation request governs", () => {
    const efectivoDesde = new Date("2027-01-10T03:00:00.000Z");
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: { efectivoDesde },
        abierta: { estado: "ACTIVA", fin: new Date("2026-12-20T03:00:00.000Z"), trialFin: null },
      }),
    ).toBe(efectivoDesde);
  });

  it("without a request, the open row's fin governs (canceled or ended paid period)", () => {
    const fin = new Date("2026-12-20T03:00:00.000Z");
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: null,
        abierta: { estado: "CANCELADA", fin, trialFin: null },
      }),
    ).toBe(fin);
  });

  it("without fin, the trial end governs (never-paid VENCIDA)", () => {
    const trialFin = new Date("2026-12-08T04:00:00.000Z");
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: null,
        abierta: { estado: "PRUEBA", fin: null, trialFin },
      }),
    ).toBe(trialFin);
  });

  it("returns null before billing ever started (pre-activation PRUEBA has no dates)", () => {
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: null,
        abierta: { estado: "PRUEBA", fin: null, trialFin: null },
      }),
    ).toBeNull();
  });

  it("returns null without an open row (provisioning bug — never purge blind)", () => {
    expect(derivarFinAccesoParaPurga({ solicitudPendiente: null, abierta: null })).toBeNull();
  });
});
