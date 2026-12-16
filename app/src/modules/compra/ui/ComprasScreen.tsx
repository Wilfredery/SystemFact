"use client";

/**
 * Compras screen (screens plan Step 6, `odd/tasks/compras.md` S4/S6).
 *
 * Client island for the interactivity only: the server page hands over the first
 * load (already read through `listarComprasAction`), and every filter or page
 * change re-queries that same action. Pagination is 25 rows per page.
 *
 * Role gate (S3/S4/S27): the page derives `puedeGestionar` from the named role
 * groups behind `obtenerPermisosCompraAction`. Operador and Despachador get a
 * view-only list — the Acciones column keeps only "Ver detalle" (a read the
 * server grants ROLES_VER_COMPRAS); every write action re-checks the role on
 * the server regardless.
 *
 * S6: money and quantities arrive as fixed-point STRINGS and are only formatted
 * for display (`formatearMonto`) — no float arithmetic on the client.
 *
 * T3 (S1/S2/S5): the manage controls live here and in the two dialogs. The
 * create/edit dialog mirrors the state rules exactly — Editar and Confirmar only
 * for BORRADOR, Recibir only for PENDIENTE, Cancelar for BORRADOR|PENDIENTE, and
 * RECIBIDA offers NO cancel action because the domain has no path back from it.
 */

import { buttonVariants } from "@/components/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelarCompraAction,
  confirmarCompraAction,
  listarComprasAction,
  obtenerCompraAction,
  recibirCompraAction,
} from "@/modules/compra/http/actions";
import { formatearMonto } from "@/shared/ui/format/money";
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
import { ChipEstadoCompra } from "./ChipEstadoCompra";
import { CompraFormulario } from "./CompraFormulario";
import { CLASE_ALERTA_COMPRA, formatearFechaCompra } from "./compra-form-utils";
import { ConfirmarCancelacionCompra } from "./ConfirmarCancelacionCompra";
import { CLASE_PANEL_DETALLE, CLASE_SEPARADOR_PUNTEADO } from "./estilos-compra";
import {
  DEBOUNCE_BUSQUEDA_MS,
  ESTADOS_COMPRA_FILTRO,
  TAMANO_PAGINA,
  TIPOS_COMPRA_FILTRO,
  construirQueryCompras,
  etiquetaEstadoCompra,
  etiquetaTipoCompra,
  type CompraFila,
  type FiltrosCompras,
  type ListadoCompras,
} from "./compras-filtros";

export type { CompraFila, FiltrosCompras } from "./compras-filtros";

const MENSAJE_FALLO_CARGA = "No se pudo cargar las compras. Intente de nuevo.";
const MENSAJE_FALLO_DETALLE = "No se pudo abrir la compra. Intente de nuevo.";
const MENSAJE_FALLO_ACCION = "No se pudo completar la acción. Intente de nuevo.";

const CLASE_CONTROL =
  "min-h-11 rounded-md border border-line bg-surface px-3 text-sm text-ink";
const CLASE_BOTON = buttonVariants({ variant: "outline" });
// Semantic action colors (odd/tasks/button-color-semantics.md S6): the primary
// advance of the row and its destructive counterpart are identifiable at a glance.
// Informational, non-mutating navigation (button-color-semantics.md S7, step 2).
const CLASE_BOTON_INFO = buttonVariants({ variant: "info-outline" });
const CLASE_BOTON_PRIMARIO = buttonVariants({ variant: "default" });
const CLASE_BOTON_PELIGROSO = buttonVariants({ variant: "destructive-outline" });

export type ComprasInicial =
  | { readonly ok: true; readonly data: ListadoCompras }
  | { readonly ok: false; readonly message: string };

type RespuestaDetalle = Awaited<ReturnType<typeof obtenerCompraAction>>;
type CompraDetalle = Extract<RespuestaDetalle, { ok: true }>["data"];

type DetalleAbierto =
  | { readonly correlativo: string; readonly estado: "cargando" }
  | { readonly correlativo: string; readonly estado: "listo"; readonly data: CompraDetalle }
  | { readonly correlativo: string; readonly estado: "error"; readonly mensaje: string };

type FormularioAbierto =
  | { readonly modo: "crear" }
  | { readonly modo: "editar"; readonly compra: CompraDetalle }
  | null;

/** Status banner: optional retention figures render as structural siblings. */
type AvisoCompra = {
  readonly texto: string;
  readonly retenciones?: { readonly isr: string; readonly itbis: string };
};

export function ComprasScreen({
  inicial,
  filtrosIniciales,
  puedeGestionar,
  sucursalNombre,
}: {
  readonly inicial: ComprasInicial;
  readonly filtrosIniciales: FiltrosCompras;
  readonly puedeGestionar: boolean;
  /** Read-only branch of the session, shown in the purchase dialog (S1). */
  readonly sucursalNombre: string;
}) {
  const [data, setData] = useState<ListadoCompras | null>(
    inicial.ok ? inicial.data : null,
  );
  const [error, setError] = useState<string | null>(inicial.ok ? null : inicial.message);
  const [cargando, setCargando] = useState(false);
  const [filtros, setFiltros] = useState<FiltrosCompras>(filtrosIniciales);
  const [texto, setTexto] = useState(filtrosIniciales.proveedorBusqueda);
  const [detalle, setDetalle] = useState<DetalleAbierto | null>(null);
  const [mensaje, setMensaje] = useState<AvisoCompra | null>(null);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const [procesando, setProcesando] = useState<number | null>(null);
  const [formulario, setFormulario] = useState<FormularioAbierto>(null);
  const [porCancelar, setPorCancelar] = useState<CompraFila | null>(null);
  const [motivo, setMotivo] = useState("");
  const [cancelando, setCancelando] = useState(false);
  const [errorCancelar, setErrorCancelar] = useState<string | null>(null);
  const ultimaSolicitud = useRef(0);

  // Only the latest request may settle state: a slow earlier answer must not
  // overwrite a newer filter's rows.
  const consultar = useCallback(async (next: FiltrosCompras, page: number) => {
    const solicitud = ++ultimaSolicitud.current;
    setFiltros(next);
    setCargando(true);
    try {
      const r = await listarComprasAction(construirQueryCompras(next, page));
      if (solicitud !== ultimaSolicitud.current) return;
      if (r.ok) {
        setData(r.data);
        setError(null);
      } else {
        setError(r.error.message);
      }
    } catch {
      if (solicitud !== ultimaSolicitud.current) return;
      setError(MENSAJE_FALLO_CARGA);
    }
    setCargando(false);
  }, []);

  // Search is debounced; the estado/tipo selects apply immediately (below).
  useEffect(() => {
    if (texto === filtros.proveedorBusqueda) return;
    const timer = setTimeout(() => {
      void consultar({ ...filtros, proveedorBusqueda: texto }, 1);
    }, DEBOUNCE_BUSQUEDA_MS);
    return () => clearTimeout(timer);
  }, [texto, filtros, consultar]);

  /** Re-reads the page/filter the user is on after a write. */
  async function refrescar() {
    await consultar({ ...filtros, proveedorBusqueda: texto }, data?.page ?? 1);
  }

  /** Opens the edit dialog from a fresh draft read (S5). */
  async function abrirEdicion(fila: CompraFila) {
    setErrorAccion(null);
    setMensaje(null);
    try {
      const r = await obtenerCompraAction({ id: fila.id });
      if (!r.ok) {
        setErrorAccion(r.error.message);
        return;
      }
      setFormulario({ modo: "editar", compra: r.data });
    } catch {
      setErrorAccion(MENSAJE_FALLO_DETALLE);
    }
  }

  /** S5: confirms a draft and shows the retentions the server returned. */
  async function confirmarFila(fila: CompraFila) {
    setErrorAccion(null);
    setMensaje(null);
    setProcesando(fila.id);
    try {
      const r = await confirmarCompraAction({ id: fila.id });
      if (!r.ok) {
        setErrorAccion(r.error.message);
        return;
      }
      setMensaje({
        texto: `Compra ${r.data.correlativoInterno} confirmada.`,
        retenciones: {
          isr: r.data.retencionIsr,
          itbis: r.data.retencionItbis,
        },
      });
      await refrescar();
    } catch {
      setErrorAccion(MENSAJE_FALLO_ACCION);
    } finally {
      setProcesando(null);
    }
  }

  /** S5/S2: receives a PENDIENTE purchase; a typed refusal is shown, not hidden. */
  async function recibirFila(fila: CompraFila) {
    setErrorAccion(null);
    setMensaje(null);
    setProcesando(fila.id);
    try {
      const r = await recibirCompraAction({ id: fila.id });
      if (!r.ok) {
        setErrorAccion(r.error.message);
        return;
      }
      setMensaje({ texto: `Compra ${fila.correlativoInterno} recibida.` });
      await refrescar();
    } catch {
      setErrorAccion(MENSAJE_FALLO_ACCION);
    } finally {
      setProcesando(null);
    }
  }

  function abrirCancelacion(fila: CompraFila) {
    setErrorAccion(null);
    setMensaje(null);
    setErrorCancelar(null);
    setMotivo("");
    setPorCancelar(fila);
  }

  /** S5: the motivo is mandatory; the server double-checks it. */
  async function confirmarCancelacion() {
    if (porCancelar === null) return;
    setCancelando(true);
    setErrorCancelar(null);
    try {
      const r = await cancelarCompraAction({
        id: porCancelar.id,
        motivo: motivo.trim(),
      });
      if (!r.ok) {
        setErrorCancelar(r.error.message);
        return;
      }
      setMensaje({ texto: `Compra ${porCancelar.correlativoInterno} cancelada.` });
      setPorCancelar(null);
      await refrescar();
    } catch {
      setErrorCancelar(MENSAJE_FALLO_ACCION);
    } finally {
      setCancelando(false);
    }
  }

  /** Read-only detail from the canonical single-purchase read (S7 reuse). */
  async function abrirDetalle(fila: CompraFila) {
    setDetalle({ correlativo: fila.correlativoInterno, estado: "cargando" });
    try {
      const r = await obtenerCompraAction({ id: fila.id });
      if (!r.ok) {
        setDetalle({
          correlativo: fila.correlativoInterno,
          estado: "error",
          mensaje: r.error.message,
        });
        return;
      }
      setDetalle({
        correlativo: fila.correlativoInterno,
        estado: "listo",
        data: r.data,
      });
    } catch {
      setDetalle({
        correlativo: fila.correlativoInterno,
        estado: "error",
        mensaje: MENSAJE_FALLO_DETALLE,
      });
    }
  }

  if (data === null) {
    return (
      <p role="alert" className={CLASE_ALERTA_COMPRA}>
        {error ?? "No hay datos de compras."}
      </p>
    );
  }

  // Every query this island sends uses the screen's page size.
  const totalPaginas = Math.max(1, Math.ceil(data.total / TAMANO_PAGINA));
  const busquedaPendiente = texto !== filtros.proveedorBusqueda;

  return (
    <div className="flex flex-col gap-4">
      {error !== null && (
        <p role="alert" className={CLASE_ALERTA_COMPRA}>
          {error}
        </p>
      )}
      {errorAccion !== null && (
        <p role="alert" className={CLASE_ALERTA_COMPRA}>
          {errorAccion}
        </p>
      )}
      {mensaje !== null && (
        <p
          role="status"
          className="flex flex-wrap items-center gap-x-3 rounded-md bg-success-bg px-4 py-2 text-sm text-success-fg"
        >
          <span>{mensaje.texto}</span>
          {mensaje.retenciones !== undefined && (
            <>
              <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
                Retención ISR {formatearMonto(mensaje.retenciones.isr)}
              </span>
              <span className={`tabular-nums ${CLASE_SEPARADOR_PUNTEADO}`}>
                Retención ITBIS {formatearMonto(mensaje.retenciones.itbis)}.
              </span>
            </>
          )}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="search"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Buscar por proveedor..."
          aria-label="Buscar proveedor"
          className={`${CLASE_CONTROL} sm:flex-1`}
        />
        <select
          value={filtros.estado}
          onChange={(e) =>
            void consultar({ ...filtros, proveedorBusqueda: texto, estado: e.target.value }, 1)
          }
          aria-label="Filtrar por estado"
          className={CLASE_CONTROL}
        >
          {ESTADOS_COMPRA_FILTRO.map((e) => (
            <option key={e.valor} value={e.valor}>
              {e.etiqueta}
            </option>
          ))}
        </select>
        <select
          value={filtros.tipoCompra}
          onChange={(e) =>
            void consultar(
              { ...filtros, proveedorBusqueda: texto, tipoCompra: e.target.value },
              1,
            )
          }
          aria-label="Filtrar por tipo de compra"
          className={CLASE_CONTROL}
        >
          {TIPOS_COMPRA_FILTRO.map((t) => (
            <option key={t.valor} value={t.valor}>
              {t.etiqueta}
            </option>
          ))}
        </select>
        {puedeGestionar && (
          <button
            type="button"
            onClick={() => {
              setErrorAccion(null);
              setMensaje(null);
              setFormulario({ modo: "crear" });
            }}
            className={buttonVariants({ variant: "default" })}
          >
            + Nueva compra
          </button>
        )}
      </div>

      {data.items.length === 0 ? (
        <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
          No hay compras que coincidan con los filtros.
        </p>
      ) : (
        <div className={CLASE_TABLA_CONTENEDOR} aria-busy={cargando}>
          <table className={CLASE_TABLA}>
            <thead className={CLASE_TABLA_CABECERA}>
              <tr>
                {/* The correlativo is the row identity, so it stays pinned (T2 step B). */}
                <th scope="col" className={`${CLASE_TABLA_TH} ${CLASE_TABLA_PRIMERA_CELDA}`}>Correlativo</th>
                <th scope="col" className={CLASE_TABLA_TH}>Proveedor</th>
                <th scope="col" className={CLASE_TABLA_TH}>Tipo</th>
                <th scope="col" className={CLASE_TABLA_TH}>NCF</th>
                <th scope="col" className={CLASE_TABLA_TH}>Estado</th>
                <th scope="col" className={CLASE_TABLA_TH}>Fecha</th>
                <th scope="col" className={CLASE_TABLA_TH_R}>Total</th>
                <th scope="col" className={`${CLASE_TABLA_TH} text-right`}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((c) => (
                <tr
                  key={c.id}
                  data-testid={`compra-fila-${c.id}`}
                  className={CLASE_TABLA_TR}
                >
                  <td className={`${CLASE_TABLA_TD} ${CLASE_TABLA_PRIMERA_CELDA_CUERPO} font-mono text-xs`}>
                    {c.correlativoInterno}
                  </td>
                  <td className={`${CLASE_TABLA_TD} font-medium text-ink`}>
                    {c.proveedorNombre}
                  </td>
                  <td className={CLASE_TABLA_TD}>{etiquetaTipoCompra(c.tipoCompra)}</td>
                  <td className={`${CLASE_TABLA_TD} font-mono text-xs`}>{c.ncf ?? "—"}</td>
                  <td className={CLASE_TABLA_TD}>
                    <ChipEstadoCompra estado={c.estado} />
                  </td>
                  <td className={CLASE_TABLA_TD}>{formatearFechaCompra(c.fecha)}</td>
                  <td className={CLASE_TABLA_TD_R}>{formatearMonto(c.total)}</td>
                  <td className={`${CLASE_TABLA_TD} text-right`}>
                    <div className="flex flex-wrap justify-end gap-1">
                      {/* Ver detalle is available to every read role (JD-A-002:
                          ROLES_VER_COMPRAS covers Operador/Despachador); only
                          the write actions stay management-gated. */}
                      <button
                        type="button"
                        aria-label={`Ver detalle ${c.correlativoInterno}`}
                        onClick={() => void abrirDetalle(c)}
                        className={CLASE_BOTON_INFO}
                      >
                        Ver detalle
                      </button>
                      {puedeGestionar && c.estado === "BORRADOR" && (
                          <>
                            <button
                              type="button"
                              aria-label={`Editar ${c.correlativoInterno}`}
                              onClick={() => void abrirEdicion(c)}
                              className={CLASE_BOTON}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              aria-label={`Confirmar ${c.correlativoInterno}`}
                              onClick={() => void confirmarFila(c)}
                              disabled={procesando !== null}
                              className={CLASE_BOTON_PRIMARIO}
                            >
                              Confirmar
                            </button>
                          </>
                        )}
                      {puedeGestionar && c.estado === "PENDIENTE" && (
                        <button
                          type="button"
                          aria-label={`Recibir ${c.correlativoInterno}`}
                          onClick={() => void recibirFila(c)}
                          disabled={procesando !== null}
                          className={CLASE_BOTON_PRIMARIO}
                        >
                          Recibir
                        </button>
                      )}
                      {puedeGestionar &&
                        (c.estado === "BORRADOR" || c.estado === "PENDIENTE") && (
                          <button
                            type="button"
                            aria-label={`Cancelar ${c.correlativoInterno}`}
                            onClick={() => abrirCancelacion(c)}
                            className={CLASE_BOTON_PELIGROSO}
                          >
                            Cancelar
                          </button>
                        )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label="Paginación compras" className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => void consultar(filtros, data.page - 1)}
          disabled={cargando || busquedaPendiente || data.page <= 1}
          aria-label="Anterior"
          className={CLASE_BOTON}
        >
          Anterior
        </button>
        <span className="text-sm text-ink-muted">
          Página {data.page} de {totalPaginas}
        </span>
        <button
          type="button"
          onClick={() => void consultar(filtros, data.page + 1)}
          disabled={cargando || busquedaPendiente || data.page >= totalPaginas}
          aria-label="Siguiente"
          className={CLASE_BOTON}
        >
          Siguiente
        </button>
      </nav>

      {detalle !== null && (
        <DetalleCompra detalle={detalle} onCerrar={() => setDetalle(null)} />
      )}

      {formulario !== null && (
        <CompraFormulario
          compra={formulario.modo === "editar" ? formulario.compra : null}
          sucursalNombre={sucursalNombre}
          onGuardado={() => {
            setFormulario(null);
            void refrescar();
          }}
          onActualizado={() => void refrescar()}
          onCancelar={() => setFormulario(null)}
        />
      )}

      {porCancelar !== null && (
        <ConfirmarCancelacionCompra
          correlativoInterno={porCancelar.correlativoInterno}
          motivo={motivo}
          onMotivo={setMotivo}
          enviando={cancelando}
          error={errorCancelar}
          onConfirmar={() => void confirmarCancelacion()}
          onCerrar={() => setPorCancelar(null)}
        />
      )}
    </div>
  );
}

/** Read-only purchase detail (header figures, all as display strings). */
function DetalleCompra({
  detalle,
  onCerrar,
}: {
  readonly detalle: DetalleAbierto;
  readonly onCerrar: () => void;
}) {
  return (
    <section
      aria-label={`Detalle de compra ${detalle.correlativo}`}
      className={CLASE_PANEL_DETALLE}
    >
      <div className="mb-3 flex items-center justify-between gap-4">
        <h2 className="text-lg font-semibold text-ink">
          {detalle.correlativo}
        </h2>
        <button type="button" onClick={onCerrar} aria-label="Cerrar detalle" className={CLASE_BOTON}>
          Cerrar
        </button>
      </div>

      {detalle.estado === "cargando" && <p className="text-sm text-ink-muted">Cargando…</p>}

      {detalle.estado === "error" && (
        <p role="alert" className={CLASE_ALERTA_COMPRA}>
          {detalle.mensaje}
        </p>
      )}

      {detalle.estado === "listo" && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-ink-muted">Proveedor</dt>
          <dd className="text-ink">{detalle.data.proveedor.nombre}</dd>
          <dt className="text-ink-muted">Estado</dt>
          <dd>{etiquetaEstadoCompra(detalle.data.estado)}</dd>
          <dt className="text-ink-muted">Tipo</dt>
          <dd>{etiquetaTipoCompra(detalle.data.tipoCompra)}</dd>
          <dt className="text-ink-muted">NCF</dt>
          <dd className="font-mono text-xs">{detalle.data.ncf ?? "—"}</dd>
          <dt className="text-ink-muted">Fecha</dt>
          <dd>{formatearFechaCompra(detalle.data.fecha)}</dd>
          <dt className="text-ink-muted">Subtotal</dt>
          <dd className="tabular-nums">{formatearMonto(detalle.data.subtotal)}</dd>
          <dt className="text-ink-muted">ITBIS</dt>
          <dd className="tabular-nums">{formatearMonto(detalle.data.itbis)}</dd>
          <dt className="text-ink-muted">Retención ISR</dt>
          <dd className="tabular-nums">{formatearMonto(detalle.data.retencionIsr)}</dd>
          <dt className="text-ink-muted">Retención ITBIS</dt>
          <dd className="tabular-nums">{formatearMonto(detalle.data.retencionItbis)}</dd>
          <dt className="text-ink-muted">Total</dt>
          <dd className="tabular-nums font-medium">{formatearMonto(detalle.data.total)}</dd>
          <dt className="text-ink-muted">Líneas</dt>
          <dd className="tabular-nums">{detalle.data.lineas.length}</dd>
        </dl>
      )}
    </section>
  );
}
