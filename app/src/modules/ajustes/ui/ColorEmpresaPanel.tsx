"use client";

/**
 * Ajustes S3 — "Color de la empresa" + "Zonas de la empresa".
 *
 * Rendered ONLY for admins by the server page branch (zero markup for
 * non-admins), and every action re-checks the admin role server-side (RLS is
 * the second wall). The required contract lives here: HEX input + suggestions,
 * Guardar color calling guardarColorEmpresa, the server-computed pair readout
 * (Contraste verificado badge / warning), zone overrides inside <details>, and
 * Restaurar valor predeterminado. The live tones/suggestions are chrome only —
 * the server is the sole source of the saved canonical pair.
 */

import { useRouter } from "next/navigation";
import { useRef, useState, type CSSProperties } from "react";
import { esHexValido, normalizarHex } from "../domain/personalizacion";
import {
  ACENTO_PREDETERMINADO_HEX,
  resumenAcentoGuardado,
  resumenAcentoPredeterminado,
  type ResumenAcento,
} from "../domain/variables-css";
import type { PersonalizacionEmpresaDto } from "../http/shared";
import { guardarColorEmpresa, restaurarColorEmpresa } from "../http/actions";
import { useAnuncioAjustes } from "./AjustesAlertas";

type EstadoGuardado = "idle" | "guardando" | "guardado" | "error";

const SUGERENCIAS = [
  { hex: "#2E7D32", fg: "#FFFFFF" },
  { hex: "#1A6FB5", fg: "#FFFFFF" },
  { hex: "#B53A2E", fg: "#FFFFFF" },
  { hex: "#7A4FA3", fg: "#FFFFFF" },
  { hex: "#0F766E", fg: "#FFFFFF" },
] as const;

const TONOS: readonly { readonly mezcla: number; readonly contraTinta: boolean }[] = [
  { mezcla: 12, contraTinta: false },
  { mezcla: 24, contraTinta: false },
  { mezcla: 40, contraTinta: false },
  { mezcla: 65, contraTinta: false },
  { mezcla: 100, contraTinta: false },
  { mezcla: 82, contraTinta: true },
  { mezcla: 66, contraTinta: true },
  { mezcla: 50, contraTinta: true },
];

function colorSeguro(valor: string): string | null {
  return esHexValido(valor) ? (normalizarHex(valor) ?? null) : null;
}

export function ColorEmpresaPanel({
  inicial,
}: {
  readonly inicial: PersonalizacionEmpresaDto | null;
}) {
  const router = useRouter();
  const anunciar = useAnuncioAjustes();
  const [accentHex, setAccentHex] = useState(
    inicial?.accentHex ?? ACENTO_PREDETERMINADO_HEX,
  );
  const [zonaHeaderHex, setZonaHeaderHex] = useState(inicial?.zonaHeaderHex ?? "");
  const [zonaBodyHex, setZonaBodyHex] = useState(inicial?.zonaBodyHex ?? "");
  const [version, setVersion] = useState<number | null>(inicial?.version ?? null);
  const [resumen, setResumen] = useState<ResumenAcento>(() =>
    resumenAcentoGuardado(inicial),
  );
  const [ajustado, setAjustado] = useState(false);
  const [estado, setEstado] = useState<EstadoGuardado>("idle");
  const enviandoRef = useRef(false);

  const guardando = estado === "guardando";
  const muestra = colorSeguro(accentHex) ?? resumen.accentHex;
  const tonoBase = colorSeguro(accentHex);

  async function guardarColor(): Promise<void> {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEstado("guardando");
    anunciar("Guardando…");
    try {
      const resultado = await guardarColorEmpresa({
        accentHex,
        zonaHeaderHex: zonaHeaderHex.trim() === "" ? null : zonaHeaderHex,
        zonaBodyHex: zonaBodyHex.trim() === "" ? null : zonaBodyHex,
        version,
      });
      if (!resultado.ok) {
        setEstado("error");
        anunciar(resultado.error.message, "error");
        return;
      }
      const p = resultado.data.personalizacion;
      setAccentHex(p.accentHex);
      setZonaHeaderHex(p.zonaHeaderHex ?? "");
      setZonaBodyHex(p.zonaBodyHex ?? "");
      setVersion(p.version);
      setResumen(resumenAcentoGuardado(p));
      setAjustado(resultado.data.ajustado);
      setEstado("guardado");
      anunciar("Guardado");
      router.refresh();
    } catch {
      setEstado("error");
      anunciar("No se pudo guardar el color. Intente de nuevo.", "error");
    } finally {
      enviandoRef.current = false;
    }
  }

  async function restaurar(): Promise<void> {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEstado("guardando");
    anunciar("Guardando…");
    try {
      const resultado = await restaurarColorEmpresa();
      if (!resultado.ok) {
        setEstado("error");
        anunciar(resultado.error.message, "error");
        return;
      }
      setAccentHex(ACENTO_PREDETERMINADO_HEX);
      setZonaHeaderHex("");
      setZonaBodyHex("");
      setVersion(resultado.data.version);
      setResumen(resumenAcentoPredeterminado());
      setAjustado(false);
      setEstado("guardado");
      anunciar("Guardado");
      router.refresh();
    } catch {
      setEstado("error");
      anunciar("No se pudo restaurar el color predeterminado. Intente de nuevo.", "error");
    } finally {
      enviandoRef.current = false;
    }
  }

  const estiloMuestra = { background: muestra } as CSSProperties;
  const estiloTextoFg = {
    background: resumen.accentHex,
    color: resumen.accentFgHex,
  } as CSSProperties;

  return (
    <>
      <section
        aria-labelledby="titulo-color"
        className="mt-3 rounded-md border border-line bg-surface px-4 py-3"
      >
        <div className="mb-2 flex flex-wrap items-center gap-2.5">
          <h2 id="titulo-color" className="text-[15px] font-bold text-ink">
            Color de la empresa
          </h2>
          <span className="inline-flex items-center rounded-md border border-line bg-surface-muted px-2 py-0.5 text-xs font-semibold text-ink-muted">
            Solo administradores
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2.5">
            {estado !== "idle" && (
              <span
                aria-hidden="true"
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11.5px] font-semibold ${
                  estado === "guardado"
                    ? "border-success-fg/35 bg-success-bg text-success-fg"
                    : estado === "error"
                      ? "border-warn/45 bg-warn-bg text-warn"
                      : "border-line bg-surface-muted text-ink-muted"
                }`}
              >
                {estado === "guardando"
                  ? "Guardando…"
                  : estado === "guardado"
                    ? "Guardado"
                    : "No se pudo guardar"}
              </span>
            )}
            <button
              type="button"
              onClick={() => void guardarColor()}
              disabled={guardando}
              aria-busy={guardando}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-accent bg-accent px-4 text-sm font-bold text-accent-fg transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-progress"
            >
              Guardar color
            </button>
          </div>
        </div>
        <p className="mb-2 text-xs text-ink-muted">
          Elige el color de marca de la empresa: botones, enlace activo, anillo de foco y
          acentos para todas las sucursales. El servidor acepta solo hex válidos.
        </p>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="min-w-0">
            <div className="mb-2.5 flex flex-wrap items-end gap-3">
              <span
                aria-hidden="true"
                style={estiloMuestra}
                className="h-14 w-14 shrink-0 rounded-md border border-line"
              />
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="color-hex"
                  className="text-xs font-semibold text-ink-muted"
                >
                  Código HEX
                </label>
                <input
                  id="color-hex"
                  name="color-marca"
                  type="text"
                  value={accentHex}
                  onChange={(event) => setAccentHex(event.target.value)}
                  maxLength={7}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-h-11 w-32 rounded-md border border-line bg-surface px-3 text-sm font-semibold tracking-wide text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
              </div>
            </div>

            <p id="etiqueta-sugerencias" className="mb-1.5 text-xs font-semibold text-ink-muted">
              Colores sugeridos
            </p>
            <div
              role="group"
              aria-labelledby="etiqueta-sugerencias"
              className="mb-1.5 flex flex-wrap gap-2"
            >
              {SUGERENCIAS.map((sugerencia) => (
                <button
                  key={sugerencia.hex}
                  type="button"
                  onClick={() => setAccentHex(sugerencia.hex)}
                  aria-label={`Usar ${sugerencia.hex}`}
                  style={{ background: sugerencia.hex, color: sugerencia.fg }}
                  className="inline-flex min-h-11 items-center justify-center rounded-md px-3 text-[13px] font-bold tabular-nums hover:outline-2 hover:outline-offset-2 hover:outline-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {sugerencia.hex}
                </button>
              ))}
            </div>
            <p className="mb-2.5 text-[11.5px] text-ink-muted">
              En oscuro el servidor deriva la variante ajustada (accentOscuroHex) cuando hace
              falta para cumplir el contraste.
            </p>

            <p id="etiqueta-tonos" className="mb-1.5 text-xs font-semibold text-ink-muted">
              Tonos derivados del color elegido
            </p>
            <ol
              aria-labelledby="etiqueta-tonos"
              className="m-0 grid list-none grid-cols-8 gap-1.5 p-0"
            >
              {TONOS.map((tono, indice) => (
                <li key={indice} className="flex flex-col gap-1">
                  <span
                    aria-hidden="true"
                    style={{
                      background:
                        tonoBase === null
                          ? "var(--accent)"
                          : `color-mix(in srgb, ${tonoBase} ${tono.mezcla}%, ${
                              tono.contraTinta
                                ? "var(--ink)"
                                : "var(--surface)"
                            })`,
                    }}
                    className="h-6 rounded border border-line"
                  />
                  <span className="text-[11.5px] text-ink-muted tabular-nums">
                    {(indice + 1) * 100}
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <aside
            aria-label="Par de acento y contraste"
            className="rounded-md border border-line bg-surface-muted p-3"
          >
            <p className="mb-1.5 flex flex-wrap items-center gap-2 text-[13px] text-ink">
              <span className="text-xs font-semibold text-ink-muted">
                Texto sobre el color
              </span>
              <strong className="text-sm font-bold text-ink">
                {resumen.accentFgHex === "#FFFFFF" ? "blanco" : "tinta"}
              </strong>
              <span
                aria-hidden="true"
                style={estiloTextoFg}
                className="inline-flex min-h-[26px] items-center rounded-md px-2 text-xs font-bold"
              >
                Texto
              </span>
            </p>
            <p className="mb-2 flex flex-col gap-0.5 text-xs text-ink-muted">
              <span>
                Sobre el color:{" "}
                <strong className="font-bold text-ink tabular-nums">
                  {resumen.contrasteConFg.toFixed(2)}:1
                </strong>
              </span>
              <span>
                Sobre el fondo:{" "}
                <strong className="font-bold text-ink tabular-nums">
                  {resumen.contrasteConFondo.toFixed(2)}:1
                </strong>
              </span>
            </p>
            {resumen.contrasteVerificado ? (
              <p className="inline-flex items-center gap-1.5 rounded-md border border-success-fg/35 bg-success-bg px-2 py-1 text-xs font-semibold text-success-fg">
                <span aria-hidden="true">✓</span>
                Contraste verificado
              </p>
            ) : (
              <p className="inline-flex items-center gap-1.5 rounded-md border border-warn/45 bg-warn-bg px-2 py-1 text-xs font-semibold text-warn">
                <span aria-hidden="true">!</span>
                Contraste insuficiente
              </p>
            )}
            {ajustado && (
              <p className="mt-1.5 text-xs text-ink-muted">
                El servidor ajustó el acento para garantizar el contraste.
              </p>
            )}
            <button
              type="button"
              onClick={() => void restaurar()}
              disabled={guardando}
              aria-busy={guardando}
              className="mt-2.5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-link/40 bg-surface px-3 text-[13px] font-semibold text-link hover:bg-link/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-progress"
            >
              Restaurar valor predeterminado
            </button>
            <p className="mt-1.5 text-xs text-ink-muted">
              Vuelve a {ACENTO_PREDETERMINADO_HEX} con texto blanco.
            </p>
          </aside>
        </div>
      </section>

      <details className="mt-3 rounded-md border border-line bg-surface">
        <summary className="flex min-h-[46px] cursor-pointer list-none items-center gap-2.5 rounded-md px-4 py-2 text-sm font-bold text-ink hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          <span aria-hidden="true" className="text-ink-muted">
            ▸
          </span>
          <span className="inline text-sm font-bold text-ink">Zonas de la empresa</span>
          <span className="text-xs font-normal text-ink-muted">
            Opcional. Cambia el encabezado o el cuerpo sin tocar el resto.
          </span>
        </summary>
        <div className="border-t border-dotted border-line px-4 pb-3 pt-1">
          <ul className="mt-3 grid list-none gap-2 p-0">
            <li className="grid grid-cols-[24px_minmax(0,1fr)_minmax(120px,220px)] items-center gap-3">
              <span
                aria-hidden="true"
                className="h-6 w-6 rounded border border-line"
                style={{ background: "var(--zone-header)" }}
              />
              <label htmlFor="zona-encabezado" className="text-[13px] font-semibold text-ink">
                Zona del encabezado
              </label>
              <input
                id="zona-encabezado"
                name="zona-encabezado"
                type="text"
                value={zonaHeaderHex}
                onChange={(event) => setZonaHeaderHex(event.target.value)}
                placeholder="#E8F5E9"
                maxLength={7}
                autoComplete="off"
                spellCheck={false}
                className="min-h-10 w-full rounded-md border border-line bg-surface px-2.5 text-[13px] text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </li>
            <li className="grid grid-cols-[24px_minmax(0,1fr)_minmax(120px,220px)] items-center gap-3">
              <span
                aria-hidden="true"
                className="h-6 w-6 rounded border border-line"
                style={{ background: "var(--zone-body)" }}
              />
              <label htmlFor="zona-cuerpo" className="text-[13px] font-semibold text-ink">
                Zona del cuerpo
              </label>
              <input
                id="zona-cuerpo"
                name="zona-cuerpo"
                type="text"
                value={zonaBodyHex}
                onChange={(event) => setZonaBodyHex(event.target.value)}
                placeholder="#F2F2F2"
                maxLength={7}
                autoComplete="off"
                spellCheck={false}
                className="min-h-10 w-full rounded-md border border-line bg-surface px-2.5 text-[13px] text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </li>
          </ul>
          <p className="mt-2.5 text-xs text-ink-muted">
            Predeterminado significa dejar el gancho sin definir (transparent). Escribe un HEX
            solo si quieres pintar esa zona; el servidor valida el contraste del registro claro
            y deriva el equivalente oscuro.
          </p>
        </div>
      </details>
    </>
  );
}
