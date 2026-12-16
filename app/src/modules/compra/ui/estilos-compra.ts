/**
 * Compra UI — tinta y sello module-local styles (odd/tasks/ui-identity-arc.md
 * S4, T4 PR #5; design/ui-identity/03-tinta-sello.html).
 *
 * Mirrors the reportes vocabulary without importing it: role-based rounded-md
 * panels on the registry `border-line` (never shadows, never raw hex), a
 * dotted figure separator derived from tokens (`--ink-muted` 70% + `--line`,
 * >=3:1 in both registries) and a solid bordered span for text labels —
 * replacing middle-dot joins.
 */

/** Result table panel (CxP): muted sheet so the inner `bg-surface` table steps forward. */
export const CLASE_PANEL_RESULTADO = "rounded-md border border-line bg-surface-muted p-5";

/** Detail panel (read-only purchase detail): muted sheet on rounded-md. */
export const CLASE_PANEL_DETALLE = "rounded-md border border-line bg-surface-muted p-4";

/** Dotted separator for numeric figures (registry-derived, no raw hex). */
export const CLASE_SEPARADOR_PUNTEADO =
  "border-l border-dotted border-l-[color:color-mix(in_srgb,var(--ink-muted)_70%,var(--line))] pl-3";

/** Solid bordered span for structural labels (replaces middle-dot joins). */
export const CLASE_SEPARADOR_ETIQUETA = "border-l border-line pl-2";
