import {
  calcularEfectivoDesde,
  calcularFinPrueba,
  calcularFinVentanaDiasHabiles,
  esDiaHabil,
  type Feriado,
} from "./fechas-suscripcion";

/**
 * odd/tasks/billing-feature.md v4 D4/D5: all business-day math runs in
 * America/Santo_Domingo; boundaries are INCLUSIVE end-of-day so nothing locks or purges a
 * customer a day early. Pure domain: no DB, no Next, no Prisma.
 *
 * Reference instants: SD is UTC-4 year-round (no DST). 2027-01-01T00:00:00-04:00 ==
 * 2027-01-01T04:00:00Z.
 */

// 2027 calendar: Jan 1 = Friday (holiday: Año Nuevo), Jan 2 = Saturday, Jan 3 = Sunday,
// Jan 4 = Monday, Jan 5 = Tuesday, Jan 6 = Wednesday, Jan 7 = Thursday, Jan 8 = Friday.
const FERIADO_ANO_NUEVO: Feriado = { fecha: "2027-01-01", nombre: "Año Nuevo" };

describe("calcularFinPrueba", () => {
  it("sets trialFin at inclusive end-of-day (SD) of activation + trial days", () => {
    // Activation day 2027-01-04 (Monday) + 7 days => the whole day 2027-01-11 is covered;
    // the gate locks the tenant at 2027-01-12T00:00:00-04:00 = 2027-01-12T04:00:00Z.
    const fin = calcularFinPrueba({
      fechaInicioFacturacion: "2027-01-04",
      diasPrueba: 7,
    });
    expect(fin.toISOString()).toBe("2027-01-12T04:00:00.000Z");
  });

  it("rolls the activation date into SD before adding days (a UTC-evening activation is still that SD day)", () => {
    // 2027-01-05T03:00Z == 2027-01-04T23:00-04:00: the SD date is Jan 4, so trialFin is
    // Jan 12 SD end-of-day, not Jan 13.
    const fin = calcularFinPrueba({
      fechaInicioFacturacion: "2027-01-05T03:00:00Z",
      diasPrueba: 7,
    });
    expect(fin.toISOString()).toBe("2027-01-12T04:00:00.000Z");
  });
});

describe("esDiaHabil", () => {
  it("Monday-Friday without holiday is a business day; weekends are not", () => {
    expect(esDiaHabil("2027-01-04", [])).toBe(true); // Monday
    expect(esDiaHabil("2027-01-05", [])).toBe(true); // Tuesday
    expect(esDiaHabil("2027-01-09", [])).toBe(false); // Saturday
    expect(esDiaHabil("2027-01-10", [])).toBe(false); // Sunday
  });

  it("a date on the holiday calendar is not a business day even on a weekday", () => {
    expect(esDiaHabil("2027-01-01", [FERIADO_ANO_NUEVO])).toBe(false); // Friday
  });
});

/**
 * Run-5 X-db5e88df3e (cancel-loop): filing a request against an open row whose paid
 * period ALREADY ended must not extend governance past that fin. The old max() rule
 * returned now+aviso, re-opening the write gate for the whole notice window, so the
 * admin could withdraw near day 15 and file again — indefinitely.
 */
describe("calcularEfectivoDesde with an already-expired paid period", () => {
  /** 2026-12-11 22:00Z = 2026-12-11 18:00 SD. */
  const SOLICITUD = new Date("2026-12-11T22:00:00.000Z");
  /** Payed period that ended 2026-12-05 SD (exclusive next-midnight). */
  const FIN_VENCIDO = new Date("2026-12-06T04:00:00.000Z");

  it("clamps efectivoDesde to the past fin: no unsold notice days remain to honor", () => {
    const r = calcularEfectivoDesde({
      fechaSolicitada: SOLICITUD,
      ahora: SOLICITUD,
      avisoDias: 15,
      finPeriodo: FIN_VENCIDO,
      enPrueba: false,
    });
    expect(r.toISOString()).toBe("2026-12-06T04:00:00.000Z");
  });

  it("clamps at the boundary too (fin exactly at the request instant)", () => {
    // fin == ahora is already expired for the gate (now >= fin), so honoring notice days
    // here would re-open it just the same.
    const r = calcularEfectivoDesde({
      fechaSolicitada: SOLICITUD,
      ahora: SOLICITUD,
      avisoDias: 15,
      finPeriodo: SOLICITUD,
      enPrueba: false,
    });
    expect(r.toISOString()).toBe(SOLICITUD.toISOString());
  });
});

describe("calcularFinVentanaDiasHabiles", () => {
  it("counts N business days starting the first business day on or after the anchor; the window ends when the next day begins", () => {
    // Anchor Fri 2027-01-08: business days are Fri 8 (1), Mon 11 (2), Tue 12 (3),
    // Wed 13 (4), Thu 14 (5); fin = start of Fri 2027-01-15 = 2027-01-15T04:00:00Z.
    const fin = calcularFinVentanaDiasHabiles({
      desde: "2027-01-08T12:00:00Z",
      diasHabiles: 5,
      feriados: [],
    });
    expect(fin.toISOString()).toBe("2027-01-15T04:00:00.000Z");
  });

  it("skips weekends and calendar holidays; a weekend anchor starts counting on Monday", () => {
    // Anchor Sat 2027-01-02: first business day = Mon 2027-01-04 (Jan 1 is the holiday,
    // Sat/Sun excluded). 3 business days: Mon 4, Tue 5, Wed 6 => fin = Jan 7T04:00Z.
    const fin = calcularFinVentanaDiasHabiles({
      desde: "2027-01-02T15:00:00Z",
      diasHabiles: 3,
      feriados: [FERIADO_ANO_NUEVO],
    });
    expect(fin.toISOString()).toBe("2027-01-07T04:00:00.000Z");
  });
});
