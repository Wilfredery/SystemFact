# table-ux — better-looking, easier-to-read tables across the list screens

Owner request (verbatim, 2026-12-12): "I loved it. Now, I was thinking, Can u improve how the
tables appears in the website? Have a better view, adding a ux better, what do u think?" —
scope delegated: "Which one is the best practical, practice, recent and professional and safe
option that has best view for the users"; process chosen: "Design-first (canvas)".

## Specs

- S1: Tables get a professional, recent-practice view: sticky column headers, zebra striping
  + row hover, alignment discipline (numbers right tabular, text left, actions right),
  horizontal scroll with pinned row identity at small/effective viewports (≈1093px).
- S2: All four improvements ship as ONE cohesive system applied consistently to the list
  screens (the 10 fluid-layout screens), not per-screen tweaks.
- S3: Colors ONLY via registry tokens (palette guard); status keeps its badge pairs
  (`text-warn` on `bg-warn-bg`, `bg-danger/10 text-danger`, success pair); color never
  the only signal — status text labels stay.
- S4: Design-first: brief + 3 directions on the canvas (`design/table-ux/`), owner approves,
  then implementation in reviewable steps (one PR per step like the fluid-layout arc).
- S5: 1366×768 keeps working as today (regression guard); no logic changes — CSS + shared
  table classes/primitives only.

## Tasks

- T1 (S4) Design system re-sync (globals.css changed: --danger-fg) + brief + 3 artboards
  + open canvas for owner approval. [in progress]
- T2 (S1-S3) Implement the approved direction step by step (one PR per step):
  shared table classes → sticky header → zebra/hover → alignment → small-screen scroll.
  [STEP A done 2026-12-12: worker mxjwyi67-4-6jfm + continuation mxjxjxw9-5-n2xy — shared
  recipe components/ui/table-classes.ts; applied to clientes, productos, proveedores,
  compras+CxpPanel, administracion (7 tables), auditoria, caja, cobros board + payment
  history, inventario + movimientos, reportes 4 panels; zebra `even:` per artboard phase;
  sticky header inside viewport-capped internal scroll region; POS cart/print untouched;
  RED→GREEN table-classes.spec.ts (10 tests); full lane 305 suites / 3627 tests; tsc
  clean; lint 0 errors; parent verified 43 class usages in administracion + full lane.
  STEP B (sticky first column, small viewports) pending]
- T3 (S5) Focused tests + full unit lane + palette guards per PR; version bump. [pending]
- T4 (S5) Deploy approval request, prod smoke counts, owner visual check. [pending]

## Log

- L1 (2026-12-12): owner request (L1 quote above) right after the button-color steps shipped
  (v0.65.0 + v0.66.0 both deployed, smoke 12/0/0, demo lane 5/5 twice, counters verified).
  The fluid-layout arc already made the tables full-width (v0.60.0); this continues it with
  readability/UX polish, not layout change.
- L2 (2026-12-12): owner delegated the scope choice (professional/safe = all four improvements
  as one system) and chose design-first on the canvas.
- L3 (2026-12-12): owner saw the canvas and approved continuing; artboard 01 quiet-zebra
  chosen (handoff recorded). Explorer map (mxjvzluy-2-mcd7) found: shared Table primitive
  used by 4 screens, 8 raw-table screens with 4 copy-pasted header recipes; app header is
  sticky at ~60px admin / ~37px non-admin (role-dependent, no CSS var) → the internally
  scrolling region design sidesteps the offset; overflow-x wrapper would otherwise swallow
  the sticky. Worker caught the parent's wrong reportes paths (real files live in
  app/src/modules/reportes/ui/, not the route folder) and stopped before them — surfaces
  corrected and approved; scratch dirs in OS temp cleaned by parent.
