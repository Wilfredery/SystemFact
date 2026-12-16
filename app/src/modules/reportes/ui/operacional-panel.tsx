/**
 * Reportes UI — the operational report result panel (slice B).
 *
 * A pure SERVER presentational component (AGENTS.md "server components by default"): it renders
 * the {@link Pagina} a consult action returned — the rows, the page-independent Decimal
 * summary, simple link-based pagination, and the role-authorized "Exportar CSV" affordance. It
 * holds NO data, issues NO query and contains NO authorization logic: the use case already
 * gated the read (the panel is only reached with a successful, role-authorized result), and the
 * export link points at `/reportes/exportar`, which re-enforces the SAME gate server-side
 * (EXP-4). The export control renders ONLY alongside a permitted data panel — never for a
 * denial — so it is list-before-export and gate-identical (EXP-5, decision 2.5.3).
 *
 * Money/quantities are Decimal strings formatted via the reused cobros display formatters
 * (never a float); fiscal codes (VIGENTE/B01/AGOTADO…) render verbatim (they are codes, not
 * copy). The discriminated {@link PanelOperativoProps} union keeps every column access
 * statically typed — no `any` (AGENTS.md "zero any").
 */

import Link from "next/link";
import type { Pagina } from "../domain/reporte-resultado";
import type {
  EstadoFacturaCelda,
  InventarioValorizadoFila,
  ProductoVendidoFila,
  VentasPeriodoFila,
} from "../domain/operacional";
import type { SeleccionReporte } from "./url";
import { construirHref, construirHrefExportar } from "./url";
import {
  formatearCantidad,
  formatearEntero,
} from "./format";
import { formatearMonto } from "@/shared/ui/format";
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
import {
  CLASE_PANEL_RESULTADO,
  CLASE_SEPARADOR_PUNTEADO,
} from "./estilos";

export type PanelOperativoProps =
  | {
      readonly reporte: "ventas";
      readonly pagina: Pagina<VentasPeriodoFila>;
      readonly seleccion: SeleccionReporte;
    }
  | {
      readonly reporte: "productos";
      readonly pagina: Pagina<ProductoVendidoFila>;
      readonly seleccion: SeleccionReporte;
    }
  | {
      readonly reporte: "inventario";
      readonly pagina: Pagina<InventarioValorizadoFila>;
      readonly seleccion: SeleccionReporte;
    }
  | {
      readonly reporte: "facturas";
      readonly pagina: Pagina<EstadoFacturaCelda>;
      readonly seleccion: SeleccionReporte;
    };

const TH = CLASE_TABLA_TH;
const TH_R = CLASE_TABLA_TH_R;
const TH_FIJA = CLASE_TABLA_PRIMERA_CELDA;
const TD = CLASE_TABLA_TD;
const TD_R = CLASE_TABLA_TD_R;
const TD_FIJA = CLASE_TABLA_PRIMERA_CELDA_CUERPO;
const BOTON =
  "inline-flex items-center rounded-md border border-line px-3 py-1.5 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-40";

/** Render the shared panel chrome: title, summary strip, table (children), pagination + export. */
function Marco({
  titulo,
  resumen,
  pagina,
  seleccion,
  children,
}: {
  readonly titulo: string;
  readonly resumen: React.ReactNode;
  readonly pagina: Pagina<unknown>;
  readonly seleccion: SeleccionReporte;
  readonly children: React.ReactNode;
}) {
  const haySiguiente = pagina.page < pagina.totalPages;
  const hayAnterior = pagina.page > 1;
  return (
    <section aria-label={titulo} className={CLASE_PANEL_RESULTADO}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-ink">{titulo}</h2>
          <div className="text-sm text-ink-muted">{resumen}</div>
        </div>
        <Link href={construirHrefExportar(seleccion)} className={BOTON}>
          Exportar CSV
        </Link>
      </div>

      {pagina.filas.length === 0 ? (
        <p className="text-sm text-ink-muted">
          Sin resultados para el filtro seleccionado.
        </p>
      ) : (
        <div className={CLASE_TABLA_CONTENEDOR}>
          <table className={CLASE_TABLA}>{children}</table>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
        {hayAnterior && (
          <Link
            href={construirHref(seleccion, { page: pagina.page - 1 })}
            className={BOTON}
          >
            Anterior
          </Link>
        )}
        {haySiguiente && (
          <Link
            href={construirHref(seleccion, { page: pagina.page + 1 })}
            className={BOTON}
          >
            Siguiente
          </Link>
        )}
        <span className="flex flex-wrap items-center gap-x-3 text-ink-muted">
          <span className="tabular-nums">
            Página {formatearEntero(pagina.page)} de {formatearEntero(Math.max(1, pagina.totalPages))}
          </span>
          <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
            {formatearEntero(pagina.total)} resultados
          </span>
        </span>
      </div>
    </section>
  );
}

export function PanelOperativo(props: PanelOperativoProps) {
  const { seleccion } = props;

  if (props.reporte === "ventas") {
    const { pagina } = props;
    const totalNeto = pagina.resumen.totalNeto ?? "0.00";
    const ops = pagina.resumen.totalOperaciones ?? "0";
    return (
      <Marco
        titulo="Ventas por período"
        resumen={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            <span className="tabular-nums">Total neto {formatearMonto(totalNeto)}</span>
            <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
              {formatearEntero(Number(ops))} operaciones confirmadas
            </span>
          </span>
        }
        pagina={pagina}
        seleccion={seleccion}
      >
        <thead className={CLASE_TABLA_CABECERA}>
          <tr>
            <th className={TH}>Fecha (SD)</th>
            <th className={TH_R}>Ventas</th>
            <th className={TH_R}>Monto</th>
          </tr>
        </thead>
        <tbody>
          {pagina.filas.map((f) => (
            <tr key={f.fechaSD} className={CLASE_TABLA_TR}>
              <td className={TD}>{f.fechaSD}</td>
              <td className={TD_R}>{formatearEntero(f.operaciones)}</td>
              <td className={TD_R}>{formatearMonto(f.neto)}</td>
            </tr>
          ))}
        </tbody>
      </Marco>
    );
  }

  if (props.reporte === "productos") {
    const { pagina } = props;
    return (
      <Marco
        titulo="Productos más / menos vendidos"
        resumen={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            <span className="tabular-nums">
              Total {formatearCantidad(pagina.resumen.totalUnidades ?? "0.000")} unidades
            </span>
            <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
              {formatearMonto(pagina.resumen.totalMonto ?? "0.00")}
            </span>
          </span>
        }
        pagina={pagina}
        seleccion={seleccion}
      >
        <thead className={CLASE_TABLA_CABECERA}>
          <tr>
            <th className={TH}>Producto</th>
            <th className={TH_R}>Unidades</th>
            <th className={TH_R}>Monto</th>
          </tr>
        </thead>
        <tbody>
          {pagina.filas.map((f) => (
            <tr key={f.productoId} className={CLASE_TABLA_TR}>
              <td className={TD}>{f.nombre}</td>
              <td className={TD_R}>{formatearCantidad(f.unidades)}</td>
              <td className={TD_R}>{formatearMonto(f.monto)}</td>
            </tr>
          ))}
        </tbody>
      </Marco>
    );
  }

  if (props.reporte === "inventario") {
    const { pagina } = props;
    return (
      <Marco
        titulo="Inventario valorizado por sucursal"
        resumen={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            <span className="tabular-nums">
              Valor {formatearMonto(pagina.resumen.valor ?? "0.00")}
            </span>
            <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
              {formatearCantidad(pagina.resumen.unidades ?? "0.000")} unidades
            </span>
            <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
              {pagina.resumen.bajoStock ?? "0"} bajo stock
            </span>
            <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
              {pagina.resumen.agotados ?? "0"} agotados
            </span>
          </span>
        }
        pagina={pagina}
        seleccion={seleccion}
      >
        <thead className={CLASE_TABLA_CABECERA}>
          <tr>
            {/* The branch is the row identity, so it stays pinned (T2 step B). */}
            <th className={`${TH} ${TH_FIJA}`}>Sucursal</th>
            <th className={TH}>Producto</th>
            <th className={TH_R}>Cantidad</th>
            <th className={TH_R}>Costo prom.</th>
            <th className={TH_R}>Valor</th>
            <th className={TH_R}>Estado</th>
          </tr>
        </thead>
        <tbody>
          {pagina.filas.map((f) => (
            <tr key={f.inventarioId} className={CLASE_TABLA_TR}>
              <td className={`${TD} ${TD_FIJA}`}>{f.sucursalNombre}</td>
              <td className={TD}>{f.productoNombre}</td>
              <td className={TD_R}>{formatearCantidad(f.cantidad)}</td>
              <td className={TD_R}>{formatearMonto(f.costoPromedio)}</td>
              <td className={TD_R}>{formatearMonto(f.valor)}</td>
              <td className={TD_R}>{f.estadoStock}</td>
            </tr>
          ))}
        </tbody>
      </Marco>
    );
  }

  // facturas — estado × tipoNcf grid with derived payment state.
  const { pagina } = props;
  return (
    <Marco
      titulo="Estado de facturas"
      resumen={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          <span className="tabular-nums">{pagina.resumen.totalFacturas ?? "0"} facturas</span>
          <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
            {formatearMonto(pagina.resumen.totalMonto ?? "0.00")}
          </span>
          <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
            Pendientes {pagina.resumen.pendientes ?? "0"}
          </span>
          <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
            Parciales {pagina.resumen.parciales ?? "0"}
          </span>
          <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
            Pagadas {pagina.resumen.pagadas ?? "0"}
          </span>
        </span>
      }
      pagina={pagina}
      seleccion={seleccion}
    >
      <thead className={CLASE_TABLA_CABECERA}>
        <tr>
          <th className={TH}>Estado</th>
          <th className={TH}>Tipo NCF</th>
          <th className={TH_R}>Facturas</th>
          <th className={TH_R}>Monto</th>
          <th className={TH_R}>Pend.</th>
          <th className={TH_R}>Parc.</th>
          <th className={TH_R}>Pag.</th>
        </tr>
      </thead>
      <tbody>
        {pagina.filas.map((c) => (
          <tr
            key={`${c.estado}:${c.tipoNcf}`}
            className={CLASE_TABLA_TR}
          >
            <td className={TD}>{c.estado}</td>
            <td className={TD}>{c.tipoNcf}</td>
            <td className={TD_R}>{formatearEntero(c.facturas)}</td>
            <td className={TD_R}>{formatearMonto(c.monto)}</td>
            <td className={TD_R}>{formatearEntero(c.pendientes)}</td>
            <td className={TD_R}>{formatearEntero(c.parciales)}</td>
            <td className={TD_R}>{formatearEntero(c.pagadas)}</td>
          </tr>
        ))}
      </tbody>
    </Marco>
  );
}
