# Unslop noticeable UI findings — focus rings, error copy, gradient keep

> **Status:** IMPLEMENTED + INDEPENDENT VERIFY PASSED (2026-12-22). Commits: `7e066cc`
> (fix + tests), `ce80fa7` (0.87.2 bump), this evidence commit. `Risk: item 3`
> (shared `components/ui` primitives and error boundaries are also used by flows the
> request did not name; additive focus classes, one heading copy change, a non-focusable
> `outline-none` removed) → verified by `gentle-ai-verify` (7/7 PASS, no blockers).
> One PR, PATCH bump 0.87.2.

## Specs

- **S1** (previous session plan, obs 1582, verbatim): "11 noticeable unslop findings (8 focus-removed, 2 oops-error, 1 slop-gradient) - one PR, needs version bump + deploy".
- **S2** (owner AGENTS.md, binding, verbatim): "Run the detector before opening a PR that changes UI under `app/src`: `node ~/.agents/skills/unslop-anything/scripts/detect.js app/src --json` (exit code 2 means findings). Triage every `noticeable` hit and mention them in the PR. `minor` hits are taste: report them, fix only when asked. A PR must not add `noticeable` findings."
- **S3** (owner AGENTS.md, binding, verbatim): "Its taste is not ours. SystemFact is deliberately a plain business app (light surfaces, thin borders, one accent). A finding that only says \"looks like the default theme\" is not a defect. Record brand decisions in `.unslop-anything/chart.md`." / "Never commit `.unslop-anything/` (the reports `review` writes)."
- **S4** (detector `focus-removed`, message/fix verbatim): "Focus outline removed with nothing in its place." / "Keep a visible :focus-visible style in the palette: a 2px outline or ring with an offset." Findings on master 2026-12-22:
  - `app/src/app/(app)/inventario/ajuste/page.tsx:59`
  - `app/src/app/(app)/inventario/movimientos/page.tsx:75`
  - `app/src/app/(app)/inventario/movimientos/page.tsx:115`
  - `app/src/app/(app)/inventario/page.tsx:82`
  - `app/src/app/(app)/inventario/page.tsx:88`
  - `app/src/components/ui/dialog.tsx:60`
  - `app/src/components/ui/dropdown-menu.tsx:38`
  - `app/src/components/ui/dropdown-menu.tsx:43`
- **S5** (detector `oops-error`, message/fix verbatim): "\"Oops\" or \"Something went wrong\": no cause, no next step." / "Say what failed in the product's words and what the user can do: retry, check the connection, contact support." Findings:
  - `app/src/app/global-error.tsx:24`
  - `app/src/shared/ui/error-panel.tsx:26`
  both headings say "Algo salió mal".
- **S6** (detector `slop-gradient`, message/fix verbatim): "Purple, indigo, or pink gradient: the default AI palette." / "Use a flat surface from the theme. Keep a gradient only if it comes from the brand (logo, icon) and record that as a Keep line under Brand in .unslop-anything/chart.md." Finding: `app/src/modules/ajustes/ui/ColorEmpresaPanel.tsx:408` — the functional HSV hue-slider spectrum of the owner-approved color picker (odd/tasks/ajustes-color-picker.md, v0.84.0); keep it with a Brand Keep line in `.unslop-anything/chart.md` and the detector's supported inline ignore directive, not committed chart.
- **S7** (owner AGENTS.md release convention, verbatim): "Every feature/fix/refactor PR carries its own version bump (`app/package.json` + `.release-please-manifest.json` + `app/CHANGELOG.md` edited in the PR's final patch commit)" — PATCH 0.87.2 (fix commits only).
- **S8** (owner AGENTS.md working method, verbatim): "Every PR follows the same steps: plan and task file in `odd/tasks/` → failing test first where applicable → implement → lint, typecheck, tests locally → independent verification when the risk list requires it → PR → CI green → merge → deploy approval request when production is affected → smoke and demo lane."

## Tasks

- T1 [S4, S5] RED tests for the 8 focus-removed and 2 oops-error findings. Route: inline. Commit: 7e066cc
- T2 [S2–S6] Implement the fixes (visible focus ring on the 5 inventory links, dialog popup and menu popup; drop the pointless `outline-none` on the non-focusable menu positioner; error headings that name what failed) + `.unslop-anything/chart.md` Keep line + inline ignore for the hue slider; re-run detector (expect 0 noticeable). Route: inline. Commit: 7e066cc
- T3 [S7, S8] Local checks (lint, tsc, unit), independent verify (`Risk: item 3`), PATCH bump 0.87.2 + changelog, evidence in Log, PR with detector triage. Route: inline; verify: gentle-ai-verify. Commit: ce80fa7 + this docs commit

## Log

- L1 (owner, 2026-12-22, verbatim): "check in context and continue with the next task, I think its about UI"
- L2 (2026-12-22): Reconciled with memory. Detector rerun on master: 42 findings = 11 noticeable (8 focus-removed, 2 oops-error, 1 slop-gradient) + 31 minor (matches the 2026-12-22 baseline). Classified large/high-risk (`Risk: item 3`) because `dialog.tsx`, `dropdown-menu.tsx` and `shared/ui/error-panel.tsx` are shared by flows the request did not name → independent `gentle-ai-verify` required.
- L3 (2026-12-22): T1 RED observed — focused jest run of the 4 touched/guard specs failed 7 new assertions (34 tests total). T2 GREEN — 34/34 pass; detector rerun: 31 findings, all minor, **0 noticeable** (baseline 42 = 11 noticeable + 31 minor); gradient kept with inline `unslop-anything-ignore slop-gradient` directive + untracked `.unslop-anything/chart.md` Keep line. Local checks: `pnpm lint` 0, `next typegen` + `tsc --noEmit` 0, full jest 350 suites / 4389 tests pass, `check-version-bump.mjs origin/master` OK (0.87.1 → 0.87.2), `lint:commits` OK. First commit `7e066cc` passed the pre-commit code review hook; bump commit `ce80fa7`.
- L4 (2026-12-22): Independent `gentle-ai-verify` (mxz85q3x-1-xy5g) — **7/7 PASS, no blockers**: focus styles in palette (5 inventory links + dialog/dropdown popups, positioner outline removed), error headings name what failed + next step and expose digest only, gradient keep recognized and the local chart stays untracked, detector 0 noticeable, tests cover every fixable finding, F0 token guard passes, shared-component regression covered by the full suite and S7 bump matches. Advisories: (a) pre-existing local env-template edit stays uncommitted and out of the PR (owner's file, unread by policy); (b) this task file now committed with the evidence. Verifier's Windows isolated-copy RED probe was aborted by the parent (NTFS `cp -al` "Too many links"); RED evidence above is parent-recorded. Scratch dirs created by the verifier were removed.
- L5 (2026-12-22): RELEASED. PR #461 CI 12/12 green (CI gate pass) → squash-merged as `267f058`; master CI run 51186376372 completed success on `267f058`. `pnpm check:legal-entity` 4/4. First `vercel deploy --prod` failed in 8s with the known transient "Not authorized" (prod list confirmed no deployment created) → retry READY in 35s (`systemfact-8iphnvb9i-wilfrederys-projects.vercel.app`), alias `https://systemfact.vercel.app` confirmed via `vercel inspect`. Production smoke run 51186735045: **12 tests executed, 0 skipped**, success. Demo lane not required (no sales/payments/returns/login change). Annotated tag `v0.87.2` on `267f058` pushed to origin; GitHub Release published: https://github.com/Wilfredery/SystemFact/releases/tag/v0.87.2 (compare `v0.87.0...v0.87.2`).
