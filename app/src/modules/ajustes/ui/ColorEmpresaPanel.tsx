"use client";

/**
 * Ajustes S3 — "Color de la empresa" + "Zonas de la empresa" (zonas-first
 * layout, design/color-picker-ajustes/03-zonas-first.html).
 *
 * Rendered ONLY for admins by the server page branch (zero markup for
 * non-admins), and every action re-checks the admin role server-side (RLS is
 * the second wall). The required contract lives here: an HSV color picker
 * (shade square + hue scale) writing into the kept HEX input, suggestion
 * swatches, one-click "Usar" per zone (encabezado / cuerpo / sidebar) with
 * "Quitar" clears, a sticky live preview card, Guardar color calling
 * guardarColorEmpresa, the server-computed pair readout (Contraste verificado
 * badge / warning) once saved, and Restaurar valor predeterminado.
 *
 * The live tones/contrast readout while picking are chrome only — the server
 * is the sole source of the saved canonical pair (domain/personalizacion.ts
 * owns the WCAG arithmetic; this panel reuses its pure functions).
 */

import { useRouter } from "next/navigation";
import { useRef, useState, type CSSProperties } from "react";
import { AJUSTES_CONFLICTO_VERSION } from "../domain/errores";
import { contraste, esHexValido, normalizarHex } from "../domain/personalizacion";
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

interface Hsv {
  readonly h: number; // 0..360
  readonly s: number; // 0..100
  readonly v: number; // 0..100
}

const TINTA_CLARA = "#2B2B2B";
const BLANCO = "#FFFFFF";
const SUPERFICIE = "#FFFFFF";

const SUGERENCIAS = [
  { hex: "#2E7D32", fg: "#FFFFFF" },
  { hex: "#1A6FB5", fg: "#FFFFFF" },
  { hex: "#B53A2E", fg: "#FFFFFF" },
  { hex: "#7A4FA3", fg: "#FFFFFF" },
  { hex: "#0F766E", fg: "#FFFFFF" },
] as const;

const ZONAS_UI = [
  { id: "header", nombre: "Zona del encabezado", etiqueta: "encabezado" },
  { id: "body", nombre: "Zona del cuerpo", etiqueta: "cuerpo" },
  { id: "sidebar", nombre: "Zona del sidebar", etiqueta: "sidebar" },
] as const;

type ZonaId = (typeof ZONAS_UI)[number]["id"];

function hexARgb(valor: string): [number, number, number] {
  const limpio = valor.replace("#", "");
  const expandido =
    limpio.length === 3
      ? limpio
          .split("")
          .map((c) => c + c)
          .join("")
      : limpio;
  const n = parseInt(expandido, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbAHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [r, g, b]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function hexAHsv(valor: string): Hsv {
  const [r0, g0, b0] = hexARgb(normalizarHex(valor) ?? ACENTO_PREDETERMINADO_HEX);
  const r = r0 / 255;
  const g = g0 / 255;
  const b = b0 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : (d / max) * 100, v: max * 100 };
}

function hsvAHex({ h, s, v }: Hsv): string {
  const sn = s / 100;
  const vn = v / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = vn - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  return rgbAHex(
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  );
}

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
  const inicialAccent = colorSeguro(inicial?.accentHex ?? "") ?? ACENTO_PREDETERMINADO_HEX;
  const [hsv, setHsv] = useState<Hsv>(() => hexAHsv(inicialAccent));
  const [hexText, setHexText] = useState(inicialAccent);
  const [zonaHeaderHex, setZonaHeaderHex] = useState(inicial?.zonaHeaderHex ?? "");
  const [zonaBodyHex, setZonaBodyHex] = useState(inicial?.zonaBodyHex ?? "");
  const [zonaSidebarHex, setZonaSidebarHex] = useState(inicial?.zonaSidebarHex ?? "");
  const [version, setVersion] = useState<number | null>(inicial?.version ?? null);
  const [resumen, setResumen] = useState<ResumenAcento>(() =>
    resumenAcentoGuardado(inicial),
  );
  const [tocado, setTocado] = useState(false);
  const [ajustado, setAjustado] = useState(false);
  const [estado, setEstado] = useState<EstadoGuardado>("idle");
  const enviandoRef = useRef(false);

  const guardando = estado === "guardando";
  const accentHex = hsvAHex(hsv);

  // Live contrast estimate for the picked color. Same pure WCAG functions the
  // server uses (domain is shared); the SERVER remains the authority for the
  // saved pair — the live readout is chrome until the save confirms.
  const contrasteConBlanco = contraste(accentHex, BLANCO);
  const contrasteConTinta = contraste(accentHex, TINTA_CLARA);
  const fgVivo = contrasteConBlanco >= contrasteConTinta ? BLANCO : TINTA_CLARA;
  const rFgVivo = Math.max(contrasteConBlanco, contrasteConTinta);
  const rFondoVivo = contraste(accentHex, SUPERFICIE);
  const verificadoVivo = rFgVivo >= 4.5 && rFondoVivo >= 3;

  const lectura = tocado
    ? { accentHex, accentFgHex: fgVivo, contrasteConFg: rFgVivo, contrasteConFondo: rFondoVivo, contrasteVerificado: verificadoVivo }
    : resumen;
  const fgLectura = colorSeguro(lectura.accentFgHex) ?? BLANCO;

  function tocarProximo(): void {
    setTocado(true);
  }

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
        zonaSidebarHex: zonaSidebarHex.trim() === "" ? null : zonaSidebarHex,
        version,
      });
      if (!resultado.ok) {
        setEstado("error");
        anunciar(resultado.error.message, "error");
        // Conflict rule (AGENTS.md): a version conflict reloads the server
        // state so the next Guardar carries the fresh version.
        if (resultado.error.code === AJUSTES_CONFLICTO_VERSION) router.refresh();
        return;
      }
      const p = resultado.data.personalizacion;
      const guardado = colorSeguro(p.accentHex) ?? ACENTO_PREDETERMINADO_HEX;
      setHsv(hexAHsv(guardado));
      setHexText(guardado);
      setZonaHeaderHex(p.zonaHeaderHex ?? "");
      setZonaBodyHex(p.zonaBodyHex ?? "");
      setZonaSidebarHex(p.zonaSidebarHex ?? "");
      setVersion(p.version);
      setResumen(resumenAcentoGuardado(p));
      setTocado(false);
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
        if (resultado.error.code === AJUSTES_CONFLICTO_VERSION) router.refresh();
        return;
      }
      setHsv(hexAHsv(ACENTO_PREDETERMINADO_HEX));
      setHexText(ACENTO_PREDETERMINADO_HEX);
      setZonaHeaderHex("");
      setZonaBodyHex("");
      setZonaSidebarHex("");
      setVersion(resultado.data.version);
      setResumen(resumenAcentoPredeterminado());
      setTocado(false);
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

  const estadoMuestra: CSSProperties = { background: accentHex };
  const estadoTextoFg: CSSProperties = {
    background: lectura.accentHex,
    color: fgLectura,
  };
  const estadoSv: CSSProperties = {
    background: `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, rgba(255,255,255,0)), ${hsvAHex({ h: hsv.h, s: 100, v: 100 })}`,
  };

  function aplicarZona(zona: ZonaId): void {
    tocarProximo();
    if (zona === "header") setZonaHeaderHex(accentHex);
    if (zona === "body") setZonaBodyHex(accentHex);
    if (zona === "sidebar") setZonaSidebarHex(accentHex);
  }

  function quitarZona(zona: ZonaId): void {
    tocarProximo();
    if (zona === "header") setZonaHeaderHex("");
    if (zona === "body") setZonaBodyHex("");
    if (zona === "sidebar") setZonaSidebarHex("");
  }

  const valorZona = (zona: ZonaId): string | null =>
    zona === "header"
      ? colorSeguro(zonaHeaderHex)
      : zona === "body"
        ? colorSeguro(zonaBodyHex)
        : colorSeguro(zonaSidebarHex);

  const estilosZona = (zona: ZonaId): CSSProperties => {
    const hex = valorZona(zona);
    return { background: hex ?? "var(--surface)" };
  };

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
          Elige el tono en el selector; cada zona muestra cómo quedaría y acepta el color con
          «Usar». El servidor acepta solo hex válidos.
        </p>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[250px_minmax(0,1fr)_280px]">
          {/* Selector column (artboard 03, left) */}
          <div
            role="group"
            aria-label="Selector de color"
            className="rounded-md border border-line bg-surface-muted p-3"
          >
            <h3 className="mb-2 text-[13px] font-bold text-ink">Selector</h3>
            <div
              style={estadoSv}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setColorDesdePunto(event.currentTarget, event.clientX, event.clientY);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  setColorDesdePunto(event.currentTarget, event.clientX, event.clientY);
                }
              }}
              className="relative h-[150px] touch-none rounded-md border border-line"
            >
              <button
                type="button"
                role="slider"
                aria-label="Sombra y saturación"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(hsv.s)}
                aria-valuetext={`Saturación ${Math.round(hsv.s)}%, brillo ${Math.round(hsv.v)}%`}
                onKeyDown={(event) => {
                  const paso = event.shiftKey ? 10 : 2;
                  let manejado = true;
                  if (event.key === "ArrowLeft") setHsv({ ...hsv, s: acotar(hsv.s - paso) });
                  else if (event.key === "ArrowRight") setHsv({ ...hsv, s: acotar(hsv.s + paso) });
                  else if (event.key === "ArrowUp") setHsv({ ...hsv, v: acotar(hsv.v + paso) });
                  else if (event.key === "ArrowDown") setHsv({ ...hsv, v: acotar(hsv.v - paso) });
                  else manejado = false;
                  if (manejado) {
                    event.preventDefault();
                    sincronizarHsv({ ...hsv });
                  }
                }}
                style={{
                  left: `${hsv.s}%`,
                  top: `${100 - hsv.v}%`,
                  borderColor: BLANCO,
                }}
                className="absolute h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.55)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </div>
            <div className="mt-2.5 flex items-center gap-2.5">
              <input
                type="range"
                min={0}
                max={360}
                step={1}
                value={Math.round(hsv.h)}
                aria-label="Tono"
                onChange={(event) => sincronizarHsv({ ...hsv, h: Number(event.target.value) })}
                style={{
                  background:
                    // unslop-anything-ignore slop-gradient — functional HSV hue spectrum of the approved color picker (odd/tasks/ajustes-color-picker.md)
                    "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
                }}
                className="h-3 w-full cursor-pointer appearance-none rounded-full border border-line [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-ink [&::-moz-range-thumb]:bg-surface [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-ink [&::-webkit-slider-thumb]:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </div>
            <div className="mt-2.5 flex items-center gap-2.5">
              <span
                aria-hidden="true"
                style={estadoMuestra}
                className="h-[34px] w-[34px] shrink-0 rounded-md border border-line"
              />
              <div className="flex flex-col gap-1">
                <label htmlFor="color-hex" className="text-[11px] font-semibold text-ink-muted">
                  Código HEX
                </label>
                <input
                  id="color-hex"
                  name="color-marca"
                  type="text"
                  value={hexText}
                  onChange={(event) => {
                    tocarProximo();
                    const texto = event.target.value;
                    setHexText(texto);
                    if (esHexValido(texto)) {
                      const canonico = normalizarHex(texto) ?? texto;
                      setHsv(hexAHsv(canonico));
                    }
                  }}
                  maxLength={7}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-h-10 w-24 rounded-md border border-line bg-surface px-2 text-[12.5px] font-semibold tracking-wide text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
              </div>
            </div>
            <p id="etiqueta-sugerencias" className="mb-1.5 mt-2.5 text-[11px] font-semibold text-ink-muted">
              Colores sugeridos
            </p>
            <div
              role="group"
              aria-labelledby="etiqueta-sugerencias"
              className="flex flex-wrap gap-1.5"
            >
              {SUGERENCIAS.map((sugerencia) => (
                <button
                  key={sugerencia.hex}
                  type="button"
                  onClick={() => {
                    tocarProximo();
                    sincronizarHsv(hexAHsv(sugerencia.hex));
                  }}
                  aria-label={`Usar ${sugerencia.hex}`}
                  style={{ background: sugerencia.hex }}
                  className="h-9 w-9 rounded-md border border-line hover:outline-2 hover:outline-offset-2 hover:outline-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
              ))}
            </div>
          </div>

          {/* Zones column (artboard 03, center) */}
          <div className="min-w-0">
            <h3 className="mb-1 text-[13px] font-bold text-ink">Zonas de la empresa</h3>
            <p className="mb-2.5 text-[11.5px] text-ink-muted">
              «Usar» pinta la zona con el color elegido; «Quitar» vuelve al predeterminado sin
              tocar las demás. En oscuro el servidor deriva el equivalente ajustado de cada zona.
            </p>
            <ul className="m-0 list-none p-0">
              {ZONAS_UI.map((zona) => {
                const hex = valorZona(zona.id);
                return (
                  <li
                    key={zona.id}
                    className="rounded-md border border-line bg-surface p-3 first:mb-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        style={estilosZona(zona.id)}
                        className={`h-[30px] w-[38px] shrink-0 rounded-md ${
                          hex ? "border border-line" : "border border-dashed border-line"
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-ink">{zona.nombre}</p>
                        <p className="text-[11.5px] text-ink-muted tabular-nums">
                          {hex ?? "Predeterminado"}
                        </p>
                      </div>
                      <div className="ml-auto flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => aplicarZona(zona.id)}
                          aria-label={`Usar el color elegido en la zona del ${zona.etiqueta}`}
                          className="inline-flex min-h-10 items-center justify-center rounded-md border border-line bg-surface px-2.5 text-[12.5px] font-semibold text-ink hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          Usar
                        </button>
                        <button
                          type="button"
                          onClick={() => quitarZona(zona.id)}
                          disabled={!hex}
                          aria-label={`Quitar el color de la zona del ${zona.etiqueta}`}
                          className="inline-flex min-h-10 items-center justify-center rounded-md border border-line bg-surface px-2.5 text-[12.5px] font-semibold text-ink hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-muted"
                        >
                          Quitar
                        </button>
                      </div>
                    </div>
                    <div
                      aria-hidden="true"
                      className="mt-2 flex h-[34px] overflow-hidden rounded-md border border-line"
                    >
                      {zona.id === "sidebar" && (
                        <span style={estilosZona(zona.id)} className="w-[34%]" />
                      )}
                      {zona.id !== "sidebar" && (
                        <span
                          style={
                            zona.id === "header" ? estilosZona(zona.id) : { background: "var(--surface)" }
                          }
                          className="flex-1"
                        />
                      )}
                      <span
                        style={
                          zona.id === "body" ? estilosZona(zona.id) : { background: "var(--surface)" }
                        }
                        className="flex-1"
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Sticky preview + contrast column (artboard 03, right) */}
          <aside
            aria-label="Vista previa y contraste"
            className="flex flex-col gap-3 lg:sticky lg:top-[76px]"
          >
            <div className="rounded-md border border-line bg-surface p-3">
              <h3 className="mb-2 text-[13px] font-bold text-ink">Vista previa</h3>
              <div
                aria-hidden="true"
                className="grid h-[180px] grid-cols-[96px_minmax(0,1fr)] overflow-hidden rounded-md border border-line"
              >
                <div
                  className="flex flex-col gap-0.5 p-2"
                  style={{
                    background: valorZona("sidebar") ?? "var(--surface-muted)",
                  }}
                >
                  {["Venta", "Cobros", "Inventario"].map((item) => (
                    <span key={item} className="rounded px-1.5 py-1.5 text-[11px] text-ink">
                      {item}
                    </span>
                  ))}
                  <span
                    style={{ background: lectura.accentHex, color: fgLectura }}
                    className="rounded px-1.5 py-1.5 text-[11px] font-bold"
                  >
                    Ajustes
                  </span>
                </div>
                <div className="flex min-w-0 flex-col">
                  <div
                    className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-2.5"
                    style={{ background: valorZona("header") ?? "var(--surface)" }}
                  >
                    <b className="text-[12.5px] text-ink">Facturas</b>
                    <span className="ml-auto rounded-full border border-ink/15 px-2 py-0.5 text-[10.5px] text-ink-muted">
                      Hoy
                    </span>
                  </div>
                  <div
                    className="flex-1 p-2.5 text-[11px] text-ink-muted"
                    style={{ background: valorZona("body") ?? "var(--surface)" }}
                  >
                    Resumen del día
                    <div className="my-1.5 h-2 w-[88%] rounded-full bg-ink/10" />
                    <div className="my-1.5 h-2 w-[64%] rounded-full bg-ink/10" />
                    <div className="my-1.5 h-2 w-[74%] rounded-full bg-ink/10" />
                  </div>
                </div>
              </div>
              <p className="mt-2 text-[11.5px] text-ink-muted">
                Fija a la derecha: siempre visible mientras eliges. El guardado real lo confirma
                el servidor.
              </p>
            </div>

            <div className="rounded-md border border-line bg-surface p-3">
              <h3 className="mb-2 text-[13px] font-bold text-ink">Contraste</h3>
              <p className="mb-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
                <span>Texto sobre el color</span>
                <span
                  aria-hidden="true"
                  style={estadoTextoFg}
                  className="inline-flex min-h-[30px] items-center rounded-md border border-ink/20 px-2.5 text-[12px] font-bold"
                >
                  Texto
                </span>
              </p>
              <p className="mb-1.5 flex justify-between gap-2 text-xs text-ink-muted">
                <span>Sobre el color</span>
                <strong className="font-bold text-ink tabular-nums">
                  {lectura.contrasteConFg.toFixed(2)}:1
                </strong>
              </p>
              <p className="mb-2 flex justify-between gap-2 text-xs text-ink-muted">
                <span>Sobre el fondo</span>
                <strong className="font-bold text-ink tabular-nums">
                  {lectura.contrasteConFondo.toFixed(2)}:1
                </strong>
              </p>
              {lectura.contrasteVerificado ? (
                <p className="inline-flex items-center gap-1.5 rounded-md border border-success-fg/35 bg-success-bg px-2.5 py-1 text-xs font-semibold text-success-fg">
                  <span aria-hidden="true">✓</span>
                  Contraste verificado
                </p>
              ) : (
                <p className="inline-flex items-center gap-1.5 rounded-md border border-warn/45 bg-warn-bg px-2.5 py-1 text-xs font-semibold text-warn">
                  <span aria-hidden="true">!</span>
                  Contraste insuficiente
                </p>
              )}
              {tocado && !lectura.contrasteVerificado && (
                <p className="mt-1.5 text-xs text-ink-muted">
                  El servidor ajustará el acento al guardar si hace falta para el contraste.
                </p>
              )}
              {ajustado && !tocado && (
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
                Vuelve a {ACENTO_PREDETERMINADO_HEX} con texto blanco y quita los tres colores de
                zona.
              </p>
            </div>
          </aside>
        </div>
      </section>
    </>
  );

  function sincronizarHsv(proximo: Hsv): void {
    setHsv(proximo);
    setHexText(hsvAHex(proximo));
  }

  function setColorDesdePunto(
    elemento: HTMLElement,
    clientX: number,
    clientY: number,
  ): void {
    const rect = elemento.getBoundingClientRect();
    const s = acotar(((clientX - rect.left) / rect.width) * 100);
    const v = acotar(100 - ((clientY - rect.top) / rect.height) * 100);
    tocarProximo();
    sincronizarHsv({ ...hsv, s, v });
  }
}

function acotar(valor: number): number {
  return Math.min(100, Math.max(0, valor));
}
