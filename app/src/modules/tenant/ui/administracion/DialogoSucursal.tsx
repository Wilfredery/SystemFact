import type { SucursalGestionDto } from "@/modules/tenant/http/shared";
import { ConfirmarEstadoSucursalDialog, SucursalDialog, type DatosSucursalFormulario } from "../GestionSucursalDialog";
import { type AccionSucursal } from "./constantes";

export function DialogoSucursal({
  accion,
  sucursales,
  enviando,
  error,
  onCerrar,
  onGuardar,
  onConfirmarEstado,
}: {
  readonly accion: AccionSucursal;
  readonly sucursales: readonly SucursalGestionDto[];
  readonly enviando: boolean;
  readonly error: string | null;
  readonly onCerrar: () => void;
  readonly onGuardar: (
    accion: AccionSucursal,
    sucursal: SucursalGestionDto | undefined,
    datos: DatosSucursalFormulario,
  ) => void;
  readonly onConfirmarEstado: (sucursal: SucursalGestionDto, activar: boolean) => void;
}) {
  // Always the row from the LATEST read, so a retry after a conflict carries the
  // reloaded `version`.
  const sucursal =
    accion.tipo === "crear" ? undefined : sucursales.find((s) => s.id === accion.sucursalId);
  if (accion.tipo !== "crear" && sucursal === undefined) return null;
  if (accion.tipo === "estado" && sucursal !== undefined) {
    return (
      <ConfirmarEstadoSucursalDialog
        sucursal={sucursal}
        activar={accion.activar}
        enviando={enviando}
        error={error}
        onConfirmar={() => onConfirmarEstado(sucursal, accion.activar)}
        onCerrar={onCerrar}
      />
    );
  }
  return (
    <SucursalDialog
      sucursal={sucursal ?? null}
      enviando={enviando}
      error={error}
      onConfirmar={(datos) => onGuardar(accion, sucursal, datos)}
      onCerrar={onCerrar}
    />
  );
}
