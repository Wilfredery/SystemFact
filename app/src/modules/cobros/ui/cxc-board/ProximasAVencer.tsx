import type { ProximaAVencer } from "@/modules/cobros/application/consultar-saldo-cxc";
import { formatearFechaSD, formatearMonto } from "@/shared/ui/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ETIQUETA_PROXIMIDAD, CLASE_PUNTO_PROXIMIDAD } from "./constantes";

/**
 * "Próximas a vencer" (S12): the invoices nearest their due date, NOT
 * page-scoped, with Próxima / Vence hoy / Vencida badges. Rejecting the Estado
 * dropdown kept this list instead of a filter.
 */
export function ProximasAVencer({
  proximas,
}: {
  readonly proximas: readonly ProximaAVencer[];
}) {
  return (
    <aside aria-label="Próximas a vencer" className="min-w-0">
      <Card>
        <CardHeader>
          <CardTitle>Próximas a vencer</CardTitle>
          <CardDescription>Facturas más cercanas a su vencimiento.</CardDescription>
        </CardHeader>
        <CardContent>
          {proximas.length === 0 && (
            <p className="text-sm text-ink-muted">Sin facturas próximas a vencer.</p>
          )}
          {proximas.length > 0 && (
            <ul className="flex flex-col divide-y divide-line">
              {proximas.map((p) => (
                <li
                  key={p.facturaId}
                  data-testid={`cxc-proxima-${p.facturaId}`}
                  className="flex items-center justify-between gap-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {p.clienteNombre}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                      <span>Factura #{p.facturaId}</span>
                      <span className="border-l border-line pl-2">
                        Vence {formatearFechaSD(p.vencimiento)}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm tabular-nums text-ink">
                      {formatearMonto(p.saldoPendiente)}
                    </span>
                    <span className="cxc-chip">
                      <span
                        aria-hidden="true"
                        className={`cxc-punto ${CLASE_PUNTO_PROXIMIDAD[p.proximidad]}`}
                      />
                      {ETIQUETA_PROXIMIDAD[p.proximidad]}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </aside>
  );
}

