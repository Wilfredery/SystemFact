import type { ListarUsuariosAdministracion, UsuarioAdministracionDto } from "@/modules/tenant/http/shared";
import { FILTROS_ACTIVO, type FiltrosUsuarios } from "../administracion-tabs";
import { CLASE_TABLA as CLASE_TABLA_BASE } from "@/components/ui/table-classes";
import { type AccionUsuario, TITULO_PROPIO_USUARIO, CLASE_CONTROL, CLASE_BOTON, CLASE_BOTON_PELIGROSO, CLASE_TABLA, CLASE_CABECERA, CLASE_TH, CLASE_TD, CLASE_TH_FIJA, CLASE_TD_FIJA, CLASE_FILA, CLASE_ALERTA } from "./constantes";

export function TablaUsuarios({
  data,
  error,
  cargando,
  texto,
  filtros,
  onTexto,
  onFiltrar,
  onPagina,
  puedeGestionar,
  sesionUsuarioId,
  enviando,
  mensaje,
  onAccion,
}: {
  readonly data: ListarUsuariosAdministracion | null;
  readonly error: string | null;
  readonly cargando: boolean;
  readonly texto: string;
  readonly filtros: FiltrosUsuarios;
  readonly onTexto: (valor: string) => void;
  readonly onFiltrar: (filtros: FiltrosUsuarios) => void;
  readonly onPagina: (page: number) => void;
  readonly puedeGestionar: boolean;
  readonly sesionUsuarioId: number;
  readonly enviando: boolean;
  readonly mensaje: string | null;
  readonly onAccion: (accion: AccionUsuario) => void;
}) {
  if (data === null) {
    return (
      <p role="alert" className={CLASE_ALERTA}>
        {error ?? "No hay datos de usuarios."}
      </p>
    );
  }

  const totalPaginas = Math.max(1, Math.ceil(data.total / data.pageSize));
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
          onChange={(e) => onTexto(e.target.value)}
          placeholder="Buscar usuario..."
          aria-label="Buscar usuario"
          className={`${CLASE_CONTROL} sm:flex-1`}
        />
        <select
          value={filtros.activo}
          onChange={(e) =>
            onFiltrar({ ...filtros, busqueda: texto, activo: e.target.value as FiltrosUsuarios["activo"] })
          }
          aria-label="Filtrar por estado"
          className={CLASE_CONTROL}
        >
          {FILTROS_ACTIVO.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.etiqueta}
            </option>
          ))}
        </select>
      </div>

      {data.items.length === 0 ? (
        <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
          No hay usuarios que coincidan con los filtros.
        </p>
      ) : (
        <div className={CLASE_TABLA} aria-busy={cargando}>
          <table className={CLASE_TABLA_BASE}>
            <thead className={CLASE_CABECERA}>
              <tr>
                <th scope="col" className={`${CLASE_TH} ${CLASE_TH_FIJA}`}>Usuario</th>
                <th scope="col" className={CLASE_TH}>Nombre</th>
                <th scope="col" className={CLASE_TH}>Roles</th>
                <th scope="col" className={CLASE_TH}>Empresa/Sucursal</th>
                <th scope="col" className={CLASE_TH}>Estado</th>
                {puedeGestionar && <th scope="col" className={CLASE_TH}>Acciones</th>}
              </tr>
            </thead>
            <tbody>
              {data.items.map((u) => (
                <tr
                  key={u.id}
                  data-testid={`usuario-fila-${u.id}`}
                  className={CLASE_FILA}
                >
                  <td className={`${CLASE_TD} ${CLASE_TD_FIJA} font-mono text-xs`}>{u.nombreUsuario}</td>
                  <td className={`${CLASE_TD} font-medium text-ink`}>{u.nombre}</td>
                  <td className={CLASE_TD}>{u.roles.join(" · ")}</td>
                  <td className={CLASE_TD}>{`${u.empresaNombre} / ${u.sucursalNombre}`}</td>
                  <td className={CLASE_TD}>
                    <span
                      className={`rounded px-2 py-1 text-xs font-medium ${
                        u.activo
                          ? "bg-success-bg text-success-fg"
                          : "bg-surface-raised text-ink-muted"
                      }`}
                    >
                      {u.activo ? "Activo" : "Inactivo"}
                    </span>
                  </td>
                  {puedeGestionar && (
                    <td className={CLASE_TD}>
                      <AccionesUsuario
                        usuario={u}
                        propio={u.id === sesionUsuarioId}
                        otraSucursal={u.esDeOtraSucursal}
                        deshabilitado={enviando}
                        onAccion={onAccion}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label="Paginación usuarios" className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onPagina(data.page - 1)}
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
          onClick={() => onPagina(data.page + 1)}
          disabled={cargando || busquedaPendiente || data.page >= totalPaginas}
          aria-label="Siguiente"
          className={CLASE_BOTON}
        >
          Siguiente
        </button>
      </nav>
    </div>
  );
}

export function AccionesUsuario({
  usuario,
  propio,
  otraSucursal,
  deshabilitado,
  onAccion,
}: {
  readonly usuario: UsuarioAdministracionDto;
  /** The session user's own row: the server refuses it (TEN_AUTO_PROTECCION). */
  readonly propio: boolean;
  /** Another branch's user: visible company-wide, but writes are pinned to the session branch. */
  readonly otraSucursal: boolean;
  readonly deshabilitado: boolean;
  readonly onAccion: (accion: AccionUsuario) => void;
}) {
  const bloqueado = propio || otraSucursal || deshabilitado;
  const titulo = propio
    ? TITULO_PROPIO_USUARIO
    : otraSucursal
      ? "Este usuario pertenece a otra sucursal: cambie a esa sucursal para gestionarlo."
      : undefined;
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        disabled={bloqueado}
        title={titulo}
        onClick={() => onAccion({ tipo: "roles", usuarioId: usuario.id })}
        className={CLASE_BOTON}
      >
        Cambiar roles
      </button>
      <button
        type="button"
        disabled={bloqueado}
        title={titulo}
        onClick={() => onAccion({ tipo: "estado", usuarioId: usuario.id })}
        className={CLASE_BOTON_PELIGROSO}
      >
        {usuario.activo ? "Desactivar" : "Activar"}
      </button>
      {/* Moving works on rows of ANY branch (the server widens the branch scope
          for this one write); only the session user's own row is refused. */}
      <button
        type="button"
        disabled={propio || deshabilitado}
        title={propio ? TITULO_PROPIO_USUARIO : undefined}
        onClick={() => onAccion({ tipo: "mover", usuarioId: usuario.id })}
        className={CLASE_BOTON}
      >
        Mover de sucursal
      </button>
    </div>
  );
}
