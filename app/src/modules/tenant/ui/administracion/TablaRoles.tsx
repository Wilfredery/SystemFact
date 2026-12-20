import { CLASE_TABLA as CLASE_TABLA_BASE } from "@/components/ui/table-classes";
import { type RolesInicial, CLASE_TABLA, CLASE_CABECERA, CLASE_TH, CLASE_TD, CLASE_FILA, CLASE_ALERTA } from "./constantes";

/** Roles tab (08b, board 08 S3): READ-ONLY catalog of the active roles. */
export function TablaRoles({ inicial }: { readonly inicial: RolesInicial | null }) {
  if (inicial === null) {
    return <p className={CLASE_ALERTA} role="alert">No hay datos de roles.</p>;
  }
  if (!inicial.ok) {
    return <p className={CLASE_ALERTA} role="alert">{inicial.message}</p>;
  }
  if (inicial.data.length === 0) {
    return (
      <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
        No hay roles activos.
      </p>
    );
  }
  return (
    <div className={CLASE_TABLA}>
      <table className={CLASE_TABLA_BASE}>
        <thead className={CLASE_CABECERA}>
          <tr>
            <th scope="col" className={CLASE_TH}>Rol</th>
          </tr>
        </thead>
        <tbody>
          {inicial.data.map((r) => (
            <tr key={r.id} data-testid={`rol-fila-${r.id}`} className={CLASE_FILA}>
              <td className={CLASE_TD}>{r.nombre}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
