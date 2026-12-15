# UI identity arc: subscription hide + Ajustes + unique UI overhaul

Two- or three-line header: owner-approved 2026-12-15 staged arc to hide the subscription
page, build an Ajustes page (theme + per-empresa brand color), then rebuild the UI into a
unique, non-AI-generic identity. Design before code; Judgment Day on the design before any
code of the theming/restyle work.

## Specs

S1 (owner, 2026-12-15): "I'd like to desable the acces to 'subscription' page, bc we need to
work and as I told u we're going to do it in a future-version of the project." — Decided
scope via questionnaire: "Full hide, keep export API" — remove the Suscripción menu entry,
redirect `/suscripcion` to the dashboard, hide the subscription banner; the
`suscripcion/exportar-datos` API route STAYS alive. This overturns the 2026-12-13 decision
"page STAYS in the admin side menu and stays viewable; payment actions shown DISABLED".

S2 (owner, 2026-12-15): "I'd like to add a 'ajustes' page to provide every user the
information the username, rol, change the page theme into dark/light button" — dark/light
theme toggle per user; the CSS architecture in `app/src/app/globals.css` already anticipates
it ("future switch flips this one selector", `.dark` block present, no FOUC design).

S3 (owner, 2026-12-15): per-empresa brand color, ADMIN-ONLY ("Per empresa, admin-only" was
the chosen option), with an htmlcolorcodes.com-style picker (visual picker + HEX input +
shades/harmonies) and a "restore default" button. Owner added: "I like the recommendation
but it would be awesome if we provide the free to change it in other spot (header, body,
etc, etc)" — agreed model: ONE brand color derived across zones by default, PLUS optional
per-zone overrides (buttons, header, body, footer) for admins who want full freedom.
Security rule: stored value is a server-validated hex string applied via CSS variables
only — never raw CSS injection; warn on WCAG contrast failures.

S4 (owner, 2026-12-15): staged plan accepted — Stage 1: subscription-off PR + design
foundation (artboards + design/system.md + Judgment Day on the design). Stage 2: Ajustes
page as pilot built on the new design system. Stage 3: full restyle arc after the feature
set is complete and before launch — one screen family per PR, E2E green each step, verified
at 1366x768, 1920x1080 AND the owner's effective ~1093x600 viewport.

## Tasks

- T1 [S1] Hide subscription page: menu entry, route redirect, banner unmount; keep
  exportar-datos; update affected tests; version bump; PR. Route: inline.
- T2 [S4] Design foundation: gentle-design canvas, design/system.md, artboards, JD on the
  design before any code. Route: design skills + canvas, then JD (judgment-day skill).
- T3 [S2,S3] Ajustes page pilot: user info (username, rol), dark/light per user, brand
  color per empresa (admin-only) + zone overrides + restore default. Route: feature PR on
  the new system; JD already burned on design.
- T4 [S4] Full restyle arc. Route: screen-family PRs, E2E green each, multi-viewport
  verification.

## Log

L1 (2026-12-15, owner request verbatim): "1- I'd like to desable the acces to 'subscription'
page, bc we need to work and as I told u we're going to do it in a future-version of the
project. 2- I'd like to add a 'ajustes' page to provide every user the information the
username, rol, change the page theme into dark/light button, aswell add a htmlColorCode
that the user can change the color of the buttons, head, body, footer... U know every
company has their own color so maybe the will like to add the own color selection and I
think the best UX/UI is to add the htmlColorCode like this page that has the option:
https://htmlcolorcodes.com/ with a button that the user can set it again as default(as we
have the color right now in light/dark) ... 3- I'd like to do a huge improve in the
frontend project, to get a unique, comfortable and easy style to dont feel that was done
by AI the project."
L2 (2026-12-15, decisions): Full hide + keep export API; brand color per empresa
admin-only; brand color + optional zone overrides; staged plan accepted. Engram mirror:
odd/ui-identity-arc/tasks.
L3 (2026-12-15, T1 shipped): PR #402 squash-merged e548608 (v0.74.0, commits 165b220
delete + d6448f5 bump + c12dfb8 CSP-walker contract), PR #403 squash-merged 5d0b58e
(prod-smoke redirectTo contract). Deployed systemfact-2t8h779ho after owner approval;
prod smoke 12 passed / 0 skipped. Two stale smoke contracts fixed in-arc (local CSP
walker, prod session smoke); lesson: grep accents when sweeping pinned contracts.
L4 (2026-12-15, T2 design written): design/ui-identity/ — three directions on the same
/cobros board at 1366x768: 01-libro-mayor.html (ledger double rules + stamp chips),
02-mostrador.html (accent band + big numerals), 03-tinta-sello.html (perforated receipt
strip + dotted grid). design/system.md re-synced 2026-12-15 (tokens byte-identical; delta
was the button-cursor base rule). JD on the design BEFORE any theming code (S4).
L5 (2026-12-15, owner chose 03-tinta-sello + JD round 1): handoff recorded (gentle_design,
chosen artboard; 01/02 are alternatives). JD r1: 6 confirmed pairs (1 CRITICAL JD-B-001
token fork) + 4 suspects; owner approved fix round 1. JD-B-001 fixed by jd-fix-agent
(re-keyed to the 15 ratified values, AA re-verified); 6 warning/info pairs fixed inline
(accent pair rule + zone hooks --zone-header/--zone-body; serif decision recorded in
design/system.md Typography with bundled Source Serif 4 candidate and tnum caveat;
<=1100px collapsed 64px icon rail + nowrap relaxation + 1093x600 layout math; pagination
+ bucket chips + Parcial + correlativo link + empty state; perforation die-cut >=3:1
light/dark + dark mini-render; middle-dot strings removed; subline count = 94). Scoped
re-judgment: JD-B clean; JD-A one fix-caused WARNING suspect (accent-pair rule validates
only accent vs accent-fg — a pale legal accent can still fail focus-ring/link contrast
vs surface; the Ajustes implementation MUST validate/derive a surface-safe accent too).
Also carried: artboard pagination models 8/page vs production default 25/page (94 docs
→ 4 pages) — align at implementation. JUDGMENT: APPROVED. Implementation slices: PR A
= identity foundation (bundled serif token, zone hooks, header de-dotting) + shell
chrome; PR B = /cobros board restyle. Suspects carried into implementation: sticky
header dotted rule under border-collapse (use separate + per-cell borders or shadow),
search copy must match real search (nombre o # factura, NOT RNC), hover must not mask
selection, dotted separators >=3:1.
L6 (2026-12-15, identity rollout SHIPPED): PR A #404 squash-merged c7abc54 (v0.75.0:
Source Serif 4 bundled via next/font + --font-serif token, --zone-header/--zone-body S3
hooks with the validated-accent contract, header de-dotted to empresa + Sucursal tag,
accent nav marker/focus rings, globals-token-registry.spec.ts lock). PR B #405
squash-merged c8745bb (v0.76.0: cobros board dotted separators border-separate + sticky
rule, restrained 10px perforation band, serif correlativo, labeled chips, quiet
pagination, hover/selection distinct). Independent verify passed PR A (token integrity,
DOM invariant, responsive invariants, computed contrast). Both deployed with owner
approval: qcj296she (v0.75.0) and q7qcjbn2v (v0.76.0), prod smokes 12/0 both. Carried
into T3 Ajustes pilot: accent must be validated against SURFACE too (not only vs
accent-fg); zone overrides attach at --zone-header/--zone-body; S2 toggle flips the
.dark class (server-set or client preference, no FOUC); Ajustes screen needs its own
artboard + JD BEFORE code (settings write paths = auth-adjacent).
