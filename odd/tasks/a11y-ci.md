# a11y-ci — enforce accessibility in lint and in one automated browser check (slice D of the legal-shielding plan)

Branch: `feature/a11y-ci` (from `master`). Slice A (legal pages) is not on master yet, so `/privacidad` and `/terminos` join the axe spec after it merges.

## Specs

- S1: "the D sounds good." — D = "confirm jsx-a11y is enabled in `eslint.config.mjs` and add one axe check in Playwright. It's cheap, and automated accessibility claims are the most common ones."
- S2: `eslint-plugin-jsx-a11y` recommended rules are enabled as `error` in `app/eslint.config.mjs` for `src/**`. Today only 6 rules run, all as `warn` (via `eslint-config-next`). Measured 2026-11-22 with all 34 recommended rules as warn: 25 findings in `src` (22 `label-has-for`, 2 `label-has-associated-control`, 1 `no-autofocus`). Allowed, justified exceptions: `label-has-for` is deprecated and contradicts `label-has-associated-control` (turn it off); the login `autoFocus` is a deliberate decision (LOG-04-B, `src/app/login/page.tsx`), keep it with a one-line justified disable or a rule option. `label-has-associated-control` must understand the project `Label` component (`src/components/ui/label.tsx`) instead of being disabled. `pnpm lint` ends with 0 errors and no new warnings. No visible behavior change.
- S3: One Playwright spec runs axe over the public `/login` page with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and FAILS on any violation, printing rule ids and selectors. It runs in the existing local E2E lane (`playwright.config.ts`, `testDir ./e2e`), it is never skipped (`e2e/assert-no-skips.mjs` fails a job with skips), and it needs no database.
- S4: The enforcing CSP is NOT weakened for the existing CSP guard specs (`e2e/csp-authenticated.spec.ts`, `e2e/security-headers.spec.ts`). Axe injects a script that the nonce policy blocks, so use `bypassCSP` (or an equivalent) ONLY inside the a11y spec/project, and document why. Verify by running it once.
- S5: New dependencies are devDependencies with exact pinned versions: `@axe-core/playwright` (new) and `eslint-plugin-jsx-a11y` (promote to direct at the SAME version the lockfile already has, 6.10.2). Per AGENTS.md the PR quotes the upstream release notes; prepare that text in the Log. Do not touch other dependencies.
- S6: Version bump in the final patch commit (`app/package.json`, `.release-please-manifest.json`, `app/CHANGELOG.md`) because `app/package.json` and `app/eslint.config.mjs` change; write them with no BOM. `fix`/`chore` scope: PATCH (`0.47.15`) unless a `feat` commit is included.
- S7: Findings that axe reports on `/login` and that need a visual change (for example contrast) are reported to the owner BEFORE changing the design; never silence a rule to get green.
- S8: "Remember to take judgment day when its need it, before to implement remember to always check, recheck, audit and evaluate."

## Tasks

- [ ] T1 (S2) eslint config + fix or justify the 25 findings. Route: worker. Commit: pending
- [ ] T2 (S3, S4, S5) axe Playwright spec + dependencies (own commit for `package.json` + lockfile). Route: worker; independent verify (dependencies, item 5). Commit: pending
- [ ] T3 (S6) version bump, changelog, PR text with release notes. Route: inline. Commit: pending

## Log

- L1: "We can work with the slice C and the slice D?" (after the owner chose "C sounds very helpful for us, the D sounds good" and approved Judgment Day use).
- L2: Explorer map (2026-11-22): `eslint.config.mjs` spreads only `eslint-config-next/core-web-vitals` + `/typescript` (6 jsx-a11y rules at warn); `axe-core@4.13.0` is transitive only; Playwright specs live in `app/e2e/` (workers 1, chromium, `assert-no-skips.mjs` guard, CI wiring `.github/workflows/ci.yml:239-296`); CSP is `script-src 'self' 'nonce-…' 'strict-dynamic'` (`src/lib/security/csp.ts:45-66`).
