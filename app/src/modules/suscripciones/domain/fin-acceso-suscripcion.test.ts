/**
 * Unit — `derivarFinAccesoParaPurga` (billing PR4, D7/A4; Judgment Day round-1): the
 * purge DERIVES the access-end instant from dates (never a stored flag) and REFUSES to
 * derive anything for a company whose access has NOT ended — a future-dated request,
 * a live ACTIVA row without fin, or a future trial all yield null (fail-closed).
 */

import { derivarFinAccesoParaPurga } from "./fin-acceso-suscripcion";

const AHORA = new Date("2026-12-11T22:00:00.000Z");

describe("derivarFinAccesoParaPurga", () => {
  it("a request whose efectivoDesde already passed governs", () => {
    const efectivoDesde = new Date("2026-12-01T03:00:00.000Z");
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: { efectivoDesde },
        abierta: { estado: "ACTIVA", fin: new Date("2026-12-20T03:00:00.000Z"), trialFin: null },
        ahora: AHORA,
      }),
    ).toBe(efectivoDesde);
  });

  it("a FUTURE-dated request means access has not ended — null (nothing to purge)", () => {
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: { efectivoDesde: new Date("2027-01-10T03:00:00.000Z") },
        abierta: { estado: "ACTIVA", fin: new Date("2026-12-20T03:00:00.000Z"), trialFin: null },
        ahora: AHORA,
      }),
    ).toBeNull();
  });

  it("a CANCELLED open row governs by its fin (webhook-written end)", () => {
    const fin = new Date("2026-12-05T03:00:00.000Z");
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: null,
        abierta: { estado: "CANCELADA", fin, trialFin: null },
        ahora: AHORA,
      }),
    ).toBe(fin);
  });

  it("an ACTIVA row whose fin passed governs by fin", () => {
    const fin = new Date("2026-12-05T03:00:00.000Z");
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: null,
        abierta: { estado: "ACTIVA", fin, trialFin: null },
        ahora: AHORA,
      }),
    ).toBe(fin);
  });

  it("an ACTIVA row WITHOUT fin is a live tenant — never derive from a stale trialFin", () => {
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: null,
        abierta: { estado: "ACTIVA", fin: null, trialFin: new Date("2026-01-01T04:00:00.000Z") },
        ahora: AHORA,
      }),
    ).toBeNull();
  });

  it("a trial whose end passed governs by trialFin (never-paid VENCIDA)", () => {
    const trialFin = new Date("2026-12-08T04:00:00.000Z");
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: null,
        abierta: { estado: "PRUEBA", fin: null, trialFin },
        ahora: AHORA,
      }),
    ).toBe(trialFin);
  });

  it("a live trial (end in the future) is not derivable yet", () => {
    expect(
      derivarFinAccesoParaPurga({
        solicitudPendiente: null,
        abierta: { estado: "PRUEBA", fin: null, trialFin: new Date("2027-01-01T04:00:00.000Z") },
        ahora: AHORA,
      }),
    ).toBeNull();
  });

  it("returns null without an open row (provisioning bug — never purge blind)", () => {
    expect(
      derivarFinAccesoParaPurga({ solicitudPendiente: null, abierta: null, ahora: AHORA }),
    ).toBeNull();
  });
});
