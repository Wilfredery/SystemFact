/**
 * Reportes UI — the dashboard KPI tiles (DB-1, DB-2).
 *
 * A pure SERVER presentational component: it renders ONLY the tiles present in the
 * {@link DashboardVista} the use case returned. The use case already enforced the role gate
 * and set non-permitted tiles to `null` (DB-2), so this component has no role logic at all —
 * it cannot render a tile whose data never reached it. Figures are Decimal strings formatted
 * for display via the reused cobros money formatter (never a float). This keeps UI a thin
 * projection of the server-authorized view (AGENTS.md "UI consumes use cases, never the ORM").
 */

import Link from "next/link";
import type { DashboardVista } from "../domain/dashboard";
import { formatearCantidad, formatearEntero } from "./format";
import { formatearMonto } from "@/shared/ui/format";
import {
  CLASE_TABLA,
  CLASE_TABLA_CABECERA,
  CLASE_TABLA_CONTENEDOR,
  CLASE_TABLA_TD,
  CLASE_TABLA_TD_R,
  CLASE_TABLA_TH,
  CLASE_TABLA_TH_R,
  CLASE_TABLA_TR,
} from "@/components/ui/table-classes";

// Tinta y sello (odd/tasks/ui-identity-arc.md S4, PR #1): restrained panel
// hierarchy (muted surface on the line border) and tabular KPI figures (sans —
// the serif is reserved for fiscal document identifiers / correlativos).
const CLASE_TILE =
  "rounded-md border border-line bg-surface-muted p-4";
const CLASE_TITULO = "text-xs font-semibold text-ink-muted";
const CLASE_VALOR = "mt-1 text-2xl font-bold text-ink tabular-nums";
const CLASE_SUB = "mt-1 text-xs text-ink-muted tabular-nums";

// Fluid KPI reflow (owner request 2026-12-12): the tiles flow in ONE grid so
// "Inventario valorizado" always sits beside "CxC — saldo pendiente" (2-col rows
// at sm/lg — the owner's effective viewport and the 1366 laptop), the four tiles
// share a single line at xl, and the top-products table participates in the same
// grid (3/4 width beside the link at xl, full width at sm/lg where a 3-column
// table needs the room) instead of being pinned full-width.
export function DashboardKpis({ vista }: { readonly vista: DashboardVista }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {vista.ventasDia !== null && (
        <section className={CLASE_TILE} aria-label="Ventas del día">
          <p className={CLASE_TITULO}>Ventas del día</p>
          <p className={CLASE_VALOR}>{formatearMonto(vista.ventasDia.neto)}</p>
          <p className={CLASE_SUB}>
            {formatearEntero(vista.ventasDia.operaciones)} operaciones confirmadas
          </p>
        </section>
      )}

      {vista.ventasMes !== null && (
        <section className={CLASE_TILE} aria-label="Ventas del mes">
          <p className={CLASE_TITULO}>Ventas del mes</p>
          <p className={CLASE_VALOR}>{formatearMonto(vista.ventasMes.neto)}</p>
          <p className={CLASE_SUB}>
            {formatearEntero(vista.ventasMes.operaciones)} operaciones confirmadas
          </p>
        </section>
      )}

      {vista.cxC !== null && (
        <section className={CLASE_TILE} aria-label="Cuentas por cobrar">
          <p className={CLASE_TITULO}>CxC — saldo pendiente</p>
          <p className={CLASE_VALOR}>{formatearMonto(vista.cxC.saldoTotal)}</p>
          <p className={CLASE_SUB}>
            {formatearEntero(vista.cxC.facturasPendientes)} facturas pendientes
          </p>
        </section>
      )}

      {vista.inventario !== null && (
        <section className={CLASE_TILE} aria-label="Inventario">
          <p className={CLASE_TITULO}>Inventario valorizado</p>
          <p className={CLASE_VALOR}>{formatearMonto(vista.inventario.valor)}</p>
          <p className={`${CLASE_SUB} flex flex-wrap gap-x-2`}>
            <span>{formatearCantidad(vista.inventario.unidades)} unidades</span>
            <span className="border-l border-line pl-2">
              {formatearEntero(vista.inventario.bajoStock)} bajo stock
            </span>
            <span className="border-l border-line pl-2">
              {formatearEntero(vista.inventario.agotados)} agotados
            </span>
          </p>
        </section>
      )}

      {vista.topVendedores !== null && (
        <section
          className={`${CLASE_TILE} sm:col-span-2 xl:col-span-3`}
          aria-label="Productos más vendidos"
        >
          <p className={CLASE_TITULO}>Productos más vendidos (mes)</p>
          {vista.topVendedores.length === 0 ? (
            <p className={CLASE_SUB}>Sin ventas confirmadas en el período.</p>
          ) : (
            <div className={`mt-3 ${CLASE_TABLA_CONTENEDOR}`}>
              <table className={CLASE_TABLA}>
                <thead className={CLASE_TABLA_CABECERA}>
                  <tr>
                    <th className={CLASE_TABLA_TH}>Producto</th>
                    <th className={CLASE_TABLA_TH_R}>Unidades</th>
                    <th className={CLASE_TABLA_TH_R}>Monto</th>
                  </tr>
                </thead>
                <tbody>
                  {vista.topVendedores.map((p) => (
                    <tr key={p.productoId} className={CLASE_TABLA_TR}>
                      <td className={CLASE_TABLA_TD}>{p.nombre}</td>
                      <td className={CLASE_TABLA_TD_R}>
                        {formatearCantidad(p.unidades)}
                      </td>
                      <td className={CLASE_TABLA_TD_R}>
                        {formatearMonto(p.monto)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <div className="sm:col-span-2 xl:col-span-1 flex items-center">
        <Link
          href="/reportes"
          className="inline-flex items-center justify-center rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink transition hover:bg-surface-muted"
        >
          Ir a Reportes
        </Link>
      </div>
    </div>
  );
}
