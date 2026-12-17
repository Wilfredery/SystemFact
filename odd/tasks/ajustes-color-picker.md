# Ajustes — Color picker + zonas (encabezado, cuerpo, sidebar) + vista previa

Feature: replace copy/paste HEX workflow in "Color de la empresa" (Ajustes) with a real
color picker, one-click apply buttons for the zones, a third zone for the sidebar
background, and a live preview card. Owner approved scope on 2026-12-12 (see Log L2–L4).

## Specs

- S1 (picker): "having a color picker square, circle providing the user to select whenever
  scale of color and grade" — the company color is chosen with a real picker (hue scale +
  shade/grade square), not by typing a code.
- S2 (apply buttons): "instead to copy the color code and page it in the 'zona de
  encabezado', 'zona del cuero', I'd like that the user select the color and having a
  button that just take the color for the head of the page" — the picked color can be
  applied to "Zona del encabezado" and "Zona del cuerpo" with one click ("zona del cuero"
  is the owner's spelling of "zona del cuerpo").
- S3 (sidebar zone, owner decision L2): the sidebar background becomes a third selectable
  zone ("Zona del sidebar") controlled from the same "Color de la empresa" panel. The
  active menu item keeps using the company accent.
- S4 (live preview, owner decision L3): a preview card shows header + body + sidebar
  painted with the picked colors before saving, updating live.
- S5 (per-zone clear, owner decision L4): each zone has a one-click clear that removes its
  color without touching the others.
- S6 (keep HEX field, agent call L4): the existing HEX text field stays visible; the
  picker writes into it. Server contract unchanged: only valid hex accepted, contrast
  verified server-side.
- S7 (persistence): the sidebar zone is persisted per company as `zonaSidebarHex`
  (nullable), same validation/derivation rules as header/body zones; Prisma migration in
  its own commit.
- S8 (a11y + roles): panel remains admin-only (server-checked); picker and controls
  keyboard-accessible with visible focus; contrast readout continues to show
  verified/insufficient state.

## Tasks

- T1 (S7): Prisma migration adding `zonaSidebarHex` to company personalization — own commit.
- T2 (S3, S7): domain/application/actions: accept, validate and expose `zonaSidebarHex`
  (zod schema, use case, DTO, reset) with tests.
- T3 (S1, S2, S5, S6): panel UI: picker (hue + shade), apply-to-zone buttons, per-zone
  clear, HEX field kept, tests.
- T4 (S3, S7): layout/domain CSS: apply sidebar zone variable to the sidebar background,
  dark-mode derivation like the other zones.
- T5 (S4): live preview card, updates live with picked colors.
- T6 (S8): verify: lint, typecheck, unit tests, viewports 1366×768 + 1920×1080 (and
  effective ≈1093×600), E2E journey for the new flow; PR with version bump.

## Log

- L1 (2026-12-12, owner, verbatim): "in 'ajustes' page in 'color de la empresa' I'd like to
  improve this option having a color picker square, circle providing the user to select
  whenever scale of color and grade and instead to copy the color code and page it in the
  'zona de encabezado', 'zona del cuero', I'd like that the user select the color and
  having a button that just take the color for the head of the page, as the sidebar has a
  new look style, it'd awesome if the part that show the color in the sidebar u add that
  option to change the color in the part of 'color de la empresa' and recommend me what
  else if its necessary and u think would be awesome to have a look to add to change the
  color".
- L2 (2026-12-12, owner, question answers): sidebar option = "Sidebar background as a 3rd
  zone"; live preview = "Yes, add it".
- L3 (2026-12-12, owner, question answers): extras = per-zone clear buttons only
  ("Per-zone 'clear' buttons, if Im not wrong"); recent colors not requested.
- L4 (agent, 2026-12-12): HEX text field kept visible (already exists; removal would be a
  regression not requested) — S6.
- L5 (2026-12-12, design): three artboards written in `design/color-picker-ajustes/`
  (01-picker-inline, 02-swatch-popover, 03-zonas-first) with a working HSV picker, three
  zone rows (encabezado, cuerpo, sidebar) with Usar/Quitar buttons, live preview card and
  contrast readout; inline JS passes node --check; system tokens only per design/system.md.
  Owner reviews on the canvas and picks a direction; chosen artboard becomes the
  implementation reference (alternatives remain as alternatives).
- L6 (2026-12-16, owner via gentle_design handoff): chose artboard `03-zonas-first.html`
  for implementation; it is the design's Chosen artboard, 01/02 remain alternatives.
- L7 (2026-12-16, implementation evidence): T1 migration
  `20261216230000_ajustes_zona_sidebar` + schema columns (own commit bf26c3b); T2 domain/
  application/actions with sidebar cases (bb734df); pre-commit gga review found a real
  optimistic-lock hole — version-null + existing row silently overwrote a concurrent
  writer's row — fixed to a typed conflict with a unit lock-matrix spec (e897933), and the
  panel now router.refresh() on AJUSTES_CONFLICTO_VERSION per the AGENTS.md conflict rule;
  T3/T4/T5 panel zonas-first + --zone-sidebar hook + zone-sidebar-band + E2E journey
  (ed96b8a). Checks observed: jest 4266/4266 green, tsc clean, lint 0 errors (6 pre-existing
  warnings), prisma validate ok, palette-global audit green after replacing border-white
  with an inline style. Slice boundary recorded at 4 commits (~927 lines); delivery shape:
  single PR, one reviewable chain.
- L8 (2026-12-17, CI evidence): PR #429 opened; three runs observed. Run 1 failed E2E only
  (2 findings: the old <details> collapse is gone by design — journey asserted the new zone
  cards; and applying the mid-dark accent #1A6FB5 as a ZONE color was correctly REJECTED by
  the server — zones must host ink text ≥4.5:1; journey now applies light #E3F2FD to the
  sidebar zone, ee6dad2). Run 2 was 68/69: the last assertion expected an empty string after
  restore, but the computed value is the ratified transparent default pinned by
  globals-token-registry.spec (3da01d9). Run 3 (49941521956) GREEN: lint/types/schema,
  production build, conventional commits, unit tests, version bump guard, prod dependency
  audit, integration (Postgres+RLS), and E2E **69 passed, 0 failed, 0 skipped** (skip guard
  ran). PR ready for the owner's merge decision; after merge, deploy approval + smoke
  required (app/src changed; login/sales untouched → no demo lane run needed).
