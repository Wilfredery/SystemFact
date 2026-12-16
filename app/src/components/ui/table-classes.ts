/**
 * Shared table system — "quiet zebra" (odd/tasks/table-ux.md T2, S1-S3;
 * approved artboard `design/table-ux/01-quiet-zebra.html`).
 *
 * ONE recipe for every list table so the screens stop copy-pasting their own
 * header/row recipe and drift apart: the table sits in a region that handles
 * HORIZONTAL overflow (small/effective viewports, pinned identity column)
 * while the table sizes NATURALLY to its content — the page is the single
 * vertical scrollbar (owner correction 2026-12-12: the internal vertical cap
 * put a second scrollbar on nearly every list and was retired). Zebra striping
 * plus hover confirmation and the alignment discipline (numbers right +
 * tabular, text left, actions right) stay.
 *
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4): `border-separate` with a
 * dotted separator derived through color-mix from the registry (same values as
 * `CxcBoardScreen`), sentence-case headers (no ALL-CAPS) and the restrained
 * surface hierarchy — every list family inherits this one recipe.
 *
 * Token classes only: no raw Tailwind palette, no raw hex, no `dark:`
 * variant (the F0 system is light-only; `src/shared/ui/__tests__/palette-global.spec.ts`).
 */

/**
 * The scroll region around a table. OWNER CORRECTION (2026-12-12): the vertical
 * cap is RETIRED — with 25 rows per page the viewport cap put a second (table)
 * scrollbar on nearly every list at the owner's screen heights, competing with
 * the page scrollbar. Tables size naturally again: the page is the single
 * vertical scroll context at every screen size; this region only handles
 * HORIZONTAL overflow (with the pinned identity column from step B).
 */
export const CLASE_TABLA_CONTENEDOR =
  "relative w-full overflow-x-auto rounded-lg border border-line bg-surface";

/**
 * The scroll region WITHOUT the frame — for screens that already draw the
 * border/background themselves and only need the horizontal overflow handling.
 */
export const CLASE_TABLA_REGION = "relative w-full overflow-x-auto";

/** The table itself; the `w-full text-left text-sm` base keeps the fluid pins.
 *  Tinta y sello (S4): `border-separate border-spacing-0` so each cell paints
 *  its own dotted separator (border-collapse drops separated cell rules). */
export const CLASE_TABLA = "w-full text-left text-sm border-separate border-spacing-0";

/** The header band: opaque over the table frame. NOT sticky — stickiness
 *  required the retired internal vertical scroll (owner correction above). */
export const CLASE_TABLA_CABECERA = "bg-surface";

/**
 * Dotted separator colors derived from the registry (the SAME values as the
 * ratified tinta-sello board, `CxcBoardScreen`'s `--cxc-punteado`): row rule
 * 70% ink-muted + line (>=3:1 on --surface in both registries), never a new hex.
 */
const PUNTEADO_FILA =
  "border-b-[color:color-mix(in_srgb,var(--ink-muted)_70%,var(--line))]";

/** Header cell: sentence-case muted label over the 2px hairline (no ALL-CAPS). */
export const CLASE_TABLA_TH =
  "px-4 py-2 text-left text-xs font-medium text-ink-muted border-b-2 border-line whitespace-nowrap";

/** Header cell for a numeric column. */
export const CLASE_TABLA_TH_R = `${CLASE_TABLA_TH} text-right tabular-nums`;

/**
 * Body row: zebra striping tracks the row (`even:`, matching the approved
 * artboard's `nth-child(even)` tint) and hover confirms the row under the
 * pointer; `focus-within` gives the row's controls a visible ring without
 * displacing the text.
 *
 * `bg-surface` is an EXPLICIT opaque base, not a visual change (the region is
 * already on the surface token): it gives the pinned first cell something to
 * inherit. Without it an odd row would be transparent and the columns scrolled
 * underneath would show through `CLASE_TABLA_PRIMERA_CELDA_CUERPO`.
 */
export const CLASE_TABLA_TR =
  "bg-surface even:bg-surface-muted hover:bg-surface-raised focus-within:outline focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-link";

/** Body cell: dotted separator derived from the registry (tinta y sello). */
export const CLASE_TABLA_TD = `px-4 py-2 align-middle border-b border-dotted ${PUNTEADO_FILA}`;

/** Body cell for a numeric column. */
export const CLASE_TABLA_TD_R = `${CLASE_TABLA_TD} text-right tabular-nums`;

/**
 * Pinned row-identity column, HEADER cell — STEP B of T2 (odd/tasks/table-ux.md),
 * artboard `design/table-ux/01-quiet-zebra.html` section "Vista estrecha".
 *
 * The FIRST column stays put while the remaining columns scroll horizontally, so
 * the row never loses its identity on the small/effective viewports (the owner's
 * ≈1093px, which is ABOVE the `lg` breakpoint — a `max-lg:` gate would miss it).
 *
 * No viewport gate: the artboard applies `.stickycol` in the WIDE table too, and
 * with no horizontal overflow `sticky left-0` is a layout no-op. Pinning is
 * unconditional so 1366/1920 keep the same columns as before.
 *
 * `bg-surface` is opaque on purpose: the header scrolls over the body cells, and
 * a translucent corner would show the columns passing underneath. The inset
 * hairline (a runtime token, drawn as a box-shadow so it travels with the cell
 * instead of depending on collapsed-border painting) replaces the artboard's
 * `box-shadow: inset -1px 0 0 var(--line)`.
 */
export const CLASE_TABLA_PRIMERA_CELDA =
  "sticky left-0 z-[5] bg-surface shadow-[inset_-1px_0_0_var(--line)]";

/**
 * Pinned row-identity column, BODY cell.
 *
 * `bg-inherit` resolves to the PARENT ROW's computed `background-color`, which is
 * exactly how the artboard does it (`.stickycol { background: inherit; }`): the
 * cell tracks `even:bg-surface-muted` and `hover:bg-surface-raised` of
 * `CLASE_TABLA_TR` without re-declaring them, and it stays opaque because the row
 * now carries an explicit `bg-surface`.
 */
export const CLASE_TABLA_PRIMERA_CELDA_CUERPO =
  "sticky left-0 z-[5] bg-inherit shadow-[inset_-1px_0_0_var(--line)]";
