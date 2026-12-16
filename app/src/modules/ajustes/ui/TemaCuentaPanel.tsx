"use client";

/**
 * Ajustes S2 — "Tu cuenta" (visible to EVERY role).
 *
 * Username + role as labeled values (never the synthetic email, ADR-014) and
 * the per-user Claro/Oscuro segmented control. Saving calls the Server Action
 * (which persists PREFERENCIA_USUARIO and sets the sf-tema cookie), waits for
 * the server verdict, announces through the shared screen-level alert region,
 * and refreshes the server layout so the .dark class lands without FOUC.
 */

import { useRouter } from "next/navigation";
import { useRef, useState, type CSSProperties } from "react";
import {
  TEMAS,
  TOKENS_CLAROS,
  TOKENS_OSCUROS,
  type Tema,
} from "../domain/tema";
import { guardarTemaUsuario } from "../http/actions";
import { useAnuncioAjustes } from "./AjustesAlertas";

type EstadoGuardado = "idle" | "guardando" | "guardado" | "error";

const ETIQUETA_TEMA: Record<Tema, string> = { CLARO: "Claro", OSCURO: "Oscuro" };

function estiloTokens(tokens: Readonly<Record<string, string>>): CSSProperties {
  return { ...tokens } as unknown as CSSProperties;
}

function IconoTema({ tema }: { readonly tema: Tema }) {
  const trazo = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (tema === "CLARO") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-4 w-4 shrink-0" {...trazo}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-4 w-4 shrink-0" {...trazo}>
      <path d="M20 14.5A8.5 8.5 0 019.5 4a8.5 8.5 0 1010.5 10.5z" />
    </svg>
  );
}

export function TemaCuentaPanel({
  nombreUsuario,
  rol,
  temaInicial,
  empresaNombre,
  sucursalNombre,
}: {
  readonly nombreUsuario: string;
  readonly rol: string;
  readonly temaInicial: Tema;
  readonly empresaNombre: string;
  readonly sucursalNombre: string;
}) {
  const router = useRouter();
  const anunciar = useAnuncioAjustes();
  const [temaSeleccionado, setTemaSeleccionado] = useState<Tema>(temaInicial);
  const [estado, setEstado] = useState<EstadoGuardado>("idle");
  const enviandoRef = useRef(false);

  async function guardarTema(): Promise<void> {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEstado("guardando");
    anunciar("Guardando…");
    try {
      const resultado = await guardarTemaUsuario(temaSeleccionado);
      if (!resultado.ok) {
        setEstado("error");
        anunciar(resultado.error.message, "error");
        return;
      }
      setEstado("guardado");
      anunciar("Guardado");
      router.refresh();
    } catch {
      setEstado("error");
      anunciar("No se pudo guardar el tema. Intente de nuevo.", "error");
    } finally {
      enviandoRef.current = false;
    }
  }

  const guardando = estado === "guardando";
  const tokensPreview = temaSeleccionado === "OSCURO" ? TOKENS_OSCUROS : TOKENS_CLAROS;

  return (
    <section
      aria-labelledby="titulo-cuenta"
      className="rounded-md border border-line bg-surface px-4 py-3"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2.5">
        <h2 id="titulo-cuenta" className="text-[15px] font-bold text-ink">
          Tu cuenta
        </h2>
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
            onClick={() => void guardarTema()}
            disabled={guardando}
            aria-busy={guardando}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-accent bg-accent px-4 text-sm font-bold text-accent-fg transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-progress"
          >
            Guardar tema
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <dl className="mb-3 flex flex-wrap">
            <div className="border-l border-dotted border-line px-4 first:border-l-0 first:pl-0">
              <dt className="text-xs font-semibold text-ink-muted">Usuario</dt>
              <dd className="mt-0.5 text-[15px] font-semibold text-ink">{nombreUsuario}</dd>
            </div>
            <div className="border-l border-dotted border-line px-4">
              <dt className="text-xs font-semibold text-ink-muted">Rol</dt>
              <dd className="mt-0.5">
                <span className="inline-flex items-center rounded-md border border-line bg-surface-muted px-2 py-0.5 text-xs font-semibold text-ink-muted">
                  {rol}
                </span>
              </dd>
            </div>
          </dl>

          <p id="etiqueta-tema" className="mb-1 text-xs font-semibold text-ink-muted">
            Tema de la página
          </p>
          <div
            role="radiogroup"
            aria-labelledby="etiqueta-tema"
            className="flex flex-wrap gap-2"
          >
            {TEMAS.map((tema) => {
              const id = `tema-${tema.toLowerCase()}`;
              const activo = temaSeleccionado === tema;
              return (
                <div key={tema} className="contents">
                  <input
                    className="peer sr-only"
                    type="radio"
                    name="tema"
                    id={id}
                    value={tema}
                    checked={activo}
                    disabled={guardando}
                    onChange={() => setTemaSeleccionado(tema)}
                  />
                  <label
                    htmlFor={id}
                    className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-muted peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${
                      activo
                        ? "border-accent bg-accent/10 font-bold shadow-[inset_0_0_0_1px_var(--accent)]"
                        : "border-line bg-surface"
                    }`}
                  >
                    <IconoTema tema={tema} />
                    {ETIQUETA_TEMA[tema]}
                  </label>
                </div>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-ink-muted">
            Preferencia por usuario: el tema elegido afecta solo a tu cuenta.
          </p>
        </div>

        <figure
          aria-label="Vista previa del tema elegido"
          style={estiloTokens(tokensPreview)}
          className="m-0 overflow-hidden rounded-md border border-line bg-surface text-ink"
        >
          <figcaption className="border-b border-line bg-surface-muted px-3 py-1.5 text-xs font-semibold text-ink-muted">
            Vista previa
          </figcaption>
          <div className="flex items-center gap-2 border-b border-line px-3 py-1.5">
            <span className="truncate text-xs font-semibold text-ink">{empresaNombre}</span>
            <span className="shrink-0 border-l-2 border-line pl-2 text-[11px] text-ink-muted">
              {sucursalNombre}
            </span>
          </div>
          <div className="px-3 py-2.5">
            <p className="text-[11.5px] font-semibold text-ink-muted">Total por cobrar</p>
            <p className="font-serif text-xl text-ink tabular-nums">RD$ 12,345.67</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success-fg" />
                Al día
              </span>
              <span className="font-serif text-[13px] text-accent underline underline-offset-2">
                FAC-0004136
              </span>
              <span className="inline-flex min-h-8 items-center rounded-md bg-accent px-2.5 text-xs font-bold text-accent-fg">
                Registrar cobro
              </span>
            </div>
          </div>
        </figure>
      </div>
    </section>
  );
}
