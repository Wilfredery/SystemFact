# ux-buttons-clientes-reportes — pointer cursor, button colors, Clientes action menu, Reportes categories

Owner-requested UX arc (2026-12-12), delivered one PR at a time, strictly in sequence.
Owner: "Perfect, do step by step, when its needed, check,recheck, audit and evaluate before implements."

## Specs

- S1: "Check all the button that has action of cursor: pointer." Every enabled button shows the pointer cursor; disabled ones show not-allowed.
- S2: "Check if all the button has a color, bc I saw buttons that doesnt has any color." Every button has a visible color, hover, focus and disabled state (via `<Button>` variants or equivalent tokens; palette guard stays green).
- S3: "buttons from "clientes" pages i think would be awesome if has a dynamic buttons for example "editar|>" or something like that, but when the user press ">" expand to select "Desactivar, anonimizar, exportar datos" and the user can select whichever wants". Split button: main Editar + a menu (Exportar datos, Desactivar, separator, Anonimizar in red). Menu never acts directly: Desactivar/Anonimizar keep their confirm dialogs; server-side role checks unchanged.
- S4: "I think if u add a filter category in "reportes" page to organize per category with a little, easy and understadable subtitle for the user press I think its going to be a huge UX". Category headers + one-line subtitle per category on the Reportes tabs; role-gated (Cobrador sees only Cobros y pagos).
- S5: "Add the PR 4 to implements and the gaps that u found": Reactivar cliente (does not exist today), typed confirmation for Anonimizar (irreversible), confirm audit rows for desactivar/anonimizar, hide Anonimizar on already-anonymized rows, remove dead "proximamente" reportes code, fix the dashboard permission-matrix comment.
- S6: "Check, recheck, audit and evaluate ... professional, best and recent practice, safe and security." Verify visually with Playwright + local Supabase stack/docker at 1093x600, 1366x768, 1920x1080 (computed styles, not eyeballs).

## Tasks

- T1 (S1,S2,S6) PR 1 — global pointer/not-allowed rule + CLASE_BOTON* constants and raw buttons onto `buttonVariants` + guard test (button-cursor.spec.ts). [done 2026-12-12: RED 4/5 → GREEN; jest 307 suites pass; eslint 0 errors; tsc clean; in-browser computed styles at 1093x600/1366x768/1920x1080 on 9 screens = 0 offenders; e2e clientes+compras+gate 7 passed; v0.68.4. Report tabs left for PR3]
- T2 (S3,S6) PR 2 — Clientes split-button menu (@base-ui/react/menu) + journey E2E. [pending]
- T3 (S4,S5,S6) PR 3 — Reportes categories + dead-code/comment cleanup. [pending]
- T4 (S5) PR 4 — Reactivar cliente, typed confirmation for Anonimizar, audit check, hide Anonimizar when anonymized. High-risk review (irreversible data effects): own commit, independent verify. [pending]

## Log

- L1 (owner, 2026-12-12): "I have an idea: 1-Check all the button that has action of cursor: pointer. 2- Check if all the button has a color, bc I saw buttons that doesnt has any color. 3- buttons from "clientes" pages i think would be awesome if has a dynamic buttons for example "editar|>" or something like that, but when the user press ">" expand to select "Desactivar, anonimizar, exportar datos" and the user can select whichever wants, I think will be have a better UX, what do u think or u have a better option? 4- I think if u add a filter category in "reportes" page to organize per category with a little, easy and understadable subtitle for the user press I think its going to be a huge UX, what do u think? COnfirm me if u understand. Check, recheck, audit and evaluate so u can provide me a better professional, best and recent practice, safe and security."
- L2 (owner): "Remember if u need it u can work local-stack as u done in the last sessions and docker."
- L3 (owner): "Perfect, do step by step, when its needed, check,recheck, audit and evaluate before implements. Add the PR 4 to implements and the gaps that u found that its need to be worked, pls. U have my approval as the others session use playwright and docker to double check, pls. How u worked I'd like cause it helps a lot. Remember to work each PR before adding another PR step by step as I say always."
- L4 (audit, 2026-12-12): Tailwind 4 preflight sets no cursor on buttons; no `cursor-pointer` anywhere in src; 55 raw `<button` in 22 files; Clientes row actions at ClientesScreen.tsx:359-395; Reactivar absent; catalogo has 14 reports, family headers not rendered.
