# SystemFact design system

Re-synced 2026-12-17: the 15 light + 15 dark token values remain byte-identical
against `app/src/app/globals.css`; the delta since the 2026-12-15 sync is the
per-empresa zone hooks (see section below). Source of truth:
`app/src/app/globals.css` (the only ratified token registry — Penpot F0 board,
design D1.3). Tailwind 4 CSS-first: utilities (`bg-accent`, `text-ink`,
`border-line`, …) emit from `@theme inline`, referencing the runtime variables so
light/dark swap with zero JS.

## Colors

| Token | Value (light) | Usage |
| --- | --- | --- |
| `--ink` | `#2b2b2b` | Primary text |
| `--ink-muted` | `#666666` | Secondary text |
| `--surface` | `#ffffff` | Page background |
| `--surface-muted` | `#f2f2f2` | Muted panels / hover |
| `--surface-raised` | `#e8e8e8` | Raised surfaces |
| `--line` | `#e0e0e0` | Borders/dividers |
| `--accent` | `#2e7d32` | Primary actions (green) |
| `--accent-fg` | `#ffffff` | Text on accent |
| `--warn` | `#856404` | Warning text |
| `--warn-bg` | `#fff3cd` | Warning background |
| `--link` | `#0066cc` | Links |
| `--danger` | `#8b0000` | Destructive/error text |
| `--danger-fg` | `#ffffff` | Text on solid danger fill (destructive buttons, WCAG AA pair) |
| `--success-bg` | `#e8f5e9` | Success background (7.0:1 pair) |
| `--success-fg` | `#1b5e20` | Success text |

Dark registry (`prefers-color-scheme: dark`, plus a dormant `.dark` class hook,
byte-equal values): `--ink #e8e8e8`, `--ink-muted #a3a3a3`, `--surface #1a1a1a`,
`--surface-muted #242424`, `--surface-raised #2e2e2e`, `--line #3d3d3d`,
`--accent #66bb6a`, `--accent-fg #1a1a1a`, `--warn #ffd54f`,
`--warn-bg #3a3020`, `--link #7fb8ff`, `--danger #ff6e6e`,
`--danger-fg #1a1a1a`, `--success-bg #17331d`, `--success-fg #a5d6a7`.

## Typography

| Token | Value | Source |
| --- | --- | --- |
| `--font-sans` | `var(--font-source-sans)` → Source Sans 3 (next/font, `app/layout.tsx`), fallback `sans-serif` | `app/src/app/globals.css` |

No type-scale tokens: sizes come from Tailwind utilities (`text-sm`,
`text-2xl`, …) on each screen.

### Amendment 2026-12-15 (UI identity arc, T2/S4) — display serif

A second **display-serif family** is added for the UI identity arc, with two
roles: **fiscal document titles** and the **correlativo column** of document
tables.

- Implementation route: a bundled serif loaded via `next/font` (not a system
  fallback). Candidate chosen: **Source Serif 4**. The artboards' `Georgia,
  "Times New Roman", Times, serif` stack is a visual stand-in for that bundled
  font, not a shipped font decision.
- Caveat to re-verify at implementation: Georgia has **no `tnum` (tabular
  figures) feature** and relies on constant-width digits; the
  `font-variant-numeric: tabular-nums` / `font-feature-settings: "tnum" 1`
  alignment declared on the correlativo column is therefore only a stand-in and
  must be re-checked with the bundled font (Source Serif 4 ships `tnum`) before
  the column alignment is considered proven.
- Implementation note 2026-12-15 (PR feat/tinta-sello-foundation): `--font-serif: var(--font-source-serif)`
  IS registered in `app/src/app/globals.css` `@theme inline`, with Source Serif 4
  bundled via next/font in `app/src/app/layout.tsx` (latin subset, weight 400,
  display swap). The amendment chose the family; the registration landed with it.

## Spacing

No custom spacing tokens. Tailwind default scale (4px base) throughout.

## Radius

No custom radius tokens. Tailwind defaults (`rounded-md`, `rounded-lg`, …).

## Shadows

No shadow tokens. Component cards rely on borders (`border-line`), not shadows.

## Motion

No motion tokens. No transitions registered in globals.css; hover states are
instant color/background changes.

## Per-empresa zone hooks (re-sync 2026-12-17, color-picker feature)

| Token | Value | Usage |
| --- | --- | --- |
| `--zone-header` | `transparent` | Header band override hook (`--zone-header` gradient over `--surface` in `.zone-header-band`) |
| `--zone-body` | `transparent` | Body band override hook (consumed per-screen, e.g. cobros board) |
| `--zone-sidebar` | `transparent` | Sidebar rail override hook (`.zone-sidebar-band` paints only when set) |

Set SERVER-SIDE as validated hex values only (never raw CSS injection); `--accent`/`--accent-fg` move together as a luminance-switched pair. Transparent default is a visual no-op over the paper surface.

## Component rules

- Semantic color utilities ONLY (`bg-surface`, `text-ink`, `border-line`,
  `bg-accent`, …) — never raw hex in markup (the registry is the only palette).
- Buttons: `bg-accent text-accent-fg rounded-md min-h-11` pattern (visible in
  the login form and action buttons); minimum target height 44px (touch).
- Button cursor (ux-buttons S1, `@layer base` in globals.css): enabled buttons and
  `[role="button"]` get `cursor: pointer`; disabled/`aria-disabled` get
  `cursor: not-allowed` — Tailwind 4 preflight no longer provides either.
- Button variants (button-color-semantics): solid `bg-accent` primary;
  solid `bg-danger text-danger-fg` destructive; `border-danger/40 text-danger`
  destructive rows; `bg-warn text-accent-fg` warning;
  `border-link/40 text-link` informational outline.
- Panels: `border border-line` cards on `bg-surface`, content on
  `bg-surface-muted`/`raised` for contrast steps.
- Status colors are pairs: `text-warn` on `bg-warn-bg`,
  `text-danger` alone, `text-success-fg` on `bg-success-bg`.
- Alerts: single `role="alert"` inside `<main>` per screen.
- Every `(app)` screen renders its own `<main>` (the AuthShell has none).
