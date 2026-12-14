/**
 * Reportes application — the export range rule (audit PR-7 S4).
 *
 * Every CSV export that reads a date window must carry BOTH `desde` and `hasta` and span at
 * most 366 days, so one request cannot read a tenant's whole history. Inventario and CxC are
 * point-in-time snapshots that ignore the window, so they keep working without dates.
 *
 * The rule runs AFTER the role gate (the same `rolPermitidoParaReporte` the exporters use), so a
 * refused role still gets `REPORTE_NO_AUTORIZADO` and learns nothing about the rule.
 */

import { REPORTE_ID, type ReporteId } from "../domain/catalogo";
import { REPORTE_EXPORTACION_RANGO, REPORTE_NO_AUTORIZADO, messageFor } from "../domain/errors";
import { rangoExportacionValido, type ReporteFiltro } from "../domain/reporte-filtro";
import { error, type ReportResult } from "../domain/reporte-resultado";
import { rolPermitidoParaReporte } from "../domain/roles";
import { leerRolesUsuarioEnTx } from "../infrastructure/roles-repository";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";

/** Snapshot exports: the date window plays no part in their query. */
const SIN_VENTANA = new Set<ReporteId>([REPORTE_ID.INVENTARIO, REPORTE_ID.CXC]);

/**
 * `null` when the export may proceed; otherwise the typed refusal (role first, then range).
 */
export async function refusalDeRangoExportacion(
  tx: PrismaTx,
  ctx: TenantCtx,
  reporteId: ReporteId,
  filtro: ReporteFiltro,
): Promise<ReportResult<never> | null> {
  if (SIN_VENTANA.has(reporteId)) return null;
  const roles = await leerRolesUsuarioEnTx(tx, ctx);
  if (!rolPermitidoParaReporte(roles, reporteId)) {
    return error(REPORTE_NO_AUTORIZADO, messageFor(REPORTE_NO_AUTORIZADO));
  }
  if (!rangoExportacionValido(filtro)) {
    return error(REPORTE_EXPORTACION_RANGO, messageFor(REPORTE_EXPORTACION_RANGO));
  }
  return null;
}
