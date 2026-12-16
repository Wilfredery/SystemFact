/**
 * Compras UI — the read-only CxP (cuentas por pagar) panel (odd/tasks/compras.md,
 * T4: S8; FIN-4).
 *
 * A pure SERVER presentational component mirroring the reportes financial panel:
 * it renders the `Pagina<CxpFila>` that `consultarCxPAction` already returned —
 * rows, the page-independent Decimal summary strip, the empty state and LINK
 * pagination. It holds no data, issues no query and contains NO authorization
 * logic: the route only reaches it after the Administrador gate and the report's
 * own server-side role check (FIN-3), and the view is READ-ONLY by construction —
 * there is no payment-creation surface here (S8, YAGNI).
 *
 * The row type is DERIVED from the action's return contract, so this screen can
 * never drift from the shape the report module publishes (no hand-copied model).
 *
 * S6: every monetary figure is the fixed-point STRING the action returned and is
 * only formatted for display (`formatearMonto`); `fechaSD` is already a bare SD
 * calendar date and goes through the shared bare-date path.
 */

import type { consultarCxPAction } from "@/modules/reportes/http/actions.lectura";
import { formatearMonto } from "@/shared/ui/format/money";
import { formatearFechaSD } from "@/shared/ui/format/date";
import { ChipEstadoCompra } from "./ChipEstadoCompra";
import { CLASE_PANEL_RESULTADO, CLASE_SEPARADOR_PUNTEADO } from "./estilos-compra";
import {
  CLASE_TABLA,
  CLASE_TABLA_CABECERA,
  CLASE_TABLA_CONTENEDOR,
  CLASE_TABLA_PRIMERA_CELDA,
  CLASE_TABLA_PRIMERA_CELDA_CUERPO,
  CLASE_TABLA_TD,
  CLASE_TABLA_TD_R,
  CLASE_TABLA_TH,
  CLASE_TABLA_TH_R,
  CLASE_TABLA_TR,
} from "@/components/ui/table-classes";

/** The page of open payables the report action returns. */
type PaginaCxP = Extract<
  Awaited<ReturnType<typeof consultarCxPAction>>,
  { ok: true }
>["data"];

const TH = CLASE_TABLA_TH;
const TH_R = CLASE_TABLA_TH_R;
const TD = CLASE_TABLA_TD;
const TD_R = CLASE_TABLA_TD_R;
const TH_FIJA = CLASE_TABLA_PRIMERA_CELDA;
const TD_FIJA = CLASE_TABLA_PRIMERA_CELDA_CUERPO;
const ENLACE =
  "inline-flex items-center rounded-md border border-line px-3 py-1.5 text-sm font-medium text-ink";

export function CxpPanel({
  pagina,
  hrefPagina,
}: {
  readonly pagina: PaginaCxP;
  /** The route builds the link so this panel stays free of URL knowledge. */
  readonly hrefPagina: (page: number) => string;
}) {
  const saldoTotal = pagina.resumen.saldoTotal ?? "0.00";
  const comprasAbiertas = pagina.resumen.comprasAbiertas ?? String(pagina.total);
  const totalPaginas = Math.max(1, pagina.totalPages);

  return (
    <section
      aria-label="Cuentas por pagar"
      className={`mt-10 ${CLASE_PANEL_RESULTADO}`}
    >
      <div className="mb-3">
        <h2 className="text-lg font-semibold text-ink">
          Cuentas por pagar
        </h2>
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-ink-muted">
          <span className="tabular-nums">
            Saldo pendiente total: {formatearMonto(saldoTotal)}
          </span>
          <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
            {comprasAbiertas} compras abiertas
          </span>
        </p>
      </div>

      {pagina.filas.length === 0 ? (
        <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
          No hay cuentas por pagar pendientes.
        </p>
      ) : (
        <div className={CLASE_TABLA_CONTENEDOR}>
          <table className={CLASE_TABLA}>
            <thead className={CLASE_TABLA_CABECERA}>
              <tr>
                {/* The document id is the row identity, so it stays pinned (T2 step B). */}
                <th scope="col" className={`${TH} ${TH_FIJA}`}>Documento</th>
                <th scope="col" className={TH}>Proveedor</th>
                <th scope="col" className={TH}>Fecha</th>
                <th scope="col" className={TH}>Sucursal</th>
                <th scope="col" className={TH_R}>Total</th>
                <th scope="col" className={TH_R}>Pagos</th>
                <th scope="col" className={TH_R}>Saldo pendiente</th>
                <th scope="col" className={TH}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {pagina.filas.map((f) => (
                <tr
                  key={f.compraId}
                  data-testid={`cxp-fila-${f.compraId}`}
                  className={CLASE_TABLA_TR}
                >
                  <td className={`${TD} ${TD_FIJA} font-mono text-xs`}>{f.compraId}</td>
                  <td className={`${TD} font-medium text-ink`}>
                    {f.proveedorNombre}
                  </td>
                  <td className={TD}>{formatearFechaSD(f.fechaSD)}</td>
                  <td className={TD}>{f.sucursalNombre}</td>
                  <td className={TD_R}>{formatearMonto(f.total)}</td>
                  <td className={TD_R}>{formatearMonto(f.pagado)}</td>
                  <td className={`${TD_R} font-medium`}>{formatearMonto(f.saldoPendiente)}</td>
                  <td className={TD}>
                    <ChipEstadoCompra estado={f.estado} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav
        aria-label="Paginación cuentas por pagar"
        className="mt-4 flex items-center gap-3 text-sm"
      >
        {pagina.page > 1 && (
          <a href={hrefPagina(pagina.page - 1)} className={ENLACE}>
            Anterior
          </a>
        )}
        {pagina.page < totalPaginas && (
          <a href={hrefPagina(pagina.page + 1)} className={ENLACE}>
            Siguiente
          </a>
        )}
        <span className="flex flex-wrap items-center gap-x-3 text-ink-muted">
          <span className="tabular-nums">
            Página {pagina.page} de {totalPaginas}
          </span>
          <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
            {pagina.total} resultados
          </span>
        </span>
      </nav>
    </section>
  );
}
