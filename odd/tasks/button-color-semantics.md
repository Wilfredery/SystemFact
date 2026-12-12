# button-color-semantics — button color so the action is identifiable

Owner request (verbatim, 2026-12-12): "Go with the full plan but not only red, green, same orange
and blue can be add or wdyt? Step by step" — approving the semantic button-color plan, extending it
with blue/orange, delivered step by step (one PR per step).

## Specs

- S1: Colors identify the action semantically: green = primary, red = destructive,
  amber/orange = warning, blue = informational non-mutating, neutral = secondary/nav.
  Owner words: "adding color to identify the actions that does from the project".
- S2: Color is never the only signal — the label text always carries the meaning.
- S3: All combinations keep WCAG AA contrast; colors only via tokens registered in
  `app/src/app/globals.css` (light + dark blocks) — the palette guard
  (`palette-global.spec.ts`) must stay green.
- S4: Fix the broken pair: POS "Void sale" is red text on the green primary fill
  (`PosScreen.tsx:627-631`) — must become a destructive button.
- S5: `destructive` variant becomes a solid red fill (white text); row-level destructive
  actions use a red outline variant, not ad-hoc `text-danger` overrides.
- S6: Unambiguous action buttons that are currently identical neutral gray get their
  semantic color: Confirmar/Recibir (compras) → green; "+ Nueva sucursal" → green
  (matches the other "+ Nuevo" primaries); row Desactivar/Anonimizar/Cancelar compra → red outline.
- S7 (step 2, separate PR after step 1 merges): blue on informational actions
  (Ver detalle, Estado de cuenta, Ver historial) + amber standardized on
  (nota de crédito, Devolver). Owner: "same orange and blue can be add", "Step by step".

## Tasks

- T1 (S3-S5) Tokens + variant: add `--danger-fg` (and red-outline variant) in globals.css
  light+dark; `destructive` solid red; RED test first. [done: RED→GREEN, 2026-12-12,
  components/ui/__tests__/button-variants.spec.ts]
- T2 (S4) POS "Void sale" → destructive variant; keep "Keep sale" outline. [done: RED→GREEN,
  2026-12-12, confirm-ui.spec.tsx pins bg-danger/text-danger-fg, no bg-accent]
- T3 (S6) Apply semantics to gray action buttons (compras Confirmar/Recibir, + Nueva
  sucursal, row destructive across maestros/admin). [done: 2026-12-12 — compras Confirmar/
  Recibir green + Cancelar red, admin Nueva sucursal green + Desactivar rows red,
  maestros Desactivar/Anonimizar red, DraftList Cancel/Void rows destructive-outline]
- T4 (S2-S6) Focused tests + full unit lane; update pinned class specs where they assert
  the old colors. [done: 2026-12-12 — 304 suites / 3614 tests pass, tsc clean, lint 0 errors
  (4 pre-existing warnings untouched by this change)]
- T5 (all) PR, CI green, merge, version bump (touches app/src → bump required).
  [DONE 2026-12-12: PR #352 (306d9ba) CI 12/12 green → owner approved full chain →
  squash-merged as master 9782413 → master CI green → check:legal-entity green →
  vercel deploy --prod live (first attempt hit CLI "Not authorized" on the write call
  while whoami/ls read fine; --yes retry deployed clean) → prod smoke 12 passed /
  0 failed / 0 skipped (49.5s, run 48922180769) → demo lane run 48922364317 5/5
  (cash B02 + debit, credit B01 + partial cobro on estado de cuenta, B04 return +
  restock, CSP walk 22 pages clean, 0 skipped) → DB counters verified read-only:
  B01 secuenciaActual 50 (50 left), B02 156 (44 left), B04 243 (57 left), vigencia
  2027-12-31 — each advanced exactly one, none near the 90% threshold]
- T6 (S7) Step 2 PR: blue info + amber standardization. [DONE 2026-12-12: PR #353
  (7e480d3, v0.66.0) CI 12/12 green → squash-merged as master 6d2363f → master CI
  green → check:legal-entity 4/4 → vercel deploy --prod live → prod smoke 12 passed /
  0 failed / 0 skipped (46.6s, run 48924946980) → demo lane run 48925116812 5/5
  (CSP walk 22 pages clean, 0 skipped) → DB counters verified: B01 51 (49 left),
  B02 157 (43 left), B04 244 (56 left), vigencia 2027-12-31 — each advanced exactly one.
  Includes the CxC board transport-error hang fix (L4). Remaining: owner visual check]

## Log

- L1 (2026-12-12): audit by gentle-ai-explore (task mxjshshczs… map button styles): shared
  `components/ui/button.tsx` exists with variant set; ~50/50 usage split; `CLASE_BOTON`
  duplicated in 7 files (deliberate per comment — dedup is OUT of scope here); destructive
  variant used in only 5 places; POS void-sale renders danger text on accent fill;
  palette guard scans all app/src tsx for raw palette/hex.
- L2 (2026-12-12): owner approved full plan, extended with blue/orange, step by step.
  Blue/orange belong to step 2 to keep one PR per step.
- L3 (2026-12-12): implementation evidence — RED→GREEN on components/ui/__tests__/
  button-variants.spec.ts (destructive solid + destructive-outline) and confirm-ui.spec.tsx
  (void dialog bg-danger/text-danger-fg, not bg-accent); full lane 304 suites / 3614 tests;
  tsc clean; lint 0 errors; pre-commit review PASSED; PR #352 CI 12/12 green.
  Pre-existing warnings untouched (venta-ui.spec unused container, coverage reports, tools script).
- L4 (2026-12-12): step-2 pre-commit review FAILED on a REAL pre-existing bug the file scan
  surfaced: CxcBoardScreen's consultar()/mount fetch had no error handling — a transport throw
  left the board on "Cargando…" forever. Fixed in this PR (RED→GREEN test in cobros-ui.spec.tsx):
  try/catch reaches the error branch with the new module-local CONEXION_FALLIDA transport code
  (cobros/http/validations.ts, mirroring the devolucion convention), cargando resets, and the
  stale-response guard (ultimaSolicitud ref, ComprasScreen convention) covers navegación/search.
  Mount effect keeps the PosScreen .then-callback convention (react-hooks/set-state-in-effect).
