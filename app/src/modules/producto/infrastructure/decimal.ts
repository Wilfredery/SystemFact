/**
 * Decimal construction seam for the producto HTTP layer (odd/tasks/billing-feature.md
 * NOT related; extracted from the gga review of billing PR3a): the generated Prisma
 * client is a runtime dependency ONLY of infrastructure — the HTTP adapter hands plain
 * strings across the boundary and this helper (infrastructure) owns the Decimal.
 */

import { Prisma } from "@/generated/prisma/client";

/** Canonical decimal string -> Decimal. Throws on a non-numeric string (zod validates first). */
export function decimalDesdeTexto(texto: string): Prisma.Decimal {
  return new Prisma.Decimal(texto);
}

/** Nullable variant: null passes through as null. */
export function decimalNuloDesdeTexto(texto: string | null): Prisma.Decimal | null {
  return texto === null ? null : new Prisma.Decimal(texto);
}
