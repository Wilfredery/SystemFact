# Clean the version-bump guard's unused-variable lint warning

> **Status:** IN PROGRESS (2026-12-23). `Risk: item 5` (delivery pipeline: edits
> `app/tools/scripts/check-version-bump.mjs`, a CI judge file → PATCH bump required).
> CI-only: no production deploy. Independent `gentle-ai-verify` required.

## Specs

- **S1** (owner, 2026-12-23, verbatim): "Go with the clean, save in memory and close session when u finish, pls"
  - "the clean" = the offered small `manifestBase` warning cleanup in the version-bump guard (untracked `Factura/`, `fix/`, `design/*`, `.tmp-jd-dispatch*.md` are not deleted without per-path owner instructions).
- **S2** (CI lint output, 2026-12-23, verbatim): `app/tools/scripts/check-version-bump.mjs:164:29 warning 'manifestBase' is assigned a value but never used @typescript-eslint/no-unused-vars`. Remove the unused binding only; behavior of `versionIncreased` unchanged (still requires `pkgHead > pkgBase` and `manifestHead === pkgHead`; null/absent never count as a bump).
- **S3** (owner AGENTS.md release convention, verbatim): "Every feature/fix/refactor PR carries its own version bump (`app/package.json` + `.release-please-manifest.json` + `app/CHANGELOG.md` edited in the PR's final patch commit)" and "A PR that edits the CI judge files (`app/tools/scripts/check-version-bump.mjs`, ... and their tests) needs a bump". PATCH 0.87.5.
- **S4** (owner AGENTS.md merge rule, verbatim): "The agent merges as soon as the required checks are green — no per-PR merge approval request ... Auto-merge and auto-deploy apply ONLY to PRs authored by the owner account `Wilfredery`."

## Tasks

- T1 [S2] Remove unused `manifestBase` destructuring binding; run guard tests + lint. Route: inline. Commit: d17a49a
- T2 [S3, S4] Bump 0.87.5 + changelog; checks (node --test guard, lint 0 warnings in guard, bump guard, commits); independent verify (Risk item 5); PR auto-merge on green (no deploy). Route: inline; verify: gentle-ai-verify. Commit: 3cb7440 + this docs commit

## Log

- L1 (owner, 2026-12-23, verbatim): "Go with the clean, save in memory and close session when u finish, pls"
- L2 (2026-12-23): Lint output confirmed one source warning in the guard (`manifestBase`, line 164); the other two warnings come from generated `coverage/lcov-report` files (not source). Fix removes the unused binding; tests + lint verify; PATCH 0.87.5 required (CI judge file); CI-only → no deploy.
- L3 (2026-12-23): Independent `gentle-ai-verify` (mxzfgza2-9-0cvt) — **PAST 6/6, no blockers**: diff scope exactly 4 files (one-line destructuring + 3 bump files); `versionIncreased` behavior unchanged (callers still pass manifestBase harmlessly; probes confirm); guard tests 59/59; eslint on file 0 problems; bump guard OK (0.87.4 → 0.87.5); commits OK; versions consistent. Advisory: the literal deploy-trigger bullet lists `app/package.json` changes, but this edit is version-only (no served-behavior impact) → no deploy. Untracked owner folders/temp files untouched. Scripts executed: `d17a49a`, `3cb7440`.
