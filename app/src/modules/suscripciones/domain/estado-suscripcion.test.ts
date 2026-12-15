import { derivarEstadoSuscripcion, type SuscripcionAbiertaVista } from "./estado-suscripcion";

/**
 * odd/tasks/billing-feature.md v4 D4: the banner NEVER uses the stored estado — expiry is
 * DERIVED from the open row's dates against a now given in SD calendar terms. The gate is
 * DORMANT while FECHA_INICIO_FACTURACION is unset (nothing shows, nothing blocks).
 *
 * The row dates are exclusive next-midnight instants (billing PR1 domain): trialFin
 * 2027-01-12T04:00:00Z covers the whole SD day 2027-01-11.
 */

const abiertaPrueba = (over: Partial<SuscripcionAbiertaVista> = {}): SuscripcionAbiertaVista => ({
  estado: "PRUEBA",
  plan: null,
  trialFin: "2027-01-12T04:00:00.000Z",
  fin: null,
  efectivoDesde: null,
  ...over,
});

// now: midday of SD 2027-01-08 = 16:00Z.
const NOW = "2027-01-08T16:00:00.000Z";

describe("derivarEstadoSuscripcion", () => {
  it("is dormant while FECHA_INICIO_FACTURACION is unset: nothing shows, nothing locks", () => {
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: null,
      abierta: abiertaPrueba(),
      ahora: NOW,
    });
    expect(estado.visible).toBe(false);
    expect(estado.bloqueada).toBe(false);
  });

  it("an ACTIVE subscription is not shown as a warning", () => {
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2027-01-01",
      abierta: abiertaPrueba({ estado: "ACTIVA", plan: "MENSUAL", trialFin: null, fin: "2027-02-01T05:00:00.000Z" }),
      ahora: NOW,
    });
    expect(estado.visible).toBe(false);
    expect(estado.bloqueada).toBe(false);
  });

  it("counts the REMAINING trial days from the SD calendar (no negative days during the covered day)", () => {
    // trialFin is the start of SD 2027-01-12; on SD 2027-01-08 there are 4 full covered
    // days left (8, 9, 10, 11) — the covered day itself is never shown as 0.
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2027-01-01",
      abierta: abiertaPrueba(),
      ahora: NOW,
    });
    expect(estado.visible).toBe(true);
    if (!estado.visible) throw new Error("dormante");
    expect(estado.tipo).toBe("PRUEBA");
    expect(estado.diasRestantes).toBe(4);
    expect(estado.bloqueada).toBe(false);
  });

  it("the covered day itself still counts as a full day (no off-by-one early lock display)", () => {
    // now = 2027-01-11T20:00Z (16:00 SD on Jan 11, the LAST covered day): 1 day left.
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2027-01-01",
      abierta: abiertaPrueba(),
      ahora: "2027-01-11T20:00:00.000Z",
    });
    if (!estado.visible) throw new Error("dormante");
    expect(estado.tipo).toBe("PRUEBA");
    expect(estado.diasRestantes).toBe(1);
    expect(estado.bloqueada).toBe(false);
  });

  it("after trialFin the trial is expired and the company is blocked", () => {
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2027-01-01",
      abierta: abiertaPrueba(),
      ahora: "2027-01-12T04:00:00.001Z",
    });
    if (!estado.visible) throw new Error("dormante");
    expect(estado.tipo).toBe("PRUEBA");
    expect(estado.bloqueada).toBe(true);
    expect(estado.diasRestantes).toBe(0);
  });

  it("a paid period expired (fin passed) is blocked until renewed", () => {
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2027-01-01",
      abierta: abiertaPrueba({
        estado: "ACTIVA",
        plan: "MENSUAL",
        trialFin: null,
        fin: "2027-02-01T05:00:00.000Z",
      }),
      ahora: "2027-02-01T05:00:00.001Z",
    });
    if (!estado.visible) throw new Error("dormante");
    expect(estado.tipo).toBe("ACTIVA");
    expect(estado.bloqueada).toBe(true);
  });

  it("a cancellation request is shown with its effective date and blocks nothing early", () => {
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2027-01-01",
      abierta: abiertaPrueba({
        estado: "ACTIVA",
        plan: "ANUAL",
        trialFin: null,
        fin: "2027-12-31T05:00:00.000Z",
        efectivoDesde: "2027-02-15T05:00:00.000Z",
      }),
      ahora: NOW,
    });
    if (!estado.visible) throw new Error("dormante");
    expect(estado.tipo).toBe("ACTIVA");
    expect(estado.cancelacionEfectiva).toBe("2027-02-15T05:00:00.000Z");
    expect(estado.bloqueada).toBe(false);
  });

  it("keeps an expired row blocked when the request was clamped to its past fin (run-5 X-db5e88df3e)", () => {
    // The ledger state after filing against an already-expired row: efectivoDesde == fin
    // (the clamp), so max(fin, efectivoDesde) stays in the past and the gate NEVER
    // re-opens for the notice window.
    const finVencido = "2026-12-06T04:00:00.000Z";
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2026-01-01",
      abierta: abiertaPrueba({
        estado: "ACTIVA",
        plan: "MENSUAL",
        trialFin: null,
        fin: finVencido,
        efectivoDesde: finVencido,
      }),
      ahora: "2026-12-11T22:00:00.000Z",
    });
    if (!estado.visible) throw new Error("dormante");
    expect(estado.tipo).toBe("ACTIVA");
    expect(estado.bloqueada).toBe(true);
    expect(estado.diasRestantes).toBe(0);
    // The governing end stays the past fin, never the notice window.
    expect(estado.fin).toBe(finVencido);
  });

  it("a missing open row inside an activated platform is treated as blocked (fail-closed display)", () => {
    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: "2027-01-01",
      abierta: null,
      ahora: NOW,
    });
    expect(estado.visible).toBe(true);
    expect(estado.bloqueada).toBe(true);
  });
});
