/**
 * Use case: read ONE product with its full projection (plan Step 2, S1).
 *
 * Exists so the edit dialog can prefill every editable field, including the row
 * `version` that drives the optimistic lock, from a fresh read instead of a
 * possibly stale list row. A missing id and a foreign-tenant id are
 * indistinguishable (PRODUCTO_NO_ENCONTRADO): no cross-tenant disclosure.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  PRODUCTO_NO_ENCONTRADO,
  VALIDATION_ERROR,
  messageFor,
  type ProductoErrorCode,
} from "../domain/errors";
import { leerMargenGlobalEnTx } from "@/shared/infrastructure/margen-global-config";
import {
  obtenerCostoPromedioEnTx,
  obtenerProductoDetalleEnTx,
} from "../infrastructure/producto-repository";
import {
  calcularPrecioSugerido,
  type PrecioSugerido,
} from "../domain/precio-sugerido";
import {
  mapearProductoConsulta,
  type ProductoConsultaItem,
} from "./producto-consulta-projection";

export interface ObtenerProductoDetalleInput {
  readonly id: number;
}

/**
 * Suggested sale price shown to a product manager (pricing-margin S4, S5): derived strings only,
 * never the raw cost. The domain result is already that shape.
 */
export type PrecioSugeridoVista = PrecioSugerido;

/** The single-product read: the list projection plus the manager-only suggestion. */
export type ProductoDetalleItem = ProductoConsultaItem & {
  readonly precioSugerido: PrecioSugeridoVista | null;
};

export type ObtenerProductoDetalleResult =
  | {
      ok: true;
      producto: ProductoConsultaItem;
      /** Null for a caller that may not manage products (cost and margins are not read). */
      precioSugerido: PrecioSugeridoVista | null;
    }
  | { ok: false; code: ProductoErrorCode; message: string };

function buildError(
  code: ProductoErrorCode,
): { ok: false; code: ProductoErrorCode; message: string } {
  return { ok: false, code, message: messageFor(code) };
}

export async function obtenerProductoDetalle(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: ObtenerProductoDetalleInput,
  tasasPermitidas: readonly string[],
  /** True only for roles in ROLES_GESTION_PRODUCTOS; decided by the adapter. */
  puedeGestionar: boolean,
): Promise<ObtenerProductoDetalleResult> {
  // The adapter validates too; the use case guards its own contract.
  if (!Number.isInteger(input.id) || input.id < 1) {
    return buildError(VALIDATION_ERROR);
  }

  const fila = await obtenerProductoDetalleEnTx(tx, ctx.empresaId, input.id);
  if (fila === null) {
    return buildError(PRODUCTO_NO_ENCONTRADO);
  }

  // Audit PR-3 (S4): the SAME capability flag decides both the suggestion and the
  // product's own margin in the projection — cost-derived figures, manager-only.
  const producto = mapearProductoConsulta(fila, tasasPermitidas, puedeGestionar);
  if (!puedeGestionar) {
    return { ok: true, producto, precioSugerido: null };
  }

  const costo = await obtenerCostoPromedioEnTx(tx, ctx.empresaId, input.id);
  const margenGlobal = await leerMargenGlobalEnTx(tx, ctx.empresaId);
  const precioSugerido = calcularPrecioSugerido({
    costoPromedio: costo === null ? null : costo.toFixed(2),
    margenProducto: producto.margenPorcentaje,
    margenGlobal,
    tasaItbis: producto.tasaItbis,
  });
  return { ok: true, producto, precioSugerido };
}
