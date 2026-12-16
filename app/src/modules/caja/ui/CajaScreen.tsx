/**
 * `/caja` screen (S7): wireframe 06a "Cierre diario de caja" + 06b "Resumen del día".
 *
 * A THIN projection of the two DTOs the server page hands it. It computes NOTHING: the use cases
 * own the SD day, the aggregates and the decimal math, the actions own the role gate, and the
 * helpers in `caja-formato` own the display. That is why there is no date control anywhere — the
 * close is always TODAY in America/Santo_Domingo (S1), the date arrives already resolved.
 *
 * The two boards are rendered as SEPARATE sections (S2: never mixed), with a "Ver cierre de caja"
 * anchor leading the summary back to the close. SERVER component by default (AGENTS.md): this projection
 * has no hooks, no handlers and no browser APIs — no "use client", zero JS shipped for this view
 * (gga adjudication 2026-11-20; the board-06 spec's original "client island" wording was an
 * implementation choice, not an owner exception).
 *
 * Deliberate non-affordances from the owner's decisions:
 *  - "Cerrar caja" is DISABLED with a visible "Próximamente" hint (S3). The ERD eliminated
 *    CIERRE_CAJA: the close is a derived report and the physical count stays external, so there is
 *    no persistence to build here.
 *  - "Exportar PDF" is a plain LINK to the route handler (S4). A link degrades honestly until that
 *    route ships, and it stays keyboard-navigable and server-authoritative.
 *
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4, T4 PR #5): the two boards use a role-based
 * panel hierarchy mirroring the reportes vocabulary (module-local constants): the close (table
 * + corte) is the muted result sheet with inner-surface KPI tiles, the compact sales/cost/margin
 * rollup is the raised summary panel, every figure is tabular, and the back-to-close link is
 * plain text without an appended arrow.
 */

import Link from "next/link";
import type { CierreDiarioDto, ResumenDiaDto } from "../http/shared";
import {
  ANCLA_CIERRE,
  CAJA_TESTID,
  FORMULA_CORTE,
  HINT_PROXIMAMENTE,
  RUTA_CIERRE_PDF,
  TEXTO_NOTA_CIERRE,
  esMontoNegativo,
  etiquetaMetodo,
  formatearMargen,
  formatearMontoConSigno,
  testIdMetodo,
} from "./caja-formato";
import { formatearFechaSD, formatearMonto } from "@/shared/ui/format";
import {
  CLASE_TABLA,
  CLASE_TABLA_CABECERA,
  CLASE_TABLA_CONTENEDOR,
  CLASE_TABLA_TD,
  CLASE_TABLA_TD_R,
  CLASE_TABLA_TH,
  CLASE_TABLA_TH_R,
  CLASE_TABLA_TR,
} from "@/components/ui/table-classes";

/** 06a result board (table + corte): muted sheet so the inner table and tiles step forward. */
const CLASE_SECCION_CIERRE = "rounded-md border border-line bg-surface-muted p-5";
/** 06b compact rollup: raised summary panel, distinct from the close result sheet. */
const CLASE_SECCION_RESUMEN = "rounded-md border border-line bg-surface-raised p-4";
/** Nested KPI tile inside either panel (inner surface step, no shadow). */
const CLASE_KPI_TILE = "rounded-md border border-line bg-surface p-4";
const CLASE_TITULO = "text-lg font-semibold text-ink";
const CLASE_SUBTITULO = "text-sm text-ink-muted";
const CLASE_KPI_TITULO = "text-sm font-medium text-ink-muted";
const CLASE_KPI_VALOR = "mt-1 text-2xl font-semibold tabular-nums text-ink";
/** Negative Diferencia (JD-A round 1 HIGH): a dedicated constant WITHOUT
 *  text-ink — both are single-class colour utilities on the same element and
 *  text-ink wins in the compiled CSS, so appending text-danger to a string
 *  containing text-ink rendered the value in ink, not danger. Derived from
 *  the base so future edits cannot drift (JD-A round 2 N4). */
const CLASE_KPI_VALOR_NEGATIVO = CLASE_KPI_VALOR.replace("text-ink", "text-danger");
const CLASE_CELDA = CLASE_TABLA_TD;
const CLASE_CELDA_NUM = CLASE_TABLA_TD_R;

/** One KPI card. */
function Kpi({
  titulo,
  valor,
  testid,
  claseValor,
}: {
  readonly titulo: string;
  readonly valor: string;
  readonly testid: string;
  readonly claseValor?: string;
}) {
  return (
    <div className={CLASE_KPI_TILE}>
      <p className={CLASE_KPI_TITULO}>{titulo}</p>
      <p data-testid={testid} className={claseValor ?? CLASE_KPI_VALOR}>
        {valor}
      </p>
    </div>
  );
}

/** One formula term in the corte panel (label + Decimal figure). */
function TerminoCorte({
  etiqueta,
  valor,
  testid,
}: {
  readonly etiqueta: string;
  readonly valor: string;
  readonly testid: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-1 last:border-b-0">
      <span className="text-sm text-ink-muted">{etiqueta}</span>
      <span
        data-testid={testid}
        className="text-sm font-medium tabular-nums text-ink"
      >
        {valor}
      </span>
    </div>
  );
}

export function CajaScreen({
  cierre,
  resumen,
  alcanceNombre,
}: {
  readonly cierre: CierreDiarioDto;
  readonly resumen: ResumenDiaDto;
  /** The read-only scope the figures cover, already resolved by the page (branch or company-wide). */
  readonly alcanceNombre: string;
}) {
  const diferencia = formatearMontoConSigno(cierre.diferencia);
  const claseDiferencia = esMontoNegativo(cierre.diferencia)
    ? CLASE_KPI_VALOR_NEGATIVO
    : CLASE_KPI_VALOR;
  // The money COUNTED this day: the use case's `totalCobrado`, never a figure re-derived here.
  const cobrosTotal = formatearMonto(cierre.totalCobrado);

  return (
    <div className="flex flex-col gap-8">
      {/* 06a — Cierre diario de caja (S1) */}
      <section
        id={ANCLA_CIERRE}
        data-testid={CAJA_TESTID.cierre}
        aria-labelledby="caja-cierre-titulo"
        className={CLASE_SECCION_CIERRE}
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 id="caja-cierre-titulo" className={CLASE_TITULO}>
              Cierre diario de caja
            </h2>
            <p className={CLASE_SUBTITULO}>
              <span data-testid={CAJA_TESTID.fecha}>
                {formatearFechaSD(cierre.fechaSD)}
              </span>{" "}
              (America/Santo_Domingo)
            </p>
          </div>
          {/* Read-only tenant scope: the day is the session's empresa + sucursal, never a filter. */}
          <p data-testid={CAJA_TESTID.tenant} className={CLASE_SUBTITULO}>
            {alcanceNombre}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi
            titulo="Total facturado"
            valor={formatearMonto(cierre.totalFacturado)}
            testid={CAJA_TESTID.kpiTotalFacturado}
          />
          <Kpi
            titulo="Total cobrado"
            valor={formatearMonto(cierre.totalCobrado)}
            testid={CAJA_TESTID.kpiTotalCobrado}
          />
          <Kpi
            titulo="Efectivo esperado"
            valor={formatearMontoConSigno(cierre.efectivoEsperado)}
            testid={CAJA_TESTID.kpiEfectivoEsperado}
          />
          <Kpi
            titulo="Diferencia"
            valor={diferencia}
            testid={CAJA_TESTID.kpiDiferencia}
            claseValor={claseDiferencia}
          />
        </div>

        <p className="mt-4 text-xs text-ink-muted">{TEXTO_NOTA_CIERRE}</p>

        <div className={`mt-6 ${CLASE_TABLA_CONTENEDOR}`}>
          <table
            data-testid={CAJA_TESTID.tablaMetodos}
            className={CLASE_TABLA}
          >
            <thead className={CLASE_TABLA_CABECERA}>
              <tr>
                <th scope="col" className={CLASE_TABLA_TH}>Método</th>
                <th scope="col" className={CLASE_TABLA_TH_R}>Ventas</th>
                <th scope="col" className={CLASE_TABLA_TH_R}>Cobros</th>
                <th scope="col" className={CLASE_TABLA_TH_R}>Total</th>
              </tr>
            </thead>
            <tbody>
              {cierre.metodos.map((fila) => (
                <tr
                  key={fila.metodo}
                  data-testid={testIdMetodo(fila.metodo)}
                  className={CLASE_TABLA_TR}
                >
                  <td className={CLASE_CELDA}>{etiquetaMetodo(fila.metodo)}</td>
                  {/* No per-method sales source in the schema (S6): the column stays honest. */}
                  <td className={CLASE_CELDA_NUM}>—</td>
                  <td className={CLASE_CELDA_NUM}>{formatearMonto(fila.cobros)}</td>
                  <td className={CLASE_CELDA_NUM}>{formatearMonto(fila.cobros)}</td>
                </tr>
              ))}
              <tr
                data-testid={CAJA_TESTID.totalFila}
                className={`${CLASE_TABLA_TR} font-medium`}
              >
                <td className={CLASE_CELDA}>Total</td>
                <td className={CLASE_CELDA_NUM}>{formatearMonto(cierre.totalFacturado)}</td>
                <td className={CLASE_CELDA_NUM}>{cobrosTotal}</td>
                <td className={CLASE_CELDA_NUM}>{cobrosTotal}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div
          data-testid={CAJA_TESTID.corte}
          className="mt-6 rounded-md border border-line bg-surface p-4"
        >
          <h3 className="text-sm font-semibold text-ink">
            Corte de caja
          </h3>
          <p className="mb-3 mt-1 text-xs text-ink-muted">{FORMULA_CORTE}</p>
          <TerminoCorte
            etiqueta="Cobros"
            valor={formatearMonto(cierre.corte.cobros)}
            testid={CAJA_TESTID.corteCobros}
          />
          <TerminoCorte
            etiqueta="Devoluciones"
            valor={formatearMonto(cierre.corte.devoluciones)}
            testid={CAJA_TESTID.corteDevoluciones}
          />
          <TerminoCorte
            etiqueta="Esperado"
            valor={formatearMontoConSigno(cierre.efectivoEsperado)}
            testid={CAJA_TESTID.corteEsperado}
          />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {/* S3: disabled on purpose — the close is a derived report, not a stored state. */}
          <button
            type="button"
            disabled
            aria-describedby="caja-cerrar-hint"
            className="min-h-11 rounded-md border border-line bg-surface-muted px-4 py-2 text-sm font-medium text-ink disabled:opacity-40"
          >
            Cerrar caja
          </button>
          <span
            id="caja-cerrar-hint"
            data-testid={CAJA_TESTID.cerrarHint}
            className="text-xs text-ink-muted"
          >
            {HINT_PROXIMAMENTE}
          </span>
          <Link
            href={RUTA_CIERRE_PDF}
            // A route handler, not a page: Next's viewport prefetch would fire a hanging `_rsc`
            // request at the PDF generator on every page view.
            prefetch={false}
            className="rounded-md border border-line px-4 py-2 text-sm font-medium text-ink"
          >
            Exportar PDF
          </Link>
        </div>
      </section>

      {/* 06b — Resumen del día (S2), kept separate from the close */}
      <section
        data-testid={CAJA_TESTID.resumen}
        aria-labelledby="caja-resumen-titulo"
        className={CLASE_SECCION_RESUMEN}
      >
        <h2 id="caja-resumen-titulo" className={CLASE_TITULO}>
          Resumen del día — Ventas, costo y margen bruto
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi
            titulo="Ventas del día"
            valor={formatearMonto(resumen.ventas)}
            testid={CAJA_TESTID.resumenVentas}
          />
          <Kpi
            titulo="Costo de lo vendido"
            valor={formatearMonto(resumen.costoVendido)}
            testid={CAJA_TESTID.resumenCosto}
          />
          <Kpi
            titulo="Margen bruto"
            valor={formatearMontoConSigno(resumen.margenBruto)}
            testid={CAJA_TESTID.resumenMargen}
          />
          <Kpi
            titulo="Margen %"
            valor={formatearMargen(resumen.margenPorcentaje)}
            testid={CAJA_TESTID.resumenMargenPct}
          />
        </div>
        <p className="mt-4">
          <Link href={`#${ANCLA_CIERRE}`} className="text-sm font-medium text-link">
            Ver cierre de caja
          </Link>
        </p>
      </section>
    </div>
  );
}
