import { type ReactNode } from "react";
import type { ResumenTableroCxc } from "@/modules/cobros/application/consultar-saldo-cxc";
import { formatearMonto } from "@/shared/ui/format";

/**
 * The global KPI strip (S11): Total pendiente / Facturas pendientes / En mora,
 * read straight from the server aggregate — the board never sums money here.
 * Rendered "tipografía pura" (owner 2026-12-17, artboard 02): inline data
 * columns with dotted left separators, no cards; the total pendiente is the
 * hero figure (34px), the rest 26px, everything tabular and nowrap.
 */
export function ResumenTablero({ resumen }: { readonly resumen: ResumenTableroCxc }) {
  return (
    <section
      aria-label="Resumen de cuentas por cobrar"
      className="flex flex-wrap gap-x-6 gap-y-2 text-sm"
    >
      <DatoKpi
        etiqueta="Total pendiente"
        valor={formatearMonto(resumen.totalPendiente)}
        testId="cxc-kpi-total-pendiente"
        hero
      />
      <DatoKpi
        etiqueta="Facturas pendientes"
        valor={String(resumen.facturasPendientes)}
        testId="cxc-kpi-facturas-pendientes"
      />
      <DatoKpi
        etiqueta="En mora"
        valor={String(resumen.enMora)}
        detalle={
          <>
            <strong className="font-semibold text-danger">
              {formatearMonto(resumen.saldoEnMora)}
            </strong>{" "}
            vencido
          </>
        }
        testId="cxc-kpi-en-mora"
        peligro
      />
    </section>
  );
}

function DatoKpi({
  etiqueta,
  valor,
  detalle,
  testId,
  peligro = false,
  hero = false,
}: {
  readonly etiqueta: string;
  readonly valor: string;
  readonly detalle?: ReactNode;
  readonly testId: string;
  readonly peligro?: boolean;
  readonly hero?: boolean;
}) {
  return (
    <div className="border-l border-dotted border-ink-muted pl-8">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{etiqueta}</p>
      <p
        data-testid={testId}
        className={`mt-1 whitespace-nowrap leading-tight font-bold tabular-nums ${
          hero ? "text-[34px]" : "text-[26px]"
        } ${peligro ? "text-danger" : "text-ink"}`}
      >
        {valor}
      </p>
      {detalle !== undefined && <p className="text-[13px] text-ink-muted">{detalle}</p>}
    </div>
  );
}

