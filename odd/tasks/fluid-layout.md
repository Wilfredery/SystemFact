# Fluid layout + hover sidebar (owner request 2026-12-11)

Responsive layout system: content adapts to screen width (no dead margins on
1920×1080; 1366×768 unchanged), grid-based block reflow, icon sidebar with
hover-expand overlay. Design-first: artboards approved by the owner before code.

## Specs

- S1 (owner, verbatim): "Im going to provide .png so u're able to check by
  yourself and understand me better. You can check the file 1920x1080 images
  how the page shows, as u see the both side has empty information, so u should
  rather use those space to privade a better view of the user, i think the best
  way is to have a dinymic resolution to be adapted to the screen size of a screen"
- S2 (owner, verbatim): "TO be more specific with an example look in /cobros,
  the table of 'en mora' doesnt adapted to be seen all the table information"
  — tables must use the available width so ALL columns render fully (Saldo is
  cut to "Sal" today).
- S3 (owner, verbatim): "Another example in ventas the empty space that has
  left and right can be use in a big resolution for example 1920x1080 to add
  the calculator next to totals and cart blocks ... but look in the res
  1366x768, its looks good so u need to be careful and check the pattern"
  — grid reflow: side-by-side on wide, stacked on narrow (owner confirmed:
  "the best way to work with dynamic layout is using grid and depands of the
  size screen the table will stay above or left side").
- S4 (owner, verbatim): "can u improve the dashboard to be interactive, for
  example just show the icons of dashboard, venta, cobros, etc etc and if the
  user put the mouse in any icon of the dashboard the dashboard extend showing
  the name of each page of the dashboard in the left side without moving any
  content just extend above the content of the page, like a hambergue menu"
  — icon rail by default; hover expands as an overlay (no layout shift);
  confirmed: hover-expand only, no pin.
- S5 (owner, confirmed): scope is GLOBAL — one fluid-width pattern applied to
  every (app) screen, not just the examples.
- S6: 1366×768 must keep looking as today (regression guard per resolution).

## Tasks

- T1 (S1-S6) Design system sync: design/system.md + system.html from app/src/app/globals.css. [done: 2026-12-11]
- T2 (S1-S4) Brief + artboards: cobros 1366/1920, venta 1366/1920, sidebar rail hover; open canvas for owner approval. [done: 2026-12-11, 01-system + 4 artboards]
- T3 (S4) Sidebar icon rail + hover overlay (AuthShell); tests. [done: 2026-12-11 PR #342]
- T4 (S1-S2) Fluid container + cobros tables full-width columns; tests. [done: 2026-12-11 PR #342]
- T5 (S3) Venta grid reflow (keypad beside totals on wide); tests. [done: 2026-12-11 PR #342]
- T6 (S1-S6) Full lane: unit + E2E (CI=true for csp walker), PR, CI, merge, deploy approval, smoke counts. [done: 2026-12-11, v0.60.0, smoke 12/0/0 run 48872159707, owner visual check pending]
- T7 (S6) Owner verifies at 1366 AND 1920 that nothing regressed. [blocked: waiting owner visual check]

## Log

- L1 (2026-12-11, owner request verbatim): "Before to process to step to, I'd
  like to ask u and if u're able to improve the resolution of how the things
  looks in different screen for example, I have my laptop(res: 1366x768) and my
  monitor(res: 1920x1080). Im going to provide .png so u're able to check by
  yourself and understand me better. You can check the file 1920x1080 images
  how the page shows, as u see the both side has empty information, so u should
  rather use those space to privade a better view of the user, i think the best
  way is to have a dinymic resolution to be adapted to the screen size of a
  screen u know what i mean? TO be more specific with an example look in
  /cobros, the table of 'en mora' doesnt adapted to be seen all the table
  information, an example like that i mean to be dynamic screen size to be
  adapted for a screen. Another example in ventas the empty space that has left
  and right can be use in a big resolution for example 1920x1080 to add the
  calculator next to totals and cart blocks, u know what I mean? but look in
  the res 1366x768, its looks good so u need to be careful and check the
  pattern to be applied this improve that im telling u, i think with these
  exprasing myself with the images u have an idea how to improve the project,
  right? And can u improve the dashboard to be interactive, for example just
  show the icons of dashboard, venta, cobros, etc etc and if the user put the
  mouse in any icon of the dashboard the dashboard extend showing the name of
  each page of the dashboard in the left side without moving any content just
  extend above the content of the page, like a hambergue menu, do u understand
  me? if u have any question to be clear of what Im trying to let u know just
  tell me or to confirm. tell me what u understood before to start check,
  rechecking and all of that. Check the images btw in fixissue/resolution/ here
  u will see the image in both res."
- L2 (2026-12-11, owner answers to the 3 clarifying questions): calculator =
  grid-based dynamic layout ("depends of the size screen the table will stay
  above or left side") — NOT a new calculator widget; sidebar = "Hover-expand
  only"; scope = "All screens (global)".
- L3 (2026-12-11): owner approved direction on canvas (comment " approved"
  resolved) — artboards 02-cobros-1366/03-cobros-1920/04-venta-1366/05-venta-1920
  chosen as the implemented direction; sidebar rail approved as designed.
- L4 (2026-12-11): implementation note — the shell already rendered full-width;
  the actual dead-space culprits were per-page max-w-* wrappers (venta
  max-w-5xl, cobros max-w-4xl). Fix pattern: content-full on xl+, page keeps
  its own narrower cap for forms where density matters. Venta grid:
  keypad+cash block beside totals at xl+. Cobros tables: table-fixed full-width
  at lg+. Sidebar: 64px icon rail, hover overlay 240px (JS + :hover fallback),
  focus-visible + Escape close, aria-expanded, main untouched.
- L8 (2026-12-12): owner asked whether the sidebar scrollbar is necessary. Answer: the
  SCROLL is (12 items ≈530px vs ≈600px effective height — without it the tail items are
  unreachable, the v0.63.2 bug), the VISIBLE BAR is not. The expanded overlay now hides
  the scrollbar while keeping wheel/trackpad scrolling (VS Code/Slack pattern):
  `[scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden` on the
  nav (harmless while collapsed: overflow-hidden). RED→GREEN in sidebar.spec.tsx; full
  lane 3632 tests; tsc clean; lint 0 errors. PR #357 CI 12/12 → owner "go" → squash-merged
  as master 1a1ef30 (v0.68.2) → master CI green → check:legal-entity 4/4 → vercel deploy
  --prod live → prod smoke 12 passed / 0 failed / 0 skipped (57.6s, run 48942618261).
  No demo lane: shared-chrome presentation change, no sales/payments/returns/login behavior.
