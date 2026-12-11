/**
 * Unit — `feriadosCubrenVentana` (billing PR4, S2 "no early purge ever"; Judgment Day
 * round-1 SEVERE-4): a short window computed from a PARTIALLY-SEEDED holiday calendar
 * would silently purge EARLY. The calendar must be seeded at least through the window's
 * last calendar date before the purge may compute anything.
 */

import { feriadosCubrenVentana, TZ_SERVICIO } from "./fechas-suscripcion";
import { fromZonedTime } from "date-fns-tz";

// Fin de la ventana: 2027-01-30 SD end-of-day == 2027-01-31T04:00Z (SD = UTC-4).
const FIN_VENTANA = fromZonedTime("2027-01-31T00:00:00.000", TZ_SERVICIO);

describe("feriadosCubrenVentana", () => {
  it("accepts a calendar seeded through the window's last calendar date", () => {
    expect(
      feriadosCubrenVentana(
        [
          { fecha: "2027-01-01", nombre: "Año Nuevo" },
          { fecha: "2027-01-30", nombre: "Día Nacional" },
        ],
        FIN_VENTANA,
      ),
    ).toBe(true);
  });

  it("refuses a calendar whose coverage ends before the window", () => {
    expect(
      feriadosCubrenVentana([{ fecha: "2027-01-01", nombre: "Año Nuevo" }], FIN_VENTANA),
    ).toBe(false);
  });

  it("refuses an EMPTY calendar (the operator never seeded it)", () => {
    expect(feriadosCubrenVentana([], FIN_VENTANA)).toBe(false);
  });
});
