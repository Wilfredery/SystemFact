"use client";

/**
 * Proveedores screen (screens plan Step 4, S1-S4; tracker odd/tasks/proveedores.md).
 *
 * Client island for the interactivity only: the server page hands over the first
 * load (already read through `listarProveedoresAction`), and every filter or
 * page change re-queries that same action. Pagination is 25 rows per page and
 * the list is active-only unless the caller asks for all states (AGENTS.md).
 *
 * Role gate (S3, owner L9): the page decides whether this island renders the
 * manage controls at all, from the named role groups behind
 * `obtenerPermisosProveedorAction`. Operador and Despachador (who receive
 * purchases) get a read-only list; the write actions re-check the role on the
 * server regardless.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  desactivarProveedorAction,
  listarProveedoresAction,
  obtenerProveedorAction,
} from "@/modules/proveedor/http/actions";
import type { ProveedorDetalleDto, ProveedorDto } from "@/modules/proveedor/http/shared";
import {
  CLASE_TABLA,
  CLASE_TABLA_CABECERA,
  CLASE_TABLA_CONTENEDOR,
  CLASE_TABLA_PRIMERA_CELDA,
  CLASE_TABLA_PRIMERA_CELDA_CUERPO,
  CLASE_TABLA_TD,
  CLASE_TABLA_TH,
  CLASE_TABLA_TR,
} from "@/components/ui/table-classes";
import {
  DEBOUNCE_BUSQUEDA_MS,
  ESTADOS_PROVEEDOR,
  TAMANO_PAGINA,
  construirQueryProveedores,
  etiquetaTipoPersona,
  etiquetaTipoProveedor,
  type EstadoProveedor,
  type FiltrosProveedores,
} from "./proveedores-filtros";
import { ProveedorFormulario } from "./ProveedorFormulario";
import { ConfirmarDesactivacionProveedor } from "./ConfirmarDesactivacionProveedor";

export type { EstadoProveedor, FiltrosProveedores } from "./proveedores-filtros";

const MENSAJE_FALLO_CARGA = "No se pudo cargar los proveedores. Intente de nuevo.";
const MENSAJE_FALLO_LECTURA = "No se pudo abrir el proveedor. Intente de nuevo.";
const MENSAJE_FALLO_ACCION = "No se pudo completar la acción. Intente de nuevo.";

const CLASE_CONTROL =
  "min-h-11 rounded-md border border-line bg-surface px-3 text-sm text-ink";
// Semantic action colors (odd/tasks/button-color-semantics.md S6).
const CLASE_BOTON_PELIGROSO =
  "min-h-11 rounded-md border border-danger/40 px-4 text-sm font-medium text-danger hover:bg-danger/10 disabled:opacity-40";
const CLASE_BOTON =
  "min-h-11 rounded-md border border-line px-4 text-sm font-medium text-ink disabled:opacity-40";
const CLASE_ALERTA =
  "rounded-md bg-danger/10 px-4 py-2 text-sm text-danger";

export type ProveedoresInicial =
  | {
      readonly ok: true;
      readonly data: ListadoProveedores;
    }
  | { readonly ok: false; readonly message: string };

type ListadoProveedores = {
  readonly items: ProveedorDto[];
  readonly total: number;
  readonly page: number;
};

type FormularioAbierto =
  | { readonly modo: "crear" }
  | { readonly modo: "editar"; readonly proveedor: ProveedorDetalleDto }
  | null;

export function ProveedoresScreen({
  inicial,
  filtrosIniciales,
  puedeGestionar,
}: {
  readonly inicial: ProveedoresInicial;
  readonly filtrosIniciales: FiltrosProveedores;
  readonly puedeGestionar: boolean;
}) {
  const [data, setData] = useState<ListadoProveedores | null>(
    inicial.ok ? inicial.data : null,
  );
  const [error, setError] = useState<string | null>(inicial.ok ? null : inicial.message);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [filtros, setFiltros] = useState<FiltrosProveedores>(filtrosIniciales);
  const [texto, setTexto] = useState(filtrosIniciales.busqueda);
  const [formulario, setFormulario] = useState<FormularioAbierto>(null);
  const [porDesactivar, setPorDesactivar] = useState<ProveedorDto | null>(null);
  const [desactivando, setDesactivando] = useState(false);
  const [errorDesactivar, setErrorDesactivar] = useState<string | null>(null);
  const ultimaSolicitud = useRef(0);

  // Only the latest request may settle state: a slow earlier answer must not
  // overwrite a newer filter's rows.
  const consultar = useCallback(async (next: FiltrosProveedores, page: number) => {
    const solicitud = ++ultimaSolicitud.current;
    setFiltros(next);
    setCargando(true);
    try {
      const r = await listarProveedoresAction(construirQueryProveedores(next, page));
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

  const refrescar = useCallback(
    async () => consultar({ ...filtros, busqueda: texto }, 1),
    [consultar, filtros, texto],
  );

  // Search is debounced; the estado select applies immediately (handler below).
  useEffect(() => {
    if (texto === filtros.busqueda) return;
    const timer = setTimeout(() => {
      void consultar({ ...filtros, busqueda: texto }, 1);
    }, DEBOUNCE_BUSQUEDA_MS);
    return () => clearTimeout(timer);
  }, [texto, filtros, consultar]);

  /** Opens the edit dialog from a fresh single-supplier read (version included). */
  async function abrirEdicion(id: number) {
    setMensaje(null);
    setError(null);
    try {
      const r = await obtenerProveedorAction({ id });
      if (!r.ok) {
        setError(r.error.message);
        return;
      }
      setFormulario({ modo: "editar", proveedor: r.data });
    } catch {
      setError(MENSAJE_FALLO_LECTURA);
    }
  }

  function abrirCreacion() {
    setMensaje(null);
    setError(null);
    setFormulario({ modo: "crear" });
  }

  function abrirDesactivacion(proveedor: ProveedorDto) {
    setMensaje(null);
    setErrorDesactivar(null);
    setPorDesactivar(proveedor);
  }

  async function confirmarDesactivacion() {
    if (porDesactivar === null) return;
    setDesactivando(true);
    setErrorDesactivar(null);
    try {
      const r = await desactivarProveedorAction({ id: porDesactivar.id });
      if (!r.ok) {
        setErrorDesactivar(r.error.message);
        return;
      }
      setPorDesactivar(null);
      setMensaje("Proveedor desactivado.");
      await refrescar();
    } catch {
      setErrorDesactivar(MENSAJE_FALLO_ACCION);
    } finally {
      setDesactivando(false);
    }
  }

  if (data === null) {
    return (
      <p role="alert" className={CLASE_ALERTA}>
        {error ?? "No hay datos de proveedores."}
      </p>
    );
  }

  // Every query this island sends uses the screen's page size.
  const totalPaginas = Math.max(1, Math.ceil(data.total / TAMANO_PAGINA));
  const busquedaPendiente = texto !== filtros.busqueda;

  return (
    <div className="flex flex-col gap-4">
      {error !== null && (
        <p role="alert" className={CLASE_ALERTA}>
          {error}
        </p>
      )}
      {mensaje !== null && (
        <p
          role="status"
          className="rounded-md bg-success-bg px-4 py-2 text-sm text-success-fg"
        >
          {mensaje}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="search"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Buscar por nombre o RNC..."
          aria-label="Buscar proveedor"
          className={`${CLASE_CONTROL} sm:flex-1`}
        />
        <select
          value={filtros.estado}
          onChange={(e) =>
            void consultar(
              { ...filtros, busqueda: texto, estado: e.target.value as EstadoProveedor },
              1,
            )
          }
          aria-label="Filtrar por estado"
          className={CLASE_CONTROL}
        >
          {ESTADOS_PROVEEDOR.map((e) => (
            <option key={e.valor} value={e.valor}>
              {e.etiqueta}
            </option>
          ))}
        </select>
        {puedeGestionar && (
          <button
            type="button"
            onClick={abrirCreacion}
            className="min-h-11 rounded-md bg-accent px-5 text-sm font-medium text-accent-fg"
          >
            + Nuevo proveedor
          </button>
        )}
      </div>

      {data.items.length === 0 ? (
        <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
          No hay proveedores que coincidan con los filtros.
        </p>
      ) : (
        <div className={CLASE_TABLA_CONTENEDOR} aria-busy={cargando}>
          <table className={CLASE_TABLA}>
            <thead className={CLASE_TABLA_CABECERA}>
              <tr>
                {/* The supplier name is the row identity, so it stays pinned (T2 step B). */}
                <th scope="col" className={`${CLASE_TABLA_TH} ${CLASE_TABLA_PRIMERA_CELDA}`}>Nombre</th>
                <th scope="col" className={CLASE_TABLA_TH}>RNC</th>
                <th scope="col" className={CLASE_TABLA_TH}>Contacto</th>
                <th scope="col" className={CLASE_TABLA_TH}>Teléfono</th>
                <th scope="col" className={CLASE_TABLA_TH}>Tipo</th>
                <th scope="col" className={CLASE_TABLA_TH}>Persona</th>
                <th scope="col" className={CLASE_TABLA_TH}>Estado</th>
                {puedeGestionar && <th scope="col" className={CLASE_TABLA_TH}>Acciones</th>}
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr
                  key={p.id}
                  data-testid={`proveedor-fila-${p.id}`}
                  className={CLASE_TABLA_TR}
                >
                  <td className={`${CLASE_TABLA_TD} ${CLASE_TABLA_PRIMERA_CELDA_CUERPO} font-medium text-ink`}>
                    {p.nombre}
                  </td>
                  <td className={`${CLASE_TABLA_TD} font-mono text-xs`}>{p.rnc ?? "—"}</td>
                  <td className={CLASE_TABLA_TD}>{p.contacto}</td>
                  <td className={CLASE_TABLA_TD}>{p.telefono}</td>
                  <td className={CLASE_TABLA_TD}>{etiquetaTipoProveedor(p.tipoProveedor)}</td>
                  <td className={CLASE_TABLA_TD}>{etiquetaTipoPersona(p.tipoPersona)}</td>
                  <td className={CLASE_TABLA_TD}>
                    <span
                      className={`rounded px-2 py-1 text-xs font-medium ${
                        p.activo
                          ? "bg-success-bg text-success-fg"
                          : "bg-surface-muted text-ink-muted"
                      }`}
                    >
                      {p.activo ? "Activo" : "Inactivo"}
                    </span>
                  </td>
                  {puedeGestionar && (
                    <td className={`${CLASE_TABLA_TD} text-right`}>
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          aria-label={`Editar ${p.nombre}`}
                          onClick={() => void abrirEdicion(p.id)}
                          className={CLASE_BOTON}
                        >
                          Editar
                        </button>
                        {p.activo && (
                          <button
                            type="button"
                            aria-label={`Desactivar ${p.nombre}`}
                            onClick={() => abrirDesactivacion(p)}
                            className={CLASE_BOTON_PELIGROSO}
                          >
                            Desactivar
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label="Paginación proveedores" className="flex items-center justify-between gap-2">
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

      {formulario !== null && (
        <ProveedorFormulario
          proveedor={formulario.modo === "editar" ? formulario.proveedor : null}
          onGuardado={() => {
            setMensaje(
              formulario.modo === "editar" ? "Proveedor actualizado." : "Proveedor creado.",
            );
            setFormulario(null);
            void refrescar();
          }}
          onCancelar={() => setFormulario(null)}
        />
      )}

      {porDesactivar !== null && (
        <ConfirmarDesactivacionProveedor
          proveedor={porDesactivar}
          enviando={desactivando}
          error={errorDesactivar}
          onConfirmar={() => void confirmarDesactivacion()}
          onCancelar={() => setPorDesactivar(null)}
        />
      )}
    </div>
  );
}
