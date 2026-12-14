"use client";

/**
 * Clientes screen (screens plan Step 3, S1-S4; tracker odd/tasks/clientes.md).
 *
 * Client island for the interactivity only: the server page hands over the first
 * load (already read through `listarClientesAction`), and every filter or page
 * change re-queries that same action. The credit limit arrives as a
 * Decimal(12,2) string and is only formatted for display — the screen never
 * computes money.
 *
 * Role gate (S3, owner L9): the page decides whether this island renders the
 * manage controls and the credit columns at all, from the named role groups
 * behind `obtenerPermisosClienteAction`. Operador and Despachador (who sell to
 * and collect from these clients) get a read-only list with no credit fields;
 * the write actions re-check the role on the server regardless.
 */

import { buttonVariants } from "@/components/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  desactivarClienteAction,
  anonimizarClienteAction,
  reactivarClienteAction,
  listarClientesAction,
  obtenerClienteAction,
} from "@/modules/cliente/http/actions";
import type { ClienteDto } from "@/modules/cliente/http/shared";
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
  DEBOUNCE_BUSQUEDA_MS,
  ESTADOS_CLIENTE,
  TAMANO_PAGINA,
  construirQueryClientes,
  etiquetaTipoCliente,
  type EstadoCliente,
  type FiltrosClientes,
} from "./clientes-filtros";
import { AccionesCliente } from "./AccionesCliente";
import { ClienteFormulario } from "./ClienteFormulario";
import { ConfirmarDesactivacionCliente } from "./ConfirmarDesactivacionCliente";
import { ConfirmarReactivacionCliente } from "./ConfirmarReactivacionCliente";
import { ConfirmarAnonimizacionCliente } from "./ConfirmarAnonimizacionCliente";

export type { EstadoCliente, FiltrosClientes } from "./clientes-filtros";

const MENSAJE_FALLO_CARGA = "No se pudo cargar los clientes. Intente de nuevo.";
const MENSAJE_FALLO_LECTURA = "No se pudo abrir el cliente. Intente de nuevo.";
const MENSAJE_FALLO_ACCION = "No se pudo completar la acción. Intente de nuevo.";

const CLASE_CONTROL =
  "min-h-11 rounded-md border border-line bg-surface px-3 text-sm text-ink";
// Semantic action colors (odd/tasks/button-color-semantics.md S6).
const CLASE_BOTON = buttonVariants({ variant: "outline" });
const CLASE_ALERTA =
  "rounded-md bg-danger/10 px-4 py-2 text-sm text-danger";

export type ClientesInicial =
  | {
      readonly ok: true;
      readonly data: ListadoClientes;
    }
  | { readonly ok: false; readonly message: string };

type ListadoClientes = {
  readonly items: ClienteDto[];
  readonly total: number;
  readonly page: number;
};

type FormularioAbierto =
  | { readonly modo: "crear" }
  | { readonly modo: "editar"; readonly cliente: ClienteDto }
  | null;

export function ClientesScreen({
  inicial,
  filtrosIniciales,
  puedeGestionar,
  puedeVerCredito,
}: {
  readonly inicial: ClientesInicial;
  readonly filtrosIniciales: FiltrosClientes;
  readonly puedeGestionar: boolean;
  readonly puedeVerCredito: boolean;
}) {
  const [data, setData] = useState<ListadoClientes | null>(
    inicial.ok ? inicial.data : null,
  );
  const [error, setError] = useState<string | null>(inicial.ok ? null : inicial.message);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [filtros, setFiltros] = useState<FiltrosClientes>(filtrosIniciales);
  const [texto, setTexto] = useState(filtrosIniciales.busqueda);
  const [formulario, setFormulario] = useState<FormularioAbierto>(null);
  const [porDesactivar, setPorDesactivar] = useState<ClienteDto | null>(null);
  const [desactivando, setDesactivando] = useState(false);
  const [errorDesactivar, setErrorDesactivar] = useState<string | null>(null);
  const [porReactivar, setPorReactivar] = useState<ClienteDto | null>(null);
  const [reactivando, setReactivando] = useState(false);
  const [errorReactivar, setErrorReactivar] = useState<string | null>(null);
  const [porAnonimizar, setPorAnonimizar] = useState<ClienteDto | null>(null);
  const [anonimizando, setAnonimizando] = useState(false);
  const [errorAnonimizar, setErrorAnonimizar] = useState<string | null>(null);
  const ultimaSolicitud = useRef(0);

  // Only the latest request may settle state: a slow earlier answer must not
  // overwrite a newer filter's rows.
  const consultar = useCallback(async (next: FiltrosClientes, page: number) => {
    const solicitud = ++ultimaSolicitud.current;
    setFiltros(next);
    setCargando(true);
    try {
      const r = await listarClientesAction(construirQueryClientes(next, page));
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

  /** Opens the edit dialog from a fresh single-client read (version included). */
  async function abrirEdicion(id: number) {
    setMensaje(null);
    setError(null);
    try {
      const r = await obtenerClienteAction({ id });
      if (!r.ok) {
        setError(r.error.message);
        return;
      }
      setFormulario({ modo: "editar", cliente: r.data });
    } catch {
      setError(MENSAJE_FALLO_LECTURA);
    }
  }

  function abrirCreacion() {
    setMensaje(null);
    setError(null);
    setFormulario({ modo: "crear" });
  }

  function abrirDesactivacion(cliente: ClienteDto) {
    setMensaje(null);
    setErrorDesactivar(null);
    setPorDesactivar(cliente);
  }

  async function confirmarDesactivacion() {
    if (porDesactivar === null) return;
    setDesactivando(true);
    setErrorDesactivar(null);
    try {
      const r = await desactivarClienteAction({ id: porDesactivar.id });
      if (!r.ok) {
        setErrorDesactivar(r.error.message);
        return;
      }
      setPorDesactivar(null);
      setMensaje("Cliente desactivado.");
      await refrescar();
    } catch {
      setErrorDesactivar(MENSAJE_FALLO_ACCION);
    } finally {
      setDesactivando(false);
    }
  }

  function abrirReactivacion(cliente: ClienteDto) {
    setMensaje(null);
    setErrorReactivar(null);
    setPorReactivar(cliente);
  }

  async function confirmarReactivacion() {
    if (porReactivar === null || reactivando) return;
    setReactivando(true);
    setErrorReactivar(null);
    try {
      const r = await reactivarClienteAction({
        id: porReactivar.id,
        version: porReactivar.version,
      });
      // Already active (another admin got there first) is the state the admin
      // asked for: success, and the refresh shows the real row.
      if (!r.ok && r.error.code !== "CLIENTE_YA_ACTIVO") {
        setErrorReactivar(r.error.message);
        return;
      }
      setPorReactivar(null);
      setMensaje("Cliente reactivado.");
      await refrescar();
    } catch {
      setErrorReactivar(MENSAJE_FALLO_ACCION);
    } finally {
      setReactivando(false);
    }
  }

  function abrirAnonimizacion(cliente: ClienteDto) {
    setMensaje(null);
    setErrorAnonimizar(null);
    setPorAnonimizar(cliente);
  }

  async function confirmarAnonimizacion() {
    if (porAnonimizar === null || anonimizando) return;
    setAnonimizando(true);
    setErrorAnonimizar(null);
    try {
      const r = await anonimizarClienteAction({ id: porAnonimizar.id });
      if (!r.ok) {
        setErrorAnonimizar(r.error.message);
        return;
      }
      setPorAnonimizar(null);
      setMensaje(
        r.data.modo === "COMPLETA"
          ? "Cliente anonimizado: se borraron todos sus datos personales."
          : "Cliente anonimizado: se borraron teléfono y dirección; nombre y RNC/cédula se conservan por sus documentos fiscales.",
      );
      await refrescar();
    } catch {
      setErrorAnonimizar(MENSAJE_FALLO_ACCION);
    } finally {
      setAnonimizando(false);
    }
  }

  if (data === null) {
    return (
      <p role="alert" className={CLASE_ALERTA}>
        {error ?? "No hay datos de clientes."}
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
          placeholder="Buscar por nombre o RNC/cédula..."
          aria-label="Buscar cliente"
          className={`${CLASE_CONTROL} sm:flex-1`}
        />
        <select
          value={filtros.estado}
          onChange={(e) =>
            void consultar(
              { ...filtros, busqueda: texto, estado: e.target.value as EstadoCliente },
              1,
            )
          }
          aria-label="Filtrar por estado"
          className={CLASE_CONTROL}
        >
          {ESTADOS_CLIENTE.map((e) => (
            <option key={e.valor} value={e.valor}>
              {e.etiqueta}
            </option>
          ))}
        </select>
        {puedeGestionar && (
          <button
            type="button"
            onClick={abrirCreacion}
            className={buttonVariants({ variant: "default" })}
          >
            + Nuevo cliente
          </button>
        )}
      </div>

      {data.items.length === 0 ? (
        <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
          No hay clientes que coincidan con los filtros.
        </p>
      ) : (
        <div className={CLASE_TABLA_CONTENEDOR} aria-busy={cargando}>
          <table className={CLASE_TABLA}>
            <thead className={CLASE_TABLA_CABECERA}>
              <tr>
                {/* The row identity is pinned: it never scrolls away (T2 step B). */}
                <th scope="col" className={`${CLASE_TABLA_TH} ${CLASE_TABLA_PRIMERA_CELDA}`}>Nombre</th>
                <th scope="col" className={CLASE_TABLA_TH}>RNC / Cédula</th>
                <th scope="col" className={CLASE_TABLA_TH}>Teléfono</th>
                <th scope="col" className={CLASE_TABLA_TH}>Tipo</th>
                {puedeVerCredito && (
                  <>
                    <th scope="col" className={CLASE_TABLA_TH}>Crédito</th>
                    <th scope="col" className={CLASE_TABLA_TH_R}>Límite</th>
                    <th scope="col" className={CLASE_TABLA_TH}>Plazo</th>
                  </>
                )}
                <th scope="col" className={CLASE_TABLA_TH}>Estado</th>
                {puedeGestionar && <th scope="col" className={CLASE_TABLA_TH}>Acciones</th>}
              </tr>
            </thead>
            <tbody>
              {data.items.map((c) => (
                <tr
                  key={c.id}
                  data-testid={`cliente-fila-${c.id}`}
                  className={CLASE_TABLA_TR}
                >
                  <td className={`${CLASE_TABLA_TD} ${CLASE_TABLA_PRIMERA_CELDA_CUERPO} font-medium text-ink`}>
                    {c.nombre}
                  </td>
                  <td className={`${CLASE_TABLA_TD} font-mono text-xs`}>
                    {c.identificacionFiscal ?? "—"}
                  </td>
                  <td className={CLASE_TABLA_TD}>{c.telefono}</td>
                  <td className={CLASE_TABLA_TD}>{etiquetaTipoCliente(c.tipoCliente)}</td>
                  {puedeVerCredito && (
                    <>
                      <td className={CLASE_TABLA_TD}>
                        {c.creditoHabilitado ? "Sí" : "No"}
                      </td>
                      <td className={CLASE_TABLA_TD_R}>
                        {c.limiteCredito !== null ? formatearMonto(c.limiteCredito) : "—"}
                      </td>
                      <td className={CLASE_TABLA_TD}>{c.plazoCreditoDias} días</td>
                    </>
                  )}
                  <td className={CLASE_TABLA_TD}>
                    <span
                      className={`rounded px-2 py-1 text-xs font-medium ${
                        c.activo
                          ? "bg-success-bg text-success-fg"
                          : "bg-surface-muted text-ink-muted"
                      }`}
                    >
                      {c.activo ? "Activo" : "Inactivo"}
                    </span>
                  </td>
                  {puedeGestionar && (
                    <td className={`${CLASE_TABLA_TD} text-right`}>
                      <AccionesCliente
                        nombre={c.nombre}
                        activo={c.activo}
                        anonimizado={c.anonimizado}
                        esConsumidorFinal={c.esConsumidorFinal}
                        clienteId={c.id}
                        onEditar={() => void abrirEdicion(c.id)}
                        onDesactivar={() => abrirDesactivacion(c)}
                        onReactivar={() => abrirReactivacion(c)}
                        onAnonimizar={() => abrirAnonimizacion(c)}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label="Paginación clientes" className="flex items-center justify-between gap-2">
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
        <ClienteFormulario
          cliente={formulario.modo === "editar" ? formulario.cliente : null}
          puedeVerCredito={puedeVerCredito}
          onGuardado={() => {
            setMensaje(
              formulario.modo === "editar" ? "Cliente actualizado." : "Cliente creado.",
            );
            setFormulario(null);
            void refrescar();
          }}
          onCancelar={() => setFormulario(null)}
        />
      )}

      {porDesactivar !== null && (
        <ConfirmarDesactivacionCliente
          cliente={porDesactivar}
          enviando={desactivando}
          error={errorDesactivar}
          onConfirmar={() => void confirmarDesactivacion()}
          onCancelar={() => setPorDesactivar(null)}
        />
      )}

      {porReactivar !== null && (
        <ConfirmarReactivacionCliente
          cliente={porReactivar}
          enviando={reactivando}
          error={errorReactivar}
          onConfirmar={() => void confirmarReactivacion()}
          onCancelar={() => setPorReactivar(null)}
        />
      )}

      {porAnonimizar !== null && (
        <ConfirmarAnonimizacionCliente
          cliente={porAnonimizar}
          enviando={anonimizando}
          error={errorAnonimizar}
          onConfirmar={() => void confirmarAnonimizacion()}
          onCancelar={() => setPorAnonimizar(null)}
        />
      )}
    </div>
  );
}
