# legal-identity-v1-2 — real legal identity, RNC optional, legal text 1.2

Branch: `feature/legal-identity-v1-2` (from `master`, after docs PR #318 merges).

## Specs

- S1: Owner (2026-12-10): "I have the name and the emailaddres that u can add" → legal name
  `ShineTechData`, contact email `contact@shinetechdata.com` in `legal-documents.ts`, replacing
  `NAMEUSERHERE` and `ADDRESSUSER@EMAIL.COM`.
- S2: Owner (2026-12-10, ask_user answer): "The boss doesnt have an rnc and dont want to give the
  cedula, is it a way to dont be added and just to have the name of the company and the email
  address?" → `rnc` becomes OPTIONAL, treated exactly like `direccion`: `string | null`, checked by
  `camposIdentidadPendientes` only when set, printed by `describirTitular` only when set, dropped
  from the required rows of `legal-entity.deploy-guard.ts`. `null` = unset; a set-but-empty or
  placeholder value still counts as pending.
- S3: Both legal documents bump to version `1.2`, `vigenteDesde` `2026-12-10`; users re-accept once
  (existing acceptance gate). No wording change beyond the identity block.
- S4: `pnpm check:legal-entity` must be GREEN with the shipped entity, and the production smoke
  placeholder checks on `/privacidad` and `/terminos` (`app/e2e-prod/public-smoke.spec.ts`) pass,
  closing issue #307.
- S5: Version bump MINOR (`app/package.json` 0.52.0, `.release-please-manifest.json`,
  `app/CHANGELOG.md`), written with no BOM. AGENTS.md deploy-section note updated.

## Tasks

- [x] T1 (S1, S2) `legal-documents.ts`: entity values, `rnc` optional, guard + describir + campos updated, tests updated (own behavior unit).
- [x] T2 (S2) `legal-entity.deploy-guard.ts`: rnc dropped from required rows; optional-when-set check added.
- [x] T3 (S3) versions 1.2 / 2026-12-10; `legal-pages.spec.tsx` asserts name and RNC-only-when-set.
- [x] T4 (S5) version bump 0.52.0 + CHANGELOG + AGENTS.md note.
- [x] T5 Deploy approval (owner pre-authorized the chain 2026-12-10) → deployed `6bf8d4b` as `dpl_3X7tA2R5J1rwtTDhpcwtjfFuRwGC` → smoke user accepted 1.2 by SQL (rows verified) → prod smoke **12 passed / 0 failed / 0 skipped** (run 48635271482) → issue #307 closed → demo lane run 48635684971 green (demo user accepted 1.2 via UI; NCF B01 48, B02 154, B04 241) → tag + release **v0.52.0**. Route: parent, owner approval.

## Log

- L1 (2026-12-10): owner pasted the round-2 boss answers and the legal name/email; decided to proceed without a lawyer and to make the cedula/RNC optional. Recorded in `docs/legal-boss-answers.md` and AGENTS.md (docs PR #318).
- L2 (2026-12-10): the displayed name is `ShineTechData` (owner: "Its ShineTechData").
