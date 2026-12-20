import { formatearFechaSD } from "@/shared/ui/format/date";
import { EditarTasasItbisCard } from "../EditarTasasItbisCard";
import { EditarMargenGlobalCard } from "../EditarMargenGlobalCard";
import { CLASE_TABLA as CLASE_TABLA_BASE } from "@/components/ui/table-classes";
import { type ConfiguracionInicial, CLASE_TABLA, CLASE_CABECERA, CLASE_TH, CLASE_TH_R, CLASE_TD, CLASE_TD_R, CLASE_FILA, CLASE_ALERTA, RETENCIONES } from "./constantes";

export function PanelConfiguracion({ inicial }: { readonly inicial: ConfiguracionInicial | null }) {
  if (inicial === null) {
    return <p className={CLASE_ALERTA} role="alert">No hay datos de configuración.</p>;
  }
  if (!inicial.ok) {
    return <p className={CLASE_ALERTA} role="alert">{inicial.message}</p>;
  }

  const { retenciones, ncf, itbisEnUso } = inicial.data;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold text-ink">Retenciones</h2>
        {retenciones === null ? (
          <p className="text-sm text-ink-muted">
            Retenciones no configuradas para esta empresa.
          </p>
        ) : (
          <div className={CLASE_TABLA}>
            <table className={CLASE_TABLA_BASE}>
              <thead className={CLASE_CABECERA}>
                <tr>
                  <th scope="col" className={CLASE_TH}>Parámetro</th>
                  <th scope="col" className={CLASE_TH_R}>Tasa</th>
                </tr>
              </thead>
              <tbody>
                {RETENCIONES.map((r) => (
                  <tr key={r.clave} data-testid={`retencion-${r.clave}`} className={CLASE_FILA}>
                    <td className={CLASE_TD}>{r.etiqueta}</td>
                    <td className={CLASE_TD_R}>{retenciones[r.clave]}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold text-ink">ITBIS</h2>
        {itbisEnUso.length === 0 ? (
          <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
            Sin productos activos: no hay tasas de ITBIS en uso.
          </p>
        ) : (
          <div className={CLASE_TABLA}>
            <table className={CLASE_TABLA_BASE}>
              <thead className={CLASE_CABECERA}>
                <tr>
                  <th scope="col" className={CLASE_TH_R}>Tasa (%)</th>
                  <th scope="col" className={CLASE_TH}>Vigente desde</th>
                  <th scope="col" className={CLASE_TH}>Vigente hasta</th>
                  <th scope="col" className={CLASE_TH_R}>Productos</th>
                  <th scope="col" className={CLASE_TH}>Estado</th>
                </tr>
              </thead>
              <tbody>
                {itbisEnUso.map((t) => (
                  <tr
                    key={`${t.tasaItbis}|${t.vigenteDesde}|${t.vigenteHasta ?? ""}`}
                    data-testid={`itbis-fila-${t.tasaItbis}`}
                    className={CLASE_FILA}
                  >
                    <td className={CLASE_TD_R}>{t.tasaItbis}%</td>
                    <td className={CLASE_TD}>{formatearFechaSD(t.vigenteDesde)}</td>
                    <td className={CLASE_TD}>
                      {t.vigenteHasta === null ? "Sin fin" : formatearFechaSD(t.vigenteHasta)}
                    </td>
                    <td className={CLASE_TD_R}>{t.productos}</td>
                    <td className={CLASE_TD}>{t.vigenteHoy ? "Vigente" : "No vigente"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <EditarTasasItbisCard inicial={inicial.data.tasaItbis} />
      </section>

      <EditarMargenGlobalCard inicial={inicial.data.margenGlobal} />

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold text-ink">Secuencias NCF</h2>
        {ncf.length === 0 ? (
          <p className="rounded-md border border-line px-4 py-6 text-center text-sm text-ink-muted">
            No hay secuencias NCF activas.
          </p>
        ) : (
          <div className={CLASE_TABLA}>
            <table className={CLASE_TABLA_BASE}>
              <thead className={CLASE_CABECERA}>
                <tr>
                  <th scope="col" className={CLASE_TH}>Tipo</th>
                  <th scope="col" className={CLASE_TH}>Rango</th>
                  <th scope="col" className={CLASE_TH_R}>Secuencia actual</th>
                  <th scope="col" className={CLASE_TH}>Vigencia fin</th>
                  <th scope="col" className={CLASE_TH_R}>% usado</th>
                </tr>
              </thead>
              <tbody>
                {ncf.map((n) => (
                  <tr key={n.tipo} data-testid={`ncf-fila-${n.tipo}`} className={CLASE_FILA}>
                    <td className={`${CLASE_TD} font-mono text-xs`}>{n.tipo}</td>
                    <td className={CLASE_TD_R}>{`${n.rangoInicio} – ${n.rangoFin}`}</td>
                    <td className={CLASE_TD_R}>{n.secuenciaActual}</td>
                    <td className={CLASE_TD}>{formatearFechaSD(n.vigenciaFin)}</td>
                    <td className={CLASE_TD_R}>{n.porcentajeUsado}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
