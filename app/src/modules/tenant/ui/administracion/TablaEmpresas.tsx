import { CLASE_TABLA as CLASE_TABLA_BASE } from "@/components/ui/table-classes";
import { type SucursalesInicial, CLASE_TABLA, CLASE_CABECERA, CLASE_TH, CLASE_TD, CLASE_FILA, CLASE_ALERTA } from "./constantes";

/**
 * Empresas tab (08a, board 08 S2): READ-ONLY. The session company and its
 * branches. There is no company write use case and master entities are never
 * deleted (AGENTS.md), so no create/edit/delete control exists here.
 */
export function TablaEmpresas({
  empresaNombre,
  inicial,
}: {
  readonly empresaNombre: string;
  readonly inicial: SucursalesInicial | null;
}) {
  if (inicial === null) {
    return <p className={CLASE_ALERTA} role="alert">No hay datos de empresas.</p>;
  }
  if (!inicial.ok) {
    return <p className={CLASE_ALERTA} role="alert">{inicial.message}</p>;
  }
  const total = inicial.data.length;
  const activas = inicial.data.filter((s) => s.activa).length;
  const resumenEstado = `${activas} de ${total} ${total === 1 ? "sucursal activa" : "sucursales activas"}`;
  return (
    <div className={CLASE_TABLA}>
      <table className={CLASE_TABLA_BASE}>
        <thead className={CLASE_CABECERA}>
          <tr>
            <th scope="col" className={CLASE_TH}>Empresa</th>
            <th scope="col" className={CLASE_TH}>Sucursales</th>
            <th scope="col" className={CLASE_TH}>Estado</th>
          </tr>
        </thead>
        <tbody>
          <tr data-testid="empresa-fila" className={CLASE_FILA}>
            <td className={`${CLASE_TD} font-medium text-ink`}>{empresaNombre}</td>
            <td className={CLASE_TD}>
              {total === 0
                ? "Sin sucursales"
                : inicial.data.map((s) => (s.activa ? s.nombre : `${s.nombre} (inactiva)`)).join(", ")}
            </td>
            <td className={CLASE_TD}>{resumenEstado}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
