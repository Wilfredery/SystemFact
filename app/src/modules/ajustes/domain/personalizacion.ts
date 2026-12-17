/**
 * Ajustes domain — pure validation of the per-empresa brand color and zone
 * overrides (odd/tasks/ui-identity-arc.md S2/S3, Log L5-L9).
 *
 * Pure TypeScript (ADR-013): ZERO imports, no DB, no Next.js/React/Prisma.
 * Every business validation returns a typed success/error result and never
 * throws for a user-supplied business outcome.
 *
 * The arithmetic is the WCAG 2.x relative-luminance/contrast pair pinned by the
 * Ajustes Judgment Day (Log L9):
 *   - per-registry accent-fg candidate sets:
 *       CLARO  -> { blanco #FFFFFF, tinta #2B2B2B }
 *       OSCURO -> { blanco #FFFFFF, tinta oscura #1A1A1A }
 *     Light dead band: white passes iff L <= 0.1833, #2B2B2B passes iff
 *     L >= 0.2837; the equal-contrast crossover is L ≈ 0.229. Between them
 *     neither candidate reaches 4.5:1 and the accent is minimally lightness-
 *     shifted until one does (dead-band example #858585).
 *   - dark accent derivation: minimally lighten until >=4.5:1 as text on
 *     --surface-muted #242424 AND >=3:1 on --surface #1A1A1A (the #242424
 *     floor dominates: #66BB6A already passes 6.56:1 / 7.36:1, #2E7D32 at
 *     3.03:1 on #242424 must derive).
 *   - zone overrides are validated per registry: the light hex must reach
 *     >=4.5:1 against light --ink #2B2B2B (cabecera ALSO >=4.5:1 against
 *     light --ink-muted #666666 — #9E9E9E passes ink 5.28:1 but fails muted
 *     2.14:1 and is rejected there); the server derives the dark counterpart
 *     by darkening until >=4.5:1 against dark --ink #E8E8E8 (cabecera ALSO
 *     >=4.5:1 against dark --ink-muted #A3A3A3). #243B2D passes at 9.86:1.
 *   - The sidebar zone (Zona del sidebar, 2026-12-16) hosts nav labels, not
 *     muted header text, so its floors mirror "cuerpo": light >=4.5:1 vs
 *     ink only, dark derived vs dark ink only.
 */

export const HEX_BLANCO = "#FFFFFF";
export const HEX_TINTA_CLARA = "#2B2B2B";
export const HEX_TINTA_CLARA_ATENUADA = "#666666";
export const HEX_TINTA_OSCURA = "#1A1A1A";
export const HEX_TINTA_OSCURA_ATENUADA = "#A3A3A3";
export const HEX_SUPERFICIE_OSCURA = "#1A1A1A";
export const HEX_SUPERFICIE_OSCURA_ATENUADA = "#242424";
export const HEX_TEXTO_OSCURO = "#E8E8E8";

export const REGISTROS_ACENTO = ["CLARO", "OSCURO"] as const;
export type RegistroAcento = (typeof REGISTROS_ACENTO)[number];

export const ZONAS = ["cabecera", "cuerpo", "sidebar"] as const;
export type Zona = (typeof ZONAS)[number];

/** Minimum contrast for text (WCAG AA normal text). */
export const MINIMO_CONTRASTE_TEXTO = 4.5;
/** Minimum contrast for non-text UI (WCAG AA UI/focus ring). */
export const MINIMO_CONTRASTE_NO_TEXTO = 3;

export const ERROR_HEX_INVALIDO = "HEX_INVALIDO" as const;
export const ERROR_CONTRASTE_INSUFICIENTE = "CONTRASTE_INSUFICIENTE" as const;

export type CodigoErrorPersonalizacion =
  | typeof ERROR_HEX_INVALIDO
  | typeof ERROR_CONTRASTE_INSUFICIENTE;

export interface ErrorPersonalizacion {
  readonly codigo: CodigoErrorPersonalizacion;
  readonly mensaje: string;
  /** Minimal context (never a stack trace or a raw CSS value). */
  readonly contexto: Readonly<Record<string, string | number | boolean>>;
}

export type ResultadoPersonalizacion<T> =
  | { readonly ok: true; readonly valor: T }
  | { readonly ok: false; readonly error: ErrorPersonalizacion };

export interface ParAcento {
  /** Canonical uppercase 6-digit accent hex actually paired (adjusted if needed). */
  readonly accentHex: string;
  /** Chosen foreground candidate (canonical uppercase 6-digit). */
  readonly accentFgHex: string;
  /** Achieved contrast ratio between accentHex and accentFgHex (>=4.5). */
  readonly contraste: number;
  /** True when the accent had to be lightness-shifted to exit the dead band. */
  readonly ajustado: boolean;
}

export interface AcentoOscuroDerivado {
  /** Canonical uppercase 6-digit accent safe in the dark registry. */
  readonly hex: string;
  /** Contrast against dark --surface #1A1A1A (must be >=3:1). */
  readonly contrasteSuperficie: number;
  /** Contrast against dark --surface-muted #242424 (must be >=4.5:1 as text). */
  readonly contrasteSuperficieAtenuada: number;
  /** True when the accent had to be lightened to pass the dark floors. */
  readonly ajustado: boolean;
}

export interface ZonaClaraValidada {
  /** Canonical uppercase 6-digit light-registry zone hex. */
  readonly hex: string;
  readonly zona: Zona;
  /** Contrast against light --ink #2B2B2B (must be >=4.5:1). */
  readonly contrasteTinta: number;
  /** Contrast against light --ink-muted #666666 (required >=4.5:1 for cabecera). */
  readonly contrasteTintaAtenuada: number;
}

export interface ZonaOscuraDerivada {
  /** Canonical uppercase 6-digit dark-registry equivalent to store. */
  readonly hex: string;
  /** Contrast against dark --ink #E8E8E8 (must be >=4.5:1). */
  readonly contrasteTinta: number;
  /** Contrast against dark --ink-muted #A3A3A3 (required >=4.5:1 for cabecera). */
  readonly contrasteTintaAtenuada: number;
  /** True when the light hex had to be darkened to pass the dark floors. */
  readonly ajustado: boolean;
}

const CANDIDATOS_FG: Readonly<Record<RegistroAcento, readonly [string, string]>> = {
  CLARO: [HEX_BLANCO, HEX_TINTA_CLARA],
  OSCURO: [HEX_BLANCO, HEX_TINTA_OSCURA],
};

/**
 * Lightness search grid for the deterministic minimal adjustment: 0.1% of HSL
 * lightness per step, up to 1000 steps (the full [0, 1] lightness range). The
 * extremes always pass every floor (white/black against the owned inks and
 * surfaces), so the loop terminates with a passing value.
 */
const PASO_LUMINOSIDAD = 0.001;
const MAX_PASOS_LUMINOSIDAD = 1000;

const HEX_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Strict HEX validator: only `#RGB` or `#RRGGBB` (case-insensitive, no spaces,
 * no CSS functions/URLs). Normalization to canonical uppercase 6-digit happens
 * in {@link normalizarHex}; stored values always use that canonical form.
 */
export function esHexValido(valor: string): boolean {
  return normalizarHex(valor) !== null;
}

/** Canonical uppercase 6-digit form (`#RGB` expands each digit) or null if invalid. */
export function normalizarHex(valor: string): string | null {
  if (typeof valor !== "string" || !HEX_PATTERN.test(valor)) return null;
  const cuerpo = valor.slice(1).toUpperCase();
  if (cuerpo.length === 3) {
    return `#${cuerpo[0]}${cuerpo[0]}${cuerpo[1]}${cuerpo[1]}${cuerpo[2]}${cuerpo[2]}`;
  }
  return `#${cuerpo}`;
}

function errorHexInvalido(valor: string): ResultadoPersonalizacion<never> {
  return {
    ok: false,
    error: {
      codigo: ERROR_HEX_INVALIDO,
      mensaje: "El color debe ser un HEX válido (#RGB o #RRGGBB).",
      contexto: { valor },
    },
  };
}

function errorContraste(
  mensaje: string,
  contexto: Readonly<Record<string, string | number | boolean>>,
): ResultadoPersonalizacion<never> {
  return {
    ok: false,
    error: { codigo: ERROR_CONTRASTE_INSUFICIENTE, mensaje, contexto },
  };
}

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface Hsl {
  readonly h: number; // 0..360
  readonly s: number; // 0..1
  readonly l: number; // 0..1
}

function hexARgb(hex: string): Rgb {
  const canon = normalizarHex(hex);
  if (canon === null) {
    throw new RangeError(`${ERROR_HEX_INVALIDO}: ${hex}`);
  }
  return {
    r: Number.parseInt(canon.slice(1, 3), 16),
    g: Number.parseInt(canon.slice(3, 5), 16),
    b: Number.parseInt(canon.slice(5, 7), 16),
  };
}

function canalHex(valor: number): string {
  const entero = Math.min(255, Math.max(0, Math.round(valor)));
  return entero.toString(16).padStart(2, "0").toUpperCase();
}

function rgbAHex({ r, g, b }: Rgb): string {
  return `#${canalHex(r)}${canalHex(g)}${canalHex(b)}`;
}

function rgbAHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) {
    return { h: 0, s: 0, l };
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  return { h: h * 60, s, l };
}

function canalHsl(p: number, q: number, t: number): number {
  let tn = t;
  if (tn < 0) tn += 1;
  if (tn > 1) tn -= 1;
  if (tn < 1 / 6) return p + (q - p) * 6 * tn;
  if (tn < 1 / 2) return q;
  if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
  return p;
}

function hslARgb({ h, s, l }: Hsl): Rgb {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hn = (((h % 360) + 360) % 360) / 360;
  return {
    r: canalHsl(p, q, hn + 1 / 3) * 255,
    g: canalHsl(p, q, hn) * 255,
    b: canalHsl(p, q, hn - 1 / 3) * 255,
  };
}

function hslAHex(hsl: Hsl): string {
  return rgbAHex(hslARgb(hsl));
}

/**
 * WCAG 2.x relative luminance of a valid `#RGB`/`#RRGGBB` color.
 *
 * Precondition: a syntactically valid hex (the validation entry points check
 * with {@link normalizarHex} and return a typed HEX_INVALIDO error). A
 * malformed value here is a programming error and throws RangeError; it is
 * never a business outcome.
 */
export function luminanciaRelativa(hex: string): number {
  const { r, g, b } = hexARgb(hex);
  const lineal = (canal: number): number => {
    const c = canal / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lineal(r) + 0.7152 * lineal(g) + 0.0722 * lineal(b);
}

/** WCAG contrast ratio between two valid colors (>= 1). */
export function contraste(hexA: string, hexB: string): number {
  const la = luminanciaRelativa(hexA);
  const lb = luminanciaRelativa(hexB);
  const claro = Math.max(la, lb);
  const oscuro = Math.min(la, lb);
  return (claro + 0.05) / (oscuro + 0.05);
}

function mejorFgParaAcento(
  accentHex: string,
  registro: RegistroAcento,
): { readonly accentFgHex: string; readonly contraste: number } {
  const [primero, segundo] = CANDIDATOS_FG[registro];
  const primerPar = { accentFgHex: primero, contraste: contraste(accentHex, primero) };
  const segundoPar = { accentFgHex: segundo, contraste: contraste(accentHex, segundo) };
  return segundoPar.contraste > primerPar.contraste ? segundoPar : primerPar;
}

/**
 * Validate an accent color against a theme registry: pick the best foreground
 * among the registry's candidate set at >=4.5:1, or if neither candidate passes
 * (the light dead band L in [0.183, 0.284], e.g. #858585) minimally shift the
 * accent's lightness in whichever direction reaches a passing pair first and
 * report `ajustado: true` together with the chosen foreground and ratio.
 */
export function validarParAcento(
  hex: string,
  registro: RegistroAcento,
): ResultadoPersonalizacion<ParAcento> {
  const canon = normalizarHex(hex);
  if (canon === null) return errorHexInvalido(hex);

  const directo = mejorFgParaAcento(canon, registro);
  if (directo.contraste >= MINIMO_CONTRASTE_TEXTO) {
    return {
      ok: true,
      valor: {
        accentHex: canon,
        accentFgHex: directo.accentFgHex,
        contraste: directo.contraste,
        ajustado: false,
      },
    };
  }

  const hsl = rgbAHsl(hexARgb(canon));
  for (let paso = 1; paso <= MAX_PASOS_LUMINOSIDAD; paso += 1) {
    // Evaluate both directions at the SAME lightness delta so the chosen
    // adjustment is the minimal one; ties prefer lightening (deterministic).
    const claro = hslAHex({
      h: hsl.h,
      s: hsl.s,
      l: Math.min(1, hsl.l + paso * PASO_LUMINOSIDAD),
    });
    const parClaro = mejorFgParaAcento(claro, registro);
    if (parClaro.contraste >= MINIMO_CONTRASTE_TEXTO) {
      return {
        ok: true,
        valor: {
          accentHex: claro,
          accentFgHex: parClaro.accentFgHex,
          contraste: parClaro.contraste,
          ajustado: true,
        },
      };
    }

    const oscuro = hslAHex({
      h: hsl.h,
      s: hsl.s,
      l: Math.max(0, hsl.l - paso * PASO_LUMINOSIDAD),
    });
    const parOscuro = mejorFgParaAcento(oscuro, registro);
    if (parOscuro.contraste >= MINIMO_CONTRASTE_TEXTO) {
      return {
        ok: true,
        valor: {
          accentHex: oscuro,
          accentFgHex: parOscuro.accentFgHex,
          contraste: parOscuro.contraste,
          ajustado: true,
        },
      };
    }
  }

  return errorContraste(
    "No se pudo derivar un par de acento con contraste suficiente.",
    { hex: canon, registro },
  );
}

function acentoOscuroCumple(hex: string): boolean {
  return (
    contraste(hex, HEX_SUPERFICIE_OSCURA_ATENUADA) >= MINIMO_CONTRASTE_TEXTO &&
    contraste(hex, HEX_SUPERFICIE_OSCURA) >= MINIMO_CONTRASTE_NO_TEXTO
  );
}

function resultadoAcentoOscuro(hex: string, ajustado: boolean): AcentoOscuroDerivado {
  return {
    hex,
    contrasteSuperficie: contraste(hex, HEX_SUPERFICIE_OSCURA),
    contrasteSuperficieAtenuada: contraste(hex, HEX_SUPERFICIE_OSCURA_ATENUADA),
    ajustado,
  };
}

/**
 * Derive the dark-registry accent (`accentOscuroHex`): minimally lighten the
 * saved light accent until it reaches >=4.5:1 as text on --surface-muted
 * #242424 AND >=3:1 on --surface #1A1A1A. A value that already passes is
 * returned unchanged with `ajustado: false` (#66BB6A: 6.56:1 / 7.36:1).
 */
export function derivarAcentoOscuro(hexClaro: string): ResultadoPersonalizacion<AcentoOscuroDerivado> {
  const canon = normalizarHex(hexClaro);
  if (canon === null) return errorHexInvalido(hexClaro);

  if (acentoOscuroCumple(canon)) {
    return { ok: true, valor: resultadoAcentoOscuro(canon, false) };
  }

  const hsl = rgbAHsl(hexARgb(canon));
  for (let paso = 1; paso <= MAX_PASOS_LUMINOSIDAD; paso += 1) {
    const derivado = hslAHex({
      h: hsl.h,
      s: hsl.s,
      l: Math.min(1, hsl.l + paso * PASO_LUMINOSIDAD),
    });
    if (acentoOscuroCumple(derivado)) {
      return { ok: true, valor: resultadoAcentoOscuro(derivado, true) };
    }
  }

  return errorContraste(
    "No se pudo derivar un acento seguro para el registro oscuro.",
    { hex: canon },
  );
}

/**
 * Validate a LIGHT-registry zone override: >=4.5:1 against light --ink
 * #2B2B2B, and for the header zone ("cabecera") ALSO >=4.5:1 against light
 * --ink-muted #666666 (the header hosts the muted branch/user labels).
 * Rejection is direction-neutral; #9E9E9E passes ink 5.28:1 but fails muted
 * 2.14:1, so it is rejected for cabecera and accepted for cuerpo and sidebar.
 */
export function validarZonaClara(
  hex: string,
  zona: Zona,
): ResultadoPersonalizacion<ZonaClaraValidada> {
  const canon = normalizarHex(hex);
  if (canon === null) return errorHexInvalido(hex);

  const contrasteTinta = contraste(canon, HEX_TINTA_CLARA);
  const contrasteTintaAtenuada = contraste(canon, HEX_TINTA_CLARA_ATENUADA);
  const cumple =
    contrasteTinta >= MINIMO_CONTRASTE_TEXTO &&
    (zona !== "cabecera" || contrasteTintaAtenuada >= MINIMO_CONTRASTE_TEXTO);

  if (!cumple) {
    return errorContraste(
      "El color no alcanza el contraste mínimo de 4.5:1 para el texto previsto en esta zona.",
      {
        hex: canon,
        zona,
        contrasteTinta,
        contrasteTintaAtenuada,
        minimo: MINIMO_CONTRASTE_TEXTO,
      },
    );
  }

  return {
    ok: true,
    valor: { hex: canon, zona, contrasteTinta, contrasteTintaAtenuada },
  };
}

function zonaOscuraCumple(hex: string, zona: Zona): boolean {
  const tinta = contraste(hex, HEX_TEXTO_OSCURO) >= MINIMO_CONTRASTE_TEXTO;
  if (zona !== "cabecera") return tinta;
  return tinta && contraste(hex, HEX_TINTA_OSCURA_ATENUADA) >= MINIMO_CONTRASTE_TEXTO;
}

function resultadoZonaOscura(hex: string, ajustado: boolean): ZonaOscuraDerivada {
  return {
    hex,
    contrasteTinta: contraste(hex, HEX_TEXTO_OSCURO),
    contrasteTintaAtenuada: contraste(hex, HEX_TINTA_OSCURA_ATENUADA),
    ajustado,
  };
}

/**
 * Derive the dark-registry counterpart of a light zone hex: minimally darken
 * until it reaches >=4.5:1 against dark --ink #E8E8E8 (for "cabecera" ALSO
 * >=4.5:1 against dark --ink-muted #A3A3A3). #243B2D already passes at
 * 9.86:1 and is returned unchanged; #E8F5E9 must be darkened.
 *
 * The sidebar zone mirrors "cuerpo": dark ink floor only (nav labels are not
 * muted text).
 */
export function derivarZonaOscura(
  hexClaro: string,
  zona: Zona,
): ResultadoPersonalizacion<ZonaOscuraDerivada> {
  const canon = normalizarHex(hexClaro);
  if (canon === null) return errorHexInvalido(hexClaro);

  if (zonaOscuraCumple(canon, zona)) {
    return { ok: true, valor: resultadoZonaOscura(canon, false) };
  }

  const hsl = rgbAHsl(hexARgb(canon));
  for (let paso = 1; paso <= MAX_PASOS_LUMINOSIDAD; paso += 1) {
    const derivado = hslAHex({
      h: hsl.h,
      s: hsl.s,
      l: Math.max(0, hsl.l - paso * PASO_LUMINOSIDAD),
    });
    if (zonaOscuraCumple(derivado, zona)) {
      return { ok: true, valor: resultadoZonaOscura(derivado, true) };
    }
  }

  return errorContraste(
    "No se pudo derivar un equivalente oscuro seguro para esta zona.",
    { hex: canon, zona },
  );
}
