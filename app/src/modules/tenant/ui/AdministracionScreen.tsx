"use client";

/**
 * Administración screen (screens plan Step 7, `odd/tasks/administracion.md`
 * S2/S6): the wireframe's three tabs. Configuración is read-only; Sucursales gains
 * "Nueva sucursal" and "Editar" (`odd/tasks/administracion-sucursales-crear-editar.md`
 * S9) under the same `puedeGestionar` flag and the same rules as the user writes;
 * the Usuarios tab gains the Step 7b writes (`odd/tasks/administracion-writes.md`
 * S11) — role assignment and activate/deactivate — plus "Mover de sucursal"
 * (`odd/tasks/administracion-mover-usuario.md` S10) ONLY when the page says the
 * caller may manage (`puedeGestionar`). That prop is UX: the actions re-check the
 * role and RLS is the second wall. A write shows its result only after the server
 * answered ok (no optimistic state) and then re-reads the page's rows, so the
 * next write carries the fresh `version`.
 *
 * Client island for the interactivity only. The server page hands over the first
 * load of the CURRENT tab (already read through the tenant read actions) and
 * every filter/page change re-queries `listarUsuariosAction`. Tab switching is a
 * URL navigation, not a client fetch: the server page owns which tab's action
 * runs, so this island never names a role or issues a read for another tab.
 *
 * S6: 300 ms debounced search, tri-state `activo` filter, 25/page and
 * "Página X de Y". A slow earlier answer can never overwrite a newer filter's
 * rows (the `ultimaSolicitud` stale guard, same rule as Compras).
 */

import { useCallback, useEffect, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { listarSucursalesAdministracionAction, listarSucursalesDeEmpresaAction, listarUsuariosAction } from "@/modules/tenant/http/actions.administracion";
import { activarSucursalAction, crearSucursalAction, desactivarSucursalAction, editarSucursalAction } from "@/modules/tenant/http/actions.sucursal";
import { cambiarEstadoUsuarioAction, cambiarRolesUsuarioAction, moverUsuarioDeSucursalAction } from "@/modules/tenant/http/actions.usuarios";
import type { ListarUsuariosAdministracion, SucursalGestionDto } from "@/modules/tenant/http/shared";
import { TEN_CONCURRENCIA_CONFLICTO } from "@/modules/tenant/domain/errors";
import { DEBOUNCE_BUSQUEDA_MS, MENSAJE_FALLO_ACCION, TABS_ADMINISTRACION, construirHrefAdministracion, construirQueryUsuarios, mensajeErrorCambioEstadoSucursal, mensajeErrorGestion, mensajeErrorMover, type FiltrosUsuarios, type TabAdministracion } from "./administracion-tabs";
import { type DatosSucursalFormulario } from "./GestionSucursalDialog";
import { type SucursalesDestino } from "./GestionUsuarioDialogs";
import { DialogoAccion } from "./administracion/DialogoAccion";
import { TablaUsuarios } from "./administracion/TablaUsuarios";
import { DialogoSucursal } from "./administracion/DialogoSucursal";
import { TablaSucursales } from "./administracion/TablaSucursales";
import { TablaEmpresas } from "./administracion/TablaEmpresas";
import { TablaRoles } from "./administracion/TablaRoles";
import { PanelConfiguracion } from "./administracion/PanelConfiguracion";
import { type AccionUsuario, type AccionSucursal, type UsuariosInicial, type SucursalesInicial, type ConfiguracionInicial, type RolesInicial, MENSAJE_FALLO_CARGA, MENSAJE_FALLO_SUCURSALES } from "./administracion/constantes";

export type { UsuariosInicial, SucursalesInicial, ConfiguracionInicial, RolesInicial } from "./administracion/constantes";

export function AdministracionScreen({
  tab,
  filtrosIniciales,
  usuarios: usuariosInicial,
  sucursales: sucursalesInicial,
  configuracion: configuracionInicial,
  roles,
  empresaNombre,
  puedeGestionar,
  sesionUsuarioId,
  sesionSucursalId,
}: {
  readonly tab: TabAdministracion;
  readonly filtrosIniciales: FiltrosUsuarios;
  readonly usuarios: UsuariosInicial | null;
  readonly sucursales: SucursalesInicial | null;
  readonly configuracion: ConfiguracionInicial | null;
  /** Read-only role catalog of the Roles tab (board 08 S3); null on any other tab. */
  readonly roles: RolesInicial | null;
  /** Session company display name, for the read-only Empresas tab (board 08 S2). */
  readonly empresaNombre: string;
  /** The server said the caller is an Administrador (UX only; actions re-check). */
  readonly puedeGestionar: boolean;
  /** Session user id, to disable the actions on one's own row (UX only). */
  readonly sesionUsuarioId: number;
  /** Session branch id, to disable "Desactivar" on one's own branch (UX only; the server re-checks). */
  readonly sesionSucursalId: number;
}) {
  const router = useRouter();
  const [navegando, iniciarNavegacion] = useTransition();
  const [data, setData] = useState<ListarUsuariosAdministracion | null>(
    usuariosInicial !== null && usuariosInicial.ok ? usuariosInicial.data : null,
  );
  const [error, setError] = useState<string | null>(
    usuariosInicial !== null && !usuariosInicial.ok ? usuariosInicial.message : null,
  );
  const [filtros, setFiltros] = useState<FiltrosUsuarios>(filtrosIniciales);
  const [texto, setTexto] = useState(filtrosIniciales.busqueda);
  const [cargando, setCargando] = useState(false);
  const ultimaSolicitud = useRef(0);
  const [accion, setAccion] = useState<AccionUsuario | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [destinos, setDestinos] = useState<SucursalesDestino>({ estado: "cargando" });
  const moviendo = accion !== null && accion.tipo === "mover";
  // The branch list is DERIVED from the server prop: `useState(prop)` would seed it once and
  // ignore the list the server sends when the person switches tabs (the Usuarios tab passes
  // null). Only a list re-read after a write is kept locally, tied to the prop it was read
  // against: a newer server list (new prop) always wins.
  const [recargada, setRecargada] = useState<{
    readonly base: SucursalesInicial | null;
    readonly valor: SucursalesInicial;
  } | null>(null);
  const sucursales =
    recargada !== null && recargada.base === sucursalesInicial ? recargada.valor : sucursalesInicial;
  const [accionSucursal, setAccionSucursal] = useState<AccionSucursal | null>(null);
  const [mensajeSucursal, setMensajeSucursal] = useState<string | null>(null);
  const [errorRecarga, setErrorRecarga] = useState<string | null>(null);

  // The move dialog reads the company's active branches (existing branch list
  // use case) every time it opens, so the select is never a stale list.
  useEffect(() => {
    if (!moviendo || !puedeGestionar) return;
    let vigente = true;
    listarSucursalesDeEmpresaAction()
      .then((r) => {
        if (!vigente) return;
        setDestinos(
          r.ok
            ? { estado: "listo", sucursales: r.data }
            : { estado: "error", mensaje: mensajeErrorMover(r.error.code, r.error.message) },
        );
      })
      .catch(() => {
        if (vigente) setDestinos({ estado: "error", mensaje: MENSAJE_FALLO_SUCURSALES });
      });
    return () => {
      vigente = false;
    };
  }, [moviendo, puedeGestionar]);

  // Only the latest request may settle state: a slow earlier answer must not
  // overwrite a newer filter's rows.
  const consultar = useCallback(async (next: FiltrosUsuarios, page: number) => {
    const solicitud = ++ultimaSolicitud.current;
    setFiltros(next);
    setCargando(true);
    try {
      const r = await listarUsuariosAction(construirQueryUsuarios(next, page));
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

  // Search is debounced; the estado filter applies immediately (below).
  useEffect(() => {
    if (texto === filtros.busqueda) return;
    const timer = setTimeout(() => {
      void consultar({ ...filtros, busqueda: texto }, 1);
    }, DEBOUNCE_BUSQUEDA_MS);
    return () => clearTimeout(timer);
  }, [texto, filtros, consultar]);

  function abrirAccion(siguiente: AccionUsuario): void {
    setMensaje(null);
    setErrorAccion(null);
    if (siguiente.tipo === "mover") setDestinos({ estado: "cargando" });
    setAccion(siguiente);
  }

  function cerrarAccion(): void {
    setAccion(null);
    setErrorAccion(null);
  }

  /**
   * One write: the pending flag blocks a second submit (the ref closes the gap
   * before React re-renders), the dialog stays open on any refusal with the
   * catalog message, and the new state is shown only after an ok answer plus a
   * re-read. A conflict re-reads too but NEVER retries: the person retries.
   */
  async function ejecutarEscritura(
    escribir: () => ReturnType<typeof cambiarRolesUsuarioAction>,
    mensajeOk: string,
    mensajeDeError: (code: string, mensajeServidor: string) => string = mensajeErrorGestion,
  ): Promise<void> {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setErrorAccion(null);
    try {
      const r = await escribir();
      if (!r.ok) {
        setErrorAccion(mensajeDeError(r.error.code, r.error.message));
        if (r.error.code === TEN_CONCURRENCIA_CONFLICTO) {
          await consultar(filtros, data?.page ?? 1);
        }
        return;
      }
      setAccion(null);
      setMensaje(r.data.cambio ? mensajeOk : "No había cambios que guardar.");
      await consultar(filtros, data?.page ?? 1);
    } catch {
      setErrorAccion(MENSAJE_FALLO_ACCION);
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  function abrirAccionSucursal(siguiente: AccionSucursal): void {
    setMensajeSucursal(null);
    setErrorAccion(null);
    setAccionSucursal(siguiente);
  }

  function cerrarAccionSucursal(): void {
    setAccionSucursal(null);
    setErrorAccion(null);
  }

  /** Re-reads ALL the branches (active and inactive, the admin tab's read) after a write. */
  async function recargarSucursales(): Promise<void> {
    try {
      const r = await listarSucursalesAdministracionAction();
      if (r.ok) {
        setRecargada({ base: sucursalesInicial, valor: { ok: true, data: r.data } });
        setErrorRecarga(null);
      } else {
        setErrorRecarga(mensajeErrorGestion(r.error.code, r.error.message));
      }
    } catch {
      setErrorRecarga(MENSAJE_FALLO_SUCURSALES);
    }
  }

  /**
   * One branch write: same rules as `ejecutarEscritura` (pending flag with a ref
   * guard, dialog stays open with the catalog message on any refusal, new state
   * only after an ok answer plus a re-read, a conflict re-reads but NEVER retries).
   */
  async function ejecutarEscrituraSucursal(
    escribir: () =>
      | ReturnType<typeof crearSucursalAction>
      | ReturnType<typeof editarSucursalAction>
      | ReturnType<typeof desactivarSucursalAction>,
    mensajeOk: string,
    mensajeDeError: (error: {
      readonly code: string;
      readonly message: string;
      readonly detalle?: Parameters<typeof mensajeErrorCambioEstadoSucursal>[0]["detalle"];
    }) => string = (e) => mensajeErrorGestion(e.code, e.message),
  ): Promise<void> {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setErrorAccion(null);
    try {
      const r = await escribir();
      if (!r.ok) {
        setErrorAccion(mensajeDeError(r.error));
        if (r.error.code === TEN_CONCURRENCIA_CONFLICTO) await recargarSucursales();
        return;
      }
      setAccionSucursal(null);
      setMensajeSucursal("cambio" in r.data && !r.data.cambio ? "No había cambios que guardar." : mensajeOk);
      await recargarSucursales();
    } catch {
      setErrorAccion(MENSAJE_FALLO_ACCION);
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  function guardarSucursal(
    accionActual: AccionSucursal,
    sucursal: SucursalGestionDto | undefined,
    datos: DatosSucursalFormulario,
  ): void {
    if (accionActual.tipo === "estado") return;
    if (accionActual.tipo === "crear") {
      void ejecutarEscrituraSucursal(
        () => crearSucursalAction(datos),
        `Sucursal ${datos.nombre} creada.`,
      );
      return;
    }
    if (sucursal === undefined) return;
    void ejecutarEscrituraSucursal(
      () =>
        editarSucursalAction({
          sucursalId: sucursal.id,
          ...datos,
          versionEsperada: sucursal.version,
        }),
      `Sucursal ${datos.nombre} actualizada.`,
    );
  }

  /** Activate / deactivate: same write rules, plus the multi-blocker message of a refused deactivation. */
  function confirmarEstadoSucursal(sucursal: SucursalGestionDto, activar: boolean): void {
    const entrada = { sucursalId: sucursal.id, versionEsperada: sucursal.version };
    void ejecutarEscrituraSucursal(
      () => (activar ? activarSucursalAction(entrada) : desactivarSucursalAction(entrada)),
      activar ? `Sucursal ${sucursal.nombre} activada.` : `Sucursal ${sucursal.nombre} desactivada.`,
      mensajeErrorCambioEstadoSucursal,
    );
  }

  const refsTabs = useRef<(HTMLButtonElement | null)[]>([]);

  /** WAI-ARIA tabs, manual activation: arrows/Home/End move FOCUS only (S1). */
  function moverFocoTabs(evento: KeyboardEvent<HTMLButtonElement>, indice: number): void {
    const total = TABS_ADMINISTRACION.length;
    const { key: tecla } = evento;
    let destino: number;
    switch (tecla) {
      case "ArrowRight":
        destino = (indice + 1) % total;
        break;
      case "ArrowLeft":
        destino = (indice - 1 + total) % total;
        break;
      case "Home":
        destino = 0;
        break;
      case "End":
        destino = total - 1;
        break;
      default:
        return;
    }
    evento.preventDefault();
    refsTabs.current[destino]?.focus();
  }

  function cambiarTab(destino: TabAdministracion): void {
    if (destino === tab) return;
    iniciarNavegacion(async () => {
      await router.push(construirHrefAdministracion(destino, filtros, 1));
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <div role="tablist" aria-label="Secciones de Administración" className="flex flex-wrap gap-2">
        {TABS_ADMINISTRACION.map((t, indice) => (
          <button
            key={t.valor}
            ref={(el) => {
              refsTabs.current[indice] = el;
            }}
            tabIndex={t.valor === tab ? 0 : -1}
            onKeyDown={(e) => moverFocoTabs(e, indice)}
            type="button"
            role="tab"
            id={`tab-${t.valor}`}
            aria-controls={t.valor === tab ? `panel-${t.valor}` : undefined}
            aria-selected={t.valor === tab}
            disabled={navegando}
            onClick={() => cambiarTab(t.valor)}
            className={
              t.valor === tab
                ? "min-h-11 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-40"
                : "min-h-11 rounded-md border border-line px-4 text-sm font-medium text-ink disabled:opacity-40"
            }
          >
            {t.etiqueta}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        tabIndex={0}
        className="flex flex-col gap-6"
      >
        {tab === "usuarios" && (
          <TablaUsuarios
            data={data}
            error={error}
            cargando={cargando}
            texto={texto}
            filtros={filtros}
            onTexto={setTexto}
            onFiltrar={(next) => void consultar(next, 1)}
            onPagina={(page) => void consultar(filtros, page)}
            puedeGestionar={puedeGestionar}
            sesionUsuarioId={sesionUsuarioId}
            enviando={enviando}
            mensaje={mensaje}
            onAccion={abrirAccion}
          />
        )}
        {puedeGestionar && accion !== null && data !== null && (
          <DialogoAccion
            accion={accion}
            data={data}
            enviando={enviando}
            error={errorAccion}
            destinos={destinos}
            onCerrar={cerrarAccion}
            onMover={(usuario, sucursalDestinoId, nombreDestino) =>
              void ejecutarEscritura(
                () =>
                  moverUsuarioDeSucursalAction({
                    usuarioId: usuario.id,
                    sucursalDestinoId,
                    versionEsperada: usuario.version,
                  }),
                `Usuario movido a ${nombreDestino}.`,
                mensajeErrorMover,
              )
            }
            onGuardarRoles={(usuario, rolIds) =>
              void ejecutarEscritura(
                () =>
                  cambiarRolesUsuarioAction({
                    usuarioId: usuario.id,
                    rolIds,
                    versionEsperada: usuario.version,
                  }),
                "Roles actualizados.",
              )
            }
            onConfirmarEstado={(usuario, activar) =>
              void ejecutarEscritura(
                () =>
                  cambiarEstadoUsuarioAction({
                    usuarioId: usuario.id,
                    activo: activar,
                    versionEsperada: usuario.version,
                  }),
                activar ? "Usuario activado." : "Usuario desactivado.",
              )
            }
          />
        )}
        {tab === "empresas" && (
          <TablaEmpresas empresaNombre={empresaNombre} inicial={sucursales} />
        )}
        {tab === "roles" && <TablaRoles inicial={roles} />}
        {tab === "sucursales" && (
          <TablaSucursales
            inicial={sucursales}
            puedeGestionar={puedeGestionar}
            sesionSucursalId={sesionSucursalId}
            enviando={enviando}
            mensaje={mensajeSucursal}
            errorRecarga={errorRecarga}
            onAccion={abrirAccionSucursal}
          />
        )}
        {tab === "sucursales" &&
          puedeGestionar &&
          accionSucursal !== null &&
          sucursales !== null &&
          sucursales.ok && (
            <DialogoSucursal
              accion={accionSucursal}
              sucursales={sucursales.data}
              enviando={enviando}
              error={errorAccion}
              onCerrar={cerrarAccionSucursal}
              onGuardar={guardarSucursal}
              onConfirmarEstado={confirmarEstadoSucursal}
            />
          )}
        {tab === "configuracion" && <PanelConfiguracion inicial={configuracionInicial} />}
      </div>
    </div>
  );
}
