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
