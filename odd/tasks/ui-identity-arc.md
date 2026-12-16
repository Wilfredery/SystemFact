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
L7 (2026-12-15, T3 Ajustes artboard written): design/ajustes/01-configuracion.html — one direction in the ratified tinta-sello identity (canvas opened for owner review). S2: username/rol labeled values, Claro/Oscuro segmented control with CSS-only live preview swapping the 15 ratified dark tokens. S3: admin-only company-color picker (5 suggested swatches, all pass accent-vs-fg AA + light-surface rule; dark-mode server pass documented), accent-pair readout + Contraste verificado badge, Restaurar valor predeterminado, collapsed zone-overrides section wired to --zone-header/--zone-body/--zone-footer (third hook is a proposal for the implementation PR). Browser-verified: no overflow at 1366x768 / 1093x600 (64px rail) / 1920x1080; dark preview recomputes derived tokens. NEXT: owner review on canvas, then JD on the Ajustes design BEFORE code (settings write paths = auth-adjacent), then the implementation PR(s).L8 (2026-12-15, owner ordered Ajustes implementation): canvas handoff recorded (gentle_design, chosen artboard ajustes/01-configuracion.html). JD on the Ajustes design BEFORE code per standing order; key feasibility fact for judges: since run-5 v0.73.19, RLS makes EMPRESA writes bootstrap-only — the per-empresa color therefore needs its own RLS-guarded write path (e.g. a PERSONALIZACION/CONFIGURACION table admin-only), not a tenant-writable EMPRESA column. Implementation plan after APPROVED: migration (own commit) + pure domain validation (luminance pair + surface check) + Server Actions (guardarTema per user, guardar/restaurar color admin-only, withTenantTransaction) + theme applied server-side pre-paint (no FOUC) + nav entry + E2E journey + prod-smoke contract update.L9 (2026-12-15, Ajustes JD closed ESCALATED -> owner decided): JD r1: 2 parent-verified CRITICALs (theme RLS wall: USUARIO writes admin-only; zone floor format-only) + 4 confirmed pairs + suspects; owner approved fix round 1. Fixed (PREFERENCIA_USUARIO self-write path + pre-paint .dark; zone contrast floor; storage model PERSONALIZACION_EMPRESA; dual-registry accent pass; radiogroup; hook defaults transparent; footer zone dropped YAGNI; save affordance; role=alert). Re-judgment r1: fix-caused CRITICAL JD-A-201 — the two-registry 4.5:1 zone floor is mathematically unsatisfiable (max 3.40:1 vs both inks). Round 2 (final): per-registry zone contract with server-derived dark counterparts (zona*HexOscuro columns) + accentOscuroHex derivation + best-of-candidates fg rule + single screen-level alert region + SR announcement + S2 comment sweep + CONFIGURACION_EMPRESA evaluated/rejected. Re-judgment r2 (terminal): JD-B CRITICAL — dark-registry fg recomputation unsatisfiable with candidates {blanco, --ink} (ratified dark pair uses #1a1a1a, not enumerated); JD-A WARNING — zone floor misses --ink-muted in the header zone; fast-path constant wrong (0.179 -> 0.229); aviso direction; assertive severity. Budget exhausted -> JUDGMENT: ESCALATED. Owner chose: apply the 5 deterministic corrections (per-registry fg candidates incl. dark #1a1a1a — makes every derived pair AA and covers the ratified fallback; header-zone --ink-muted floor both registries; crossover L≈0.229 + dead band [0.183,0.284]; direction-neutral rejection aviso; polite live region, assertive only on failure). Applied by parent worker; nested-comment defect found+fixed (header comment leaked to render). DESIGN PHASE CLOSED. Implementation plan: PR-1 migration (PREFERENCIA_USUARIO usuarioId PK tema CLARO/OSCURO self-write RLS; PERSONALIZACION_EMPRESA empresaId PK accentHex/accentFgHex/accentOscuroHex/zonaHeaderHex/zonaBodyHex/zonaHeaderHexOscuro/zonaBodyHexOscuro nullable server-written, admin-only write RLS, version lock) + pure domain validation module (the WCAG arithmetic as unit-tested TS); PR-2 Server Actions (guardarTema, guardarColorEmpresa admin-only, restaurar) + theme pre-paint via layout + Ajustes page + nav entry + E2E journey + prod-smoke contract entry.L10 (2026-12-15/16, T3 Ajustes pilot SHIPPED): PR-1 #408 squash-merged 4def65c (v0.77.0: migration 20261215230000_ajustes_preferencias in own commit — PREFERENCIA_USUARIO self-write + PERSONALIZACION_EMPRESA admin-only, verify-rls extended; pure domain module with 40 RED-first tests pinning the JD arithmetic). PR-2 #409 squash-merged cb5b87a6 (v0.78.0: Server Actions withTenantTransaction + admin gate before parse [regression probes pin the order + cookie-only-after-success], sf-tema cookie v0.73.20 contract, theme pre-paint via root layout with explicit-CLARO mirror, read-time validated CSS variables with injection-payload tests, /ajustes page with single persistent alert region, shell nav entry all roles, E2E journey + prod-smoke /ajustes entry). Independent security verify: all MET, zero blockers. Login cookie seeding = documented one-line follow-up. Deploy: owner approved; migration applied to prod via Supabase MCP (one rollback on wrong-hash ledger insert sha384-vs-sha256 — transactional, corrected; live catalog verified: 2 tables, RLS forced, 6 policies, ledger row), legal check passed, deployed systemfact-ni2wrtbe1, prod smoke 12/0 with /ajustes in the every-page walk. No demo lane (no sales/payment/return/login flow change). T3 COMPLETE.L11 (2026-12-16, T4 arc SHIPPED + demo-lane saga): test/e2e assess cleanup #411 6414ac9 (condition waits + exact prefill assertion; findings: login-helper reload P1, integration toBeTruthy cluster P1, venta-pos helper P2 — follow-ups). Restyle families: #412 8e2ca21 v0.79.0 (dashboard + SHARED TABLE RECIPE: border-separate, dotted TD, sentence-case TH — 16 consumers), #413 a55d719 v0.80.0 (venta POS + ALL copy Spanish, 2xl grid byte-identical, 6 out-of-surface selector syncs), #414 2e98773 v0.81.0 (cobros sub-screens: PAGADA pair fix, serif document h1s, smoke heading synced in-arc), #415 c4b16a7 v0.82.0 (reportes: role-based panel hierarchy replaces 6 identical SaaS cards), #416 09d563b v0.83.0 (caja+compra). Deployed cnob5p1qa with owner approval (one transient vercel Not authorized, verified + retried per lesson); prod smoke 12/0. DEMO-LANE SAGA (4 stale-pin rounds, each failure deeper): #417 2331738 guard -> exact equality on dedicated empresa-nombre element (strengthening; old startsWith accepted prefix-only names), #418 fd484c8 spec selectors (heading/combobox/drafts/option label), #419 643a674 the WHOLE pos.ts helper (40/40 structural cross-check vs current sources), #420 c6b56f4 + #421 bbd2e0b default-client visible-state assertions (hidden option -> combobox empty + contado note resolves only with a profile), #422 83bc5d7 the lane's own CSP walker gets the /suscripcion redirect contract (third walker, same lesson). FINAL demo run 49728947870: 5/5 GREEN — fiscal flow exercised end to end against the Spanish app (B02 debit, B01 partial cobro, B04 restock). DB counters read: demo empresa 371 ventas / 143 facturas (68 B01 / 75 B02) / 61 NC B04 — series alive. Tags+releases v0.79.0-v0.83.0 published (v0.83.0 Latest). text-muted dead class in ClienteSelector noted as follow-up. T4 COMPLETE.L12 (2026-12-16, follow-up batch): #424 7a30648 v0.83.1 (text-muted dead class -> text-ink-muted, 0 remaining). #425 0d415b8 (assess P1 upgrades: login helper asserts the action's real single-redirect landing — no hard reload; integration print test exact values incl. itbis 18.00; venta-pos esperarDesenlace expect.poll). PR-C: login sf-tema seed — the login audit transaction reads PREFERENCIA_USUARIO (savepoint-isolated self-read) and the action seeds sf-tema with the Ajustes contract after the SUCCESS verdict; no row = no cookie; read/seed failure logs and never blocks login; failed logins never seed. RED 11 failed observed -> GREEN 90; suite 341/4259. tema.ts docblock updated. Pending: independent verify (auth), merge, deploy approval covering v0.83.1+v0.83.2.L13 (2026-12-16, follow-up batch SHIPPED): #424 7a30648 v0.83.1 (text-muted -> text-ink-muted, sweep 0 remaining), #425 0d415b8 (assess P1 upgrades: login helper asserts the real single-redirect landing; integration print test exact values; venta-pos expect.poll), #426 f1229e5 v0.83.2 (login sf-tema seed: savepoint-isolated read in the audit tx, seed after success verdict only, no row = no cookie; order + placement probes from the independent verify, which found all security items MET). Deployed dhi53mmep with owner approval + demo lane (login flow touched): smoke 12/0, demo 5/5, counters 377 ventas / 145 facturas (69 B01) / B04 series moving. Tags+releases v0.83.1+v0.83.2 published (v0.83.2 Latest). FOLLOW-UP BATCH COMPLETE; open follow-ups: savepoint real-Postgres integration case (CI), Paddle arc parked, pre-launch full audit before the first sale.