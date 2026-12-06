/**
 * Producto domain — suggested sale price from average cost and a margin.
 *
 * ADR-013: pure TypeScript; no Next.js, React, Prisma or Supabase. Money crosses the
 * boundary as `Decimal`-compatible strings (never `number`), `decimal.js` keeps the
 * arithmetic exact.
 *
 * Rules (odd/tasks/pricing-margin.md S1-S2, S6-S8):
 *   - suggested net price = costoPromedio x (1 + margin / 100), rounded half-up to 2 dp.
 *     `precioVenta` is stored NET of ITBIS (ITBIS is added per line at sale), so the
 *     suggestion is net too.
 *   - ITBIS is a preview ON TOP of the margin: round2(net x tasa / 100). A product with
 *     tasa 0 (exempt) gets none.
 *   - The product's own margin (even 0) overrides the global one.
 *   - No cost, no margin, or a negative margin: no suggestion (typed result, no throw).
 *     Callers pass well-formed numeric strings (they come from Decimal DB columns); a
 *     malformed string is a programming error and `Decimal` throws.
 */

import { Decimal } from "decimal.js";

export interface PrecioSugeridoInput {
  /** Company-wide average cost, ITBIS-exclusive (12,2). Null/zero = no cost yet. */
  readonly costoPromedio: string | null;
  /** The product's own margin %, or null when it has none. */
  readonly margenProducto: string | null;
  /** The company's global margin %, or null when none is configured. */
  readonly margenGlobal: string | null;
  /** ITBIS rate % of the product ("18", "16", "0"). */
  readonly tasaItbis: string;
}

export type MotivoSinSugerencia = "SIN_COSTO" | "SIN_MARGEN" | "MARGEN_INVALIDO";

export type PrecioSugerido =
  | {
      readonly ok: true;
      readonly margenAplicado: string;
      readonly origenMargen: "PRODUCTO" | "GLOBAL";
      /** Net of ITBIS: the value to store in `precioVenta` when confirmed. */
      readonly precioVentaSugerido: string;
      readonly itbisUnitario: string;
      readonly precioConItbis: string;
    }
  | { readonly ok: false; readonly motivo: MotivoSinSugerencia };

export function calcularPrecioSugerido(
  input: PrecioSugeridoInput,
): PrecioSugerido {
  if (input.costoPromedio === null || new Decimal(input.costoPromedio).lte(0)) {
    return { ok: false, motivo: "SIN_COSTO" };
  }

  const origenMargen = input.margenProducto !== null ? "PRODUCTO" : "GLOBAL";
  const margenAplicado =
    input.margenProducto !== null ? input.margenProducto : input.margenGlobal;
  if (margenAplicado === null) {
    return { ok: false, motivo: "SIN_MARGEN" };
  }

  const margen = new Decimal(margenAplicado);
  if (margen.isNegative()) {
    return { ok: false, motivo: "MARGEN_INVALIDO" };
  }

  const neto = new Decimal(input.costoPromedio)
    .times(new Decimal(1).plus(margen.div(100)))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const itbis = neto
    .times(new Decimal(input.tasaItbis).div(100))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    ok: true,
    margenAplicado,
    origenMargen,
    precioVentaSugerido: neto.toFixed(2),
    itbisUnitario: itbis.toFixed(2),
    precioConItbis: neto.plus(itbis).toFixed(2),
  };
}
