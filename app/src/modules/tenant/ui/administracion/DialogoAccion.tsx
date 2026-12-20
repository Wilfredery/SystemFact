import type { ListarUsuariosAdministracion, UsuarioAdministracionDto } from "@/modules/tenant/http/shared";
import { CambiarRolesDialog, ConfirmarEstadoUsuarioDialog, MoverUsuarioDialog, type SucursalesDestino } from "../GestionUsuarioDialogs";
import { type AccionUsuario } from "./constantes";

export function DialogoAccion({
  accion,
  data,
  enviando,
  error,
  destinos,
  onCerrar,
  onMover,
  onGuardarRoles,
  onConfirmarEstado,
}: {
  readonly accion: AccionUsuario;
  readonly data: ListarUsuariosAdministracion;
  readonly enviando: boolean;
  readonly error: string | null;
  readonly destinos: SucursalesDestino;
  readonly onCerrar: () => void;
  readonly onMover: (
    usuario: UsuarioAdministracionDto,
    sucursalDestinoId: number,
    nombreDestino: string,
  ) => void;
  readonly onGuardarRoles: (usuario: UsuarioAdministracionDto, rolIds: number[]) => void;
  readonly onConfirmarEstado: (usuario: UsuarioAdministracionDto, activar: boolean) => void;
}) {
  // Always the row from the LATEST read, so a retry after a conflict carries the
  // reloaded `version`. A row that left the page's rows closes nothing visible.
  const usuario = data.items.find((u) => u.id === accion.usuarioId);
  if (usuario === undefined) return null;

  if (accion.tipo === "mover") {
    const nombreDe = (id: number): string =>
      (destinos.estado === "listo" ? destinos.sucursales.find((s) => s.id === id)?.nombre : undefined) ??
      "la nueva sucursal";
    return (
      <MoverUsuarioDialog
        usuario={usuario}
        destinos={destinos}
        enviando={enviando}
        error={error}
        onConfirmar={(sucursalDestinoId) => onMover(usuario, sucursalDestinoId, nombreDe(sucursalDestinoId))}
        onCerrar={onCerrar}
      />
    );
  }
  if (accion.tipo === "roles") {
    return (
      <CambiarRolesDialog
        usuario={usuario}
        catalogo={data.rolesCatalogo}
        enviando={enviando}
        error={error}
        onGuardar={(rolIds) => onGuardarRoles(usuario, rolIds)}
        onCerrar={onCerrar}
      />
    );
  }
  return (
    <ConfirmarEstadoUsuarioDialog
      usuario={usuario}
      activar={!usuario.activo}
      enviando={enviando}
      error={error}
      onConfirmar={() => onConfirmarEstado(usuario, !usuario.activo)}
      onCerrar={onCerrar}
    />
  );
}
