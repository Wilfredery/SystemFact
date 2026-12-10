/**
 * Reader of the PLATFORM-level parameters (`CONFIGURACION_PLATAFORMA`, billing feature,
 * odd/tasks/billing-feature.md v4 D2). Not tenant data: every authenticated session may
 * read; writes exist only in the bootstrap context (operator CLI / seeds), so this module
 * is READ-ONLY on purpose. An absent row means "not set" (null) — e.g.
 * FECHA_INICIO_FACTURACION unset is exactly how the billing gate stays dormant. A value
 * that does not parse for its declared type is treated as absent (never throws), the same
 * posture as `MARGEN_GLOBAL_PCT` and `PLAZO_CREDITO`.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

export type ParametroPlataforma =
  | { readonly clave: "PRECIO_MENSUAL_USD"; readonly valor: string }
  | { readonly clave: "PRECIO_ANUAL_USD"; readonly valor: string }
  | { readonly clave: "DIAS_PRUEBA"; readonly valor: number }
  | { readonly clave: "AVISO_CANCELACION_DIAS"; readonly valor: number }
  | { readonly clave: "VENTANA_EXPORTACION_DIAS_HABILES"; readonly valor: number }
  | { readonly clave: "FECHA_INICIO_FACTURACION"; readonly valor: string };

/** @returns the open value of the key, or null when it is absent/unparseable. */
export async function leerParametroPlataformaEnTx(
  tx: PrismaTx,
  clave: string,
): Promise<string | null> {
  const fila = await tx.configuracionPlataforma.findFirst({
    where: { clave, vigenciaHasta: null },
    select: { valor: true },
  });
  return fila === null ? null : fila.valor;
}

/** @returns the open numeric value of the key, or null when absent/unparseable. */
export async function leerNumeroPlataformaEnTx(
  tx: PrismaTx,
  clave: string,
): Promise<number | null> {
  const bruto = await leerParametroPlataformaEnTx(tx, clave);
  if (bruto === null) return null;
  const numero = Number(bruto);
  return Number.isFinite(numero) ? numero : null;
}
