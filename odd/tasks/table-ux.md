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
  STEP B done 2026-12-12: worker mxjyl7p0-6-w328 — pinned first column (sticky left-0
  + inset hairline) on 16 tables across 12 screens, unconditional (artboard pins in both
  demos; CSS cannot detect overflow); `bg-inherit` composes through zebra/hover only over
  an opaque row (CLASE_TABLA_TR gained explicit `bg-surface` base, probe-verified);
  tables without horizontal overflow skipped with reasons; POS/print untouched; RED→GREEN
  (spec 5 failed → 14/14); full lane 305 suites / 3631 tests; tsc clean; lint 0 errors.
  Step-B pre-commit review FAILED on a second pre-existing transport bug (same class as
  the board one): DetalleFacturaScreen had no .catch and no stale guard — a throw hung
  "Cargando factura…" forever and a slow mount fetch could overwrite a post-payment saldo.
  Fixed RED→GREEN (cobros-ui.spec.tsx): ultimaSolicitud guard + CONEXION_FALLIDA catch,
  mirroring CxcBoardScreen; shared transport message neutralized ("la información").
  Full lane re-run: 3632 tests green.
- L5 (2026-12-12): STEP B DEPLOYED AND VERIFIED. PR #355 CI 12/12 → owner approved
  (merge+deploy chain) → squash-merged as master ad8f3a7 (v0.68.0) → master CI green →
  check:legal-entity 4/4 → vercel deploy --prod live → prod smoke 12 passed / 0 failed /
  0 skipped (47.2s, run 48938359113) → demo lane run 48938546167 5/5 (CSP walk 22 pages
  clean, 0 skipped) → DB counters B01 53 (47 left), B02 159 (41 left), B04 246,
  vigencia 2027-12-31. TABLE FEATURE DELIVERED end to end; remaining: owner visual check
  at 1366/1920 (T7) — tables, buttons, sidebar, POS included.
- L6 (2026-12-12): OWNER CORRECTION after seeing it live: "each one has scroll bar and
  doesnt looks good... tables looks completely depends of the screen sizes". Parent's
  judgment accepted by the owner's directive: the internal vertical cap is RETIRED —
  with 25 rows/page it put a second (table) scrollbar on nearly every list at the
  owner's screen heights, competing with the page scrollbar. Tables size naturally
  again (page = the single vertical scroll context); horizontal overflow handling and
  the pinned identity column (step B) stay; the sticky header is retired with the cap
  (stickiness required that internal scroll — the honest trade). RED→GREEN in
  table-classes.spec.ts (3 assertions rewritten to natural-height expectations + POS
  cart natural-height pin); full lane 3632 tests, tsc clean, lint 0 errors. Local E2E
  not run on this machine (local Supabase stack not provisioned) — the PR's CI lane
  runs the full E2E suite against the runner as usual.
- L7 (2026-12-12): CORRECTION DEPLOYED AND VERIFIED. PR #356 CI 12/12 → owner "Go" →
  squash-merged as master 0f964e1 (v0.68.1) → master CI green → check:legal-entity 4/4 →
  vercel deploy --prod live → prod smoke 12 passed / 0 failed / 0 skipped (56.0s, run
  48940810740). No demo lane: presentation-only change, no sales/payments/returns/login
  behavior touched (venta has 0 CLASE_TABLA hits). Tables feature closed pending the
  owner's live visual check at both resolutions (T7).
- T3 (S5) Focused tests + full unit lane + palette guards per PR; version bump. [pending]
- T4 (S5) Deploy approval request, prod smoke counts, owner visual check. [pending]

## Log

- L1 (2026-12-12): owner request (L1 quote above) right after the button-color steps shipped
  (v0.65.0 + v0.66.0 both deployed, smoke 12/0/0, demo lane 5/5 twice, counters verified).
  The fluid-layout arc already made the tables full-width (v0.60.0); this continues it with
  readability/UX polish, not layout change.
- L2 (2026-12-12): owner delegated the scope choice (professional/safe = all four improvements
  as one system) and chose design-first on the canvas.
- L4 (2026-12-12): STEP A DEPLOYED AND VERIFIED. PR #354 CI 12/12 → owner approved the
  chain → squash-merged as master bb335ce (v0.67.0) → master CI green → check:legal-entity
  4/4 → vercel deploy --prod live → prod smoke 12 passed / 0 failed / 0 skipped (47.2s,
  run 48934504537) → demo lane run 48934667025 5/5 (CSP walk 22 pages clean, 0 skipped)
  → DB counters B01 52 (48 left), B02 158 (42 left), B04 245, vigencia 2027-12-31.
  Slice was ~960 authored lines (one recipe across 19 screens) — flagged in the PR body
  with review-focus spots; GGA pre-commit review PASSED.
- L3 (2026-12-12): owner saw the canvas and approved continuing; artboard 01 quiet-zebra
  chosen (handoff recorded). Explorer map (mxjvzluy-2-mcd7) found: shared Table primitive
  used by 4 screens, 8 raw-table screens with 4 copy-pasted header recipes; app header is
  sticky at ~60px admin / ~37px non-admin (role-dependent, no CSS var) → the internally
  scrolling region design sidesteps the offset; overflow-x wrapper would otherwise swallow
  the sticky. Worker caught the parent's wrong reportes paths (real files live in
  app/src/modules/reportes/ui/, not the route folder) and stopped before them — surfaces
  corrected and approved; scratch dirs in OS temp cleaned by parent.
