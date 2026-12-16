/**
 * Reportes UI — tinta y sello panel hierarchy (odd/tasks/ui-identity-arc.md S4,
 * T4 PR #4; design/ui-identity/03-tinta-sello.html).
 *
 * The report family replaces the identical `rounded-lg p-5` card clones with
 * restrained role-based surfaces on the registry line border (never shadows,
 * never raw hex):
 *   - result table panels: muted sheet so the inner `bg-surface` table and KPI
 *     tiles step forward;
 *   - fiscal summary panels: raised tone for compact KPI-like rollups;
 *   - DGII export cards: the plain surface for descriptive actions;
 *   - selector control strip: muted chrome for the navigation/filter controls.
 *
 * Numeric summaries separate their figures with the artboard's dotted rule
 * derived from tokens (`--ink-muted` 70% + `--line`, >=3:1 in both registries);
 * text labels use a solid `border-line` separation instead of a middle dot.
 */

export const CLASE_PANEL_RESULTADO =
  "rounded-md border border-line bg-surface-muted p-5";

export const CLASE_PANEL_RESUMEN =
  "rounded-md border border-line bg-surface-raised p-4";

export const CLASE_PANEL_EXPORTACION =
  "rounded-md border border-line bg-surface p-5";

export const CLASE_PANEL_CONTROL =
  "rounded-md border border-line bg-surface-muted p-4";

/** Nested KPI tile inside a muted result panel (inner surface step, no shadow). */
export const CLASE_KPI_TILE = "rounded-md border border-line bg-surface p-4";

/** Dotted separator for numeric summary figures (registry-derived, no raw hex). */
export const CLASE_SEPARADOR_PUNTEADO =
  "border-l border-dotted border-l-[color:color-mix(in_srgb,var(--ink-muted)_70%,var(--line))] pl-3";

/** Solid bordered span for structural labels (replaces middle-dot joins). */
export const CLASE_SEPARADOR_ETIQUETA = "border-l border-line pl-2";
