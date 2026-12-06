# legal-v1-1 — legal text 1.1 from the boss's answers

Source of every spec: `docs/legal-boss-answers.md` (English record of the boss's Spanish answers, 2026-12-05) and the owner decisions of the same day. The boss is not a lawyer; Q3, Q5, Q7, Q8, Q9 still need a lawyer before selling. Work rule (AGENTS.md): one PR, verify before building, no guess-fix loops.

## Specs

- S1: The controller identity shown in the privacy notice and terms includes the **legal name AND the cedula/RNC** (boss Q2: "Nombre y cedula"), plus the contact email. The cedula/RNC is REQUIRED (no longer optional). Address stays optional. While the project is being built the values stay placeholders (owner 2026-12-05: "Keep the fake values ... pending so we change it before to sells"): add a distinct cedula/RNC placeholder next to `NAMEUSERHERE` / `ADDRESSUSER@EMAIL.COM`, and `pnpm check:legal-entity` (the deploy guard) and the production smoke placeholder check must treat it as a placeholder too (red until real values exist).
- S2: The privacy notice states the rights-request deadline: **30 days** for access, rectification, update, suppression and objection (boss Q4: "30 dias"). Do not invent calendar-vs-business wording; write "30 días".
- S3: The terms name the city of jurisdiction: **Santo Domingo, Distrito Nacional** (boss Q9 "debemos indicar la ciudad", owner default 2026-12-05), keeping "República Dominicana".
- S4: Retention wording is honest about the owner decision "keep everything forever" (owner 2026-12-05): fiscal documents are never deleted; audit rows and login-attempt rows (typed username and IP address) are kept with no deletion deadline; people and clients are deactivated or anonymized, not deleted. No purge job. Do not claim a legal basis the boss did not give.
- S5: Everything else in the texts stays as is (roles, cookies, hosting in the United States, liability cap with its carve-outs, fiscal disclaimer, acceptance log). No new claims from the ambiguous answers (Q3 consent, Q7 transfers, Q8 incident deadline).
- S6: Both documents move to version **1.1** with `vigenteDesde` set to the change date, in `legal-documents.ts`, so the existing acceptance gate asks every user to accept once more and logs the new version. Tests that pin "1.0" or the old wording are updated, not weakened.
- S7: Docs: update `odd/tasks/legal-lawyer-review.md` (mark Q1, 2, 4, 6, 9-12 answered by the boss and which remain lawyer-only), and add a deploy note: after deploying 1.1 the production smoke user `DEMO-prod-smoke` (usuarioId 6, empresa 5) must accept the new version once (the owner chose SQL for that), otherwise the session smoke stops at the terms page; the demo user accepts through the UI.

## Tasks

- T1 [S1-S7] one PR: legal text and version 1.1, placeholder for cedula/RNC, guard and smoke checks, tests, docs. Version bump 0.51.0 (user-visible change to what every user must accept).

## Log

- L1 (owner, 2026-12-05): "1. default. 2. Kept forever. 3. Keep the fake values and keep it in mind to be panding so we change it before to sells."
- L2 (owner, 2026-12-06): "go" to start the legal text after the pricing PRs.
- L3 (boss, Spanish, verbatim): Q2 "Nombre y cedula"; Q4 "30 dias"; Q5 "Siempre."; Q9 "si debemos indicar la ciudad."
