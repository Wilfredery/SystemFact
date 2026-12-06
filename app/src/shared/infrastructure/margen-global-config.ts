/**
 * Reader of the per-empresa global margin (`MARGEN_GLOBAL_PCT`, feature
 * pricing-margin, S3). Uses the shared active-window seam; no caching.
 * An absent row means "no global margin" (null); a stored value that does not
 * parse is treated the same way and never throws (like `PLAZO_CREDITO`).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  CLAVE_MARGEN_GLOBAL,
  parsearMargenPorcentaje,
} from "@/shared/domain/margen-porcentaje";
import { leerConfigActivaEnTx } from "./configuracion-empresa";

/** @returns the margin as a canonical decimal string, or `null` when there is none. */
export async function leerMargenGlobalEnTx(
  tx: PrismaTx,
  empresaId: number,
  fecha: Date = new Date(),
): Promise<string | null> {
  const row = await leerConfigActivaEnTx(tx, empresaId, CLAVE_MARGEN_GLOBAL, fecha);
  if (row === null) return null;
  const parseo = parsearMargenPorcentaje(row.valor);
  return parseo.ok ? parseo.valor : null;
}
