/**
 * Shared table system — "quiet zebra" (odd/tasks/table-ux.md T2, S1-S3;
 * approved artboard `design/table-ux/01-quiet-zebra.html`).
 *
 * ONE recipe for every list table so the screens stop copy-pasting their own
 * header/row recipe and drift apart: the table sits in a region that scrolls
 * INTERNALLY (horizontal for the small/effective viewports, vertical under a
 * viewport-capped height) with a sticky header, zebra striping plus hover
 * confirmation, and the alignment discipline (numbers right + tabular, text
 * left, actions right).
 *
 * Token classes only: no raw Tailwind palette, no arbitrary color, no `dark:`
 * variant (the F0 system is light-only; `src/shared/ui/__tests__/palette-global.spec.ts`).
 */

/**
 * The scroll region around a table: `overflow-y-auto` under a viewport cap is
 * what makes the sticky header stick, and it also sidesteps the role-dependent
 * application header height (no per-role top offset is needed).
 */
export const CLASE_TABLA_CONTENEDOR =
  "relative w-full overflow-x-auto overflow-y-auto max-h-[calc(100vh-11rem)] rounded-lg border border-line bg-surface";

/**
 * The scroll region WITHOUT the frame — for screens that already draw the
 * border/background themselves (`overflow-x-auto rounded-lg border border-line`)
 * and only need the internal scrolling behaviour.
 */
export const CLASE_TABLA_REGION =
  "relative w-full overflow-x-auto overflow-y-auto max-h-[calc(100vh-11rem)]";

/** The table itself; the `w-full text-left text-sm` base keeps the fluid pins. */
export const CLASE_TABLA = "w-full text-left text-sm border-collapse";

/** The header stays visible while the region scrolls. */
export const CLASE_TABLA_CABECERA = "sticky top-0 z-10 bg-surface";

/** Header cell: small uppercase muted label over a 2px hairline. */
export const CLASE_TABLA_TH =
  "px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted border-b-2 border-line whitespace-nowrap";

/** Header cell for a numeric column. */
export const CLASE_TABLA_TH_R = `${CLASE_TABLA_TH} text-right tabular-nums`;

/**
 * Body row: zebra striping tracks the row (`even:`, matching the approved
 * artboard's `nth-child(even)` tint) and hover confirms the row under the
 * pointer; `focus-within` gives the row's controls a visible ring without
 * displacing the text.
 */
export const CLASE_TABLA_TR =
  "even:bg-surface-muted hover:bg-surface-raised focus-within:outline focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-link";

/** Body cell. */
export const CLASE_TABLA_TD = "px-4 py-2 align-middle border-b border-line";

/** Body cell for a numeric column. */
export const CLASE_TABLA_TD_R = `${CLASE_TABLA_TD} text-right tabular-nums`;
