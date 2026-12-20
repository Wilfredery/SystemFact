import { useState } from "react";
import { CLASE_TABLA as CLASE_TABLA_BASE } from "@/components/ui/table-classes";
import { type AccionSucursal, TITULO_SUCURSAL_PROPIA, type SucursalesInicial, normalizarBusqueda, CLASE_CONTROL, CLASE_BOTON, CLASE_BOTON_PRIMARIO, CLASE_BOTON_PELIGROSO, CLASE_TABLA, CLASE_CABECERA, CLASE_TH, CLASE_TD, CLASE_TH_FIJA, CLASE_TD_FIJA, CLASE_FILA, CLASE_ALERTA } from "./constantes";

export function TablaSucursales({
  inicial,
  puedeGestionar,
  sesionSucursalId,
  enviando,
  mensaje,
  errorRecarga,
  onAccion,
}: {
  readonly inicial: SucursalesInicial | null;
  readonly puedeGestionar: boolean;
  readonly sesionSucursalId: number;
  readonly enviando: boolean;
  readonly mensaje: string | null;
  readonly errorRecarga: string | null;
  readonly onAccion: (accion: AccionSucursal) => void;
}) {
  const [busqueda, setBusqueda] = useState("");
  if (inicial === null) {
    return <p className={CLASE_ALERTA} role="alert">No hay datos de sucursales.</p>;
  }
  if (!inicial.ok) {
    return <p className={CLASE_ALERTA} role="alert">{inicial.message}</p>;
  }
  const consulta = normalizarBusqueda(busqueda);
  const visibles =
    consulta === ""
      ? inicial.data
      : inicial.data.filter((s) =>
          normalizarBusqueda(`${s.nombre} ${s.direccion}`).includes(consulta),
        );

  return (
    <div className="flex flex-col gap-4">
      {errorRecarga !== null && (
        <p role="alert" className={CLASE_ALERTA}>
          {errorRecarga}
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
      {puedeGestionar && (
        <div>
          <button
            type="button"
            disabled={enviando}
            onClick={() => onAccion({ tipo: "crear" })}
            className={CLASE_BOTON_PRIMARIO}
          >
            Nueva sucursal
          </button>
        </div>
      )}
      <input
        type="search"
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        placeholder="Buscar sucursal..."
        aria-label="Buscar sucursal"
        className={CLASE_CONTROL}
      />
      {visibles.length === 0 ? (
        <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
          {consulta === ""
            ? "No hay sucursales."
            : "No hay sucursales que coincidan con la búsqueda."}
        </p>
      ) : (
      <div className={CLASE_TABLA}>
        <table className={CLASE_TABLA_BASE}>
          <thead className={CLASE_CABECERA}>
            <tr>
              <th scope="col" className={`${CLASE_TH} ${CLASE_TH_FIJA}`}>Nombre</th>
              <th scope="col" className={CLASE_TH}>Dirección</th>
              <th scope="col" className={CLASE_TH}>Teléfono</th>
              <th scope="col" className={CLASE_TH}>Estado</th>
              {puedeGestionar && <th scope="col" className={CLASE_TH}>Acciones</th>}
            </tr>
          </thead>
          <tbody>
            {visibles.map((s) => (
              <tr
                key={s.id}
                data-testid={`sucursal-fila-${s.id}`}
                className={CLASE_FILA}
              >
                <td className={`${CLASE_TD} ${CLASE_TD_FIJA} font-medium text-ink`}>{s.nombre}</td>
                <td className={CLASE_TD}>{s.direccion}</td>
                <td className={CLASE_TD}>{s.telefono}</td>
                <td className={CLASE_TD}>
                  <span
                    className={`rounded px-2 py-1 text-xs font-medium ${
                      s.activa
                        ? "bg-success-bg text-success-fg"
                        : "bg-surface-raised text-ink-muted"
                    }`}
                  >
                    {s.activa ? "Activa" : "Inactiva"}
                  </span>
                </td>
                {puedeGestionar && (
                  <td className={CLASE_TD}>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={enviando}
                        onClick={() => onAccion({ tipo: "editar", sucursalId: s.id })}
                        className={CLASE_BOTON}
                      >
                        Editar
                      </button>
                      {/* UX only: the server refuses the session's own branch too. */}
                      <button
                        type="button"
                        disabled={enviando || (s.activa && s.id === sesionSucursalId)}
                        title={s.activa && s.id === sesionSucursalId ? TITULO_SUCURSAL_PROPIA : undefined}
                        onClick={() => onAccion({ tipo: "estado", sucursalId: s.id, activar: !s.activa })}
                        className={CLASE_BOTON_PELIGROSO}
                      >
                        {s.activa ? "Desactivar" : "Activar"}
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}
