/**
 * Reportes UI — the SELECTOR-FIRST shell control (EXP-5, decision 2.5.3).
 *
 * The `/reportes` screen MUST list the available reports BEFORE offering any export, so this
 * client island is a navigation-only affordance: choosing a report (and optionally a preset
 * period / branch) pushes the new selection onto the URL, which re-runs the SERVER page's
 * deep-link fetch with fresh `searchParams`. It holds NO data and issues NO query — the
 * single source of truth stays on the server (the same shape `./url` reads back), mirroring
 * `auditoria/ui/AuditFilters`. The submit control is disabled while a navigation transition
 * is in flight (the "disabled while busy" rule). Every panel is role-gated SERVER-SIDE in
 * the action; this selector renders the catalog only.
 */

"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import {
  CATALOGO_REPORTES,
  categoriaDeReporte,
  type CategoriaReporteId,
  type ReporteId,
} from "../domain/catalogo";
import { PRESETS_PERIODICO, type PresetPeriodico } from "../domain/reporte-filtro";
import { categoriasVisibles } from "../domain/roles";
import { DESCRIPCION_REPORTE, ETIQUETA_FAMILIA } from "./format";
import { construirHref, type SeleccionReporte } from "./url";
import { CLASE_PANEL_CONTROL, CLASE_SEPARADOR_ETIQUETA } from "./estilos";

const ETIQUETA_PRESET: Record<PresetPeriodico, string> = {
  HOY: "Hoy",
  SEMANA: "Esta semana",
  MES: "Este mes",
  ANIO: "Este año",
};

/** `null` is the "Todos" chip: every report the roles can read. */
type CategoriaActiva = CategoriaReporteId | null;

export function ReportSelector({
  seleccionInicial,
  rolesUsuario,
}: {
  readonly seleccionInicial: SeleccionReporte;
  readonly rolesUsuario: readonly string[];
}) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const [reporte, setReporte] = useState<ReporteId>(seleccionInicial.reporte);
  const [preset, setPreset] = useState<string>(seleccionInicial.filtro.preset ?? "");

  const categorias = categoriasVisibles(rolesUsuario);
  const [categoria, setCategoria] = useState<CategoriaActiva>(() => {
    const propia = categoriaDeReporte(seleccionInicial.reporte);
    return propia !== undefined && categorias.some((c) => c.id === propia.id) ? propia.id : null;
  });

  const categoriaActual = categorias.find((c) => c.id === categoria);
  const idsVisibles: readonly ReporteId[] =
    categoriaActual !== undefined ? categoriaActual.ids : categorias.flatMap((c) => c.ids);
  const actual = CATALOGO_REPORTES.find((e) => e.id === reporte);

  function navegar(nuevoReporte: ReporteId, nuevoPreset: string): void {
    const seleccion: SeleccionReporte = {
      reporte: nuevoReporte,
      filtro: {
        ...(nuevoPreset !== "" ? { preset: nuevoPreset } : {}),
      },
    };
    iniciar(async () => {
      await router.push(construirHref(seleccion));
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {categorias.length === 0 ? (
        <p className="text-sm text-ink-muted">No hay reportes disponibles para su rol.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Categorías de reportes">
            <button
              type="button"
              aria-pressed={categoria === null}
              onClick={() => setCategoria(null)}
              className={buttonVariants({ variant: categoria === null ? "default" : "outline" })}
            >
              Todos
            </button>
            {categorias.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={categoria === c.id}
                onClick={() => setCategoria(c.id)}
                className={buttonVariants({ variant: categoria === c.id ? "default" : "outline" })}
              >
                {c.etiqueta}
              </button>
            ))}
          </div>
          <p className="text-sm text-ink-muted">
            {categoriaActual?.subtitulo ?? "Todos los reportes que puede consultar."}
          </p>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Reportes disponibles">
            {idsVisibles.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={id === reporte}
                disabled={pendiente}
                onClick={() => {
                  setReporte(id);
                  navegar(id, id === reporte ? preset : "");
                }}
                className={`${buttonVariants({
                  variant: id === reporte ? "default" : "outline",
                })} h-auto min-h-11 flex-col items-start gap-0.5 py-2 text-left whitespace-normal`}
              >
                <span>{CATALOGO_REPORTES.find((e) => e.id === id)?.etiqueta ?? id}</span>
                <span className="text-xs font-normal opacity-80">{DESCRIPCION_REPORTE[id]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {actual !== undefined && (
        <div className={CLASE_PANEL_CONTROL}>
          <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <span>{ETIQUETA_FAMILIA[actual.familia]}</span>
            <span className={`${CLASE_SEPARADOR_ETIQUETA} text-ink`}>{actual.etiqueta}</span>
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label htmlFor="rep-preset" className="text-sm font-medium text-ink">
              Período
            </label>
            <select
              id="rep-preset"
              aria-label="Período"
              value={preset}
              disabled={pendiente}
              onChange={(e) => {
                setPreset(e.target.value);
                navegar(reporte, e.target.value);
              }}
              className="rounded border border-line px-2 py-1 text-sm text-ink"
            >
              <option value="">Rango libre</option>
              {PRESETS_PERIODICO.map((pp) => (
                <option key={pp} value={pp}>
                  {ETIQUETA_PRESET[pp]}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
