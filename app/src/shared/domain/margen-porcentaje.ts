/**
 * Global margin percentage helpers (feature pricing-margin, S3/S8).
 *
 * Pure TS, ADR-013: no Next.js, React, Prisma or Supabase. The margin is a
 * Decimal percentage carried as a canonical decimal STRING, never a `number`.
 * The value lives in CONFIGURACION_EMPRESA under `MARGEN_GLOBAL_PCT`; the DB
 * read lives in `shared/infrastructure/margen-global-config.ts`.
 */
import { Decimal } from "decimal.js";

/** `ConfiguracionEmpresa.clave` holding the empresa's global margin %. */
export const CLAVE_MARGEN_GLOBAL = "MARGEN_GLOBAL_PCT";

/** Same bounds as the per-product margin (`Producto.margenPorcentaje`). */
const MARGEN_MAXIMO = new Decimal("999.99");

/** 1 to 3 integer digits, optionally up to 2 decimals. */
const FORMATO_MARGEN = /^\d{1,3}(\.\d{1,2})?$/;

export type ParseoMargenPorcentaje =
  | { readonly ok: true; readonly valor: string }
  | { readonly ok: false };

/**
 * Parse a margin percentage typed by a person or read from storage. Accepts
 * 0..999.99 with at most 2 decimals (the ITBIS parser does not fit: it takes
 * lists and a 0..100 range). Returns the canonical spelling ("30", "30.5").
 */
export function parsearMargenPorcentaje(texto: string): ParseoMargenPorcentaje {
  const limpio = texto.trim();
  if (!FORMATO_MARGEN.test(limpio)) return { ok: false };
  const valor = new Decimal(limpio);
  if (valor.greaterThan(MARGEN_MAXIMO)) return { ok: false };
  return { ok: true, valor: valor.toString() };
}
