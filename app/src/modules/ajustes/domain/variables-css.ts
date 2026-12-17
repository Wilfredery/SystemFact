/**
 * Ajustes S3 — safe read-time projection of the per-empresa personalization
 * into CSS custom properties (odd/tasks/ui-identity-arc.md S3, Log L9).
 *
 * Pure TypeScript. Security rule: stored values are server-validated at write,
 * but at read we STILL normalize every value through the strict HEX validator
 * before interpolating it into CSS — never a raw database string, URL or
 * CSS function. Invalid values are dropped, never echoed.
 */

import {
  contraste,
  derivarZonaOscura,
  HEX_BLANCO,
  MINIMO_CONTRASTE_NO_TEXTO,
  MINIMO_CONTRASTE_TEXTO,
  normalizarHex,
  validarParAcento,
  type Zona,
} from "./personalizacion";
import { TOKENS_OSCUROS } from "./tema";

/** Ratified default accent pair (globals.css light :root). */
export const ACENTO_PREDETERMINADO_HEX = "#2E7D32";
export const ACENTO_FG_PREDETERMINADO_HEX = "#FFFFFF";

/** Shape stored in PERSONALIZACION_EMPRESA (nullable zone columns). */
export interface PersonalizacionAlmacenada {
  readonly accentHex: string;
  readonly accentFgHex: string;
  readonly accentOscuroHex: string | null;
  readonly zonaHeaderHex: string | null;
  readonly zonaBodyHex: string | null;
  readonly zonaSidebarHex: string | null;
  readonly zonaHeaderHexOscuro: string | null;
  readonly zonaBodyHexOscuro: string | null;
  readonly zonaSidebarHexOscuro: string | null;
}

export interface ResumenAcento {
  readonly accentHex: string;
  readonly accentFgHex: string;
  readonly contrasteConFg: number;
  readonly contrasteConFondo: number;
  readonly contrasteVerificado: boolean;
}

function agregarZona(
  claro: readonly string[],
  oscuro: readonly string[],
  variable: string,
  hexClaro: string | null,
  hexOscuro: string | null,
): { claro: string[]; oscuro: string[] } {
  const canonicoClaro = hexClaro === null ? null : normalizarHex(hexClaro);
  if (canonicoClaro === null) {
    return { claro: [...claro], oscuro: [...oscuro] };
  }
  const canonicoOscuro = hexOscuro === null ? null : normalizarHex(hexOscuro);
  return {
    claro: [...claro, `${variable}: ${canonicoClaro};`],
    // A light zone without a valid dark counterpart must NOT leak into the
    // dark registry: reset the hook to transparent (the ratified default).
    oscuro: [...oscuro, `${variable}: ${canonicoOscuro ?? "transparent"};`],
  };
}

/**
 * Builds the `<style>` body that applies the saved company color across both
 * registries. Empty string when there is no row (or nothing safe to apply).
 *
 * Selectors:
 *   `:root, :root.tema-claro`          light registry (explicit CLARO included)
 *   `:root.dark`                       explicit OSCURO
 *   `@media (prefers-color-scheme: dark) { :root:not(.tema-claro) { ... } }`
 *                                      system dark when no explicit CLARO
 * The later dark rules win over the light rule at equal/higher specificity.
 */
export function construirCssPersonalizacion(
  personalizacion: PersonalizacionAlmacenada | null | undefined,
): string {
  if (personalizacion == null) return "";

  let claro: string[] = [];
  let oscuro: string[] = [];

  const accent = normalizarHex(personalizacion.accentHex);
  const accentFg = normalizarHex(personalizacion.accentFgHex);
  if (accent !== null && accentFg !== null) {
    claro = [...claro, `--accent: ${accent};`, `--accent-fg: ${accentFg};`];

    const oscuroCanonico =
      personalizacion.accentOscuroHex === null
        ? null
        : normalizarHex(personalizacion.accentOscuroHex);
    if (oscuroCanonico === null) {
      // Restored/legacy row without a derived dark accent: the ratified dark
      // default still has to override the light accent we just emitted.
      oscuro = [
        ...oscuro,
        `--accent: ${TOKENS_OSCUROS["--accent"]};`,
        `--accent-fg: ${TOKENS_OSCUROS["--accent-fg"]};`,
      ];
    } else {
      const par = validarParAcento(oscuroCanonico, "OSCURO");
      if (par.ok) {
        oscuro = [
          ...oscuro,
          `--accent: ${par.valor.accentHex};`,
          `--accent-fg: ${par.valor.accentFgHex};`,
        ];
      } else {
        oscuro = [
          ...oscuro,
          `--accent: ${TOKENS_OSCUROS["--accent"]};`,
          `--accent-fg: ${TOKENS_OSCUROS["--accent-fg"]};`,
        ];
      }
    }

    ({ claro, oscuro } = agregarZona(
      claro,
      oscuro,
      "--zone-header",
      personalizacion.zonaHeaderHex,
      personalizacion.zonaHeaderHexOscuro,
    ));
    ({ claro, oscuro } = agregarZona(
      claro,
      oscuro,
      "--zone-body",
      personalizacion.zonaBodyHex,
      personalizacion.zonaBodyHexOscuro,
    ));
    ({ claro, oscuro } = agregarZona(
      claro,
      oscuro,
      "--zone-sidebar",
      personalizacion.zonaSidebarHex,
      personalizacion.zonaSidebarHexOscuro,
    ));
  }

  if (claro.length === 0 && oscuro.length === 0) return "";

  const reglaClara = `:root, :root.tema-claro { ${claro.join(" ")} }`;
  if (oscuro.length === 0) return reglaClara;

  const reglaOscura = oscuro.join(" ");
  return [
    reglaClara,
    `:root.dark { ${reglaOscura} }`,
    `@media (prefers-color-scheme: dark) {`,
    `  :root:not(.tema-claro) { ${reglaOscura} }`,
    `}`,
  ].join("\n");
}

/** Server-computed accent pair readout for the Ajustes card (S3). */
export function resumenAcentoGuardado(
  personalizacion: PersonalizacionAlmacenada | null,
): ResumenAcento {
  const accentHex =
    personalizacion === null
      ? ACENTO_PREDETERMINADO_HEX
      : (normalizarHex(personalizacion.accentHex) ?? ACENTO_PREDETERMINADO_HEX);
  const accentFgHex =
    personalizacion === null
      ? ACENTO_FG_PREDETERMINADO_HEX
      : (normalizarHex(personalizacion.accentFgHex) ?? ACENTO_FG_PREDETERMINADO_HEX);
  const contrasteConFg = contraste(accentHex, accentFgHex);
  const contrasteConFondo = contraste(accentHex, HEX_BLANCO);
  return {
    accentHex,
    accentFgHex,
    contrasteConFg,
    contrasteConFondo,
    contrasteVerificado:
      contrasteConFg >= MINIMO_CONTRASTE_TEXTO &&
      contrasteConFondo >= MINIMO_CONTRASTE_NO_TEXTO,
  };
}

export function resumenAcentoPredeterminado(): ResumenAcento {
  return resumenAcentoGuardado(null);
}

/**
 * Used when a row is saved/restored: derive the dark zone counterpart that is
 * guaranteed to be valid (defensive, derivarZonaOscura always finds one).
 */
export function derivarZonaOscuraSegura(hexClaro: string, zona: Zona): string | null {
  const r = derivarZonaOscura(hexClaro, zona);
  return r.ok ? r.valor.hex : null;
}
