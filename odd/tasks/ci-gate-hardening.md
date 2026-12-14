# CI gate and release hardening (audit PR-5, fix v0.73.5)
Delivery/environment = high-risk item 5 (and item 2 for csp-report): independent verifier required; no Judgment Day (no money/auth/data design; every change tightens a check). Source: odd/tasks/security-audit-2026-12-13-fixes.md PR-5.

## Specs
- S1: `.github/workflows/ci.yml` `ci-gate` (line ~369-387): every needed job must be `success`. A `skipped` result is allowed ONLY for `commits` and `version-bump`, and only when the event is not `pull_request` (they are `if: github.event_name == 'pull_request'`). Master protection requires only "CI gate" with 0 reviews, so a skipped required job must never pass the gate.
- S2: `version-bump` job: run the guard (`app/tools/scripts/check-version-bump.mjs` and its test) from the BASE ref, not from the PR checkout, so a PR cannot weaken the guard that judges it. The guard files themselves are no longer exempt from the bump rule (edit the exempt list in the guard and its tests; the other exemptions stay).
- S3: `prod-smoke.yml` and `prod-demo.yml`: job-level `if: github.ref == 'refs/heads/master'`; the Playwright prod configs (`app/playwright.prod.config.ts`, `app/playwright.prod-demo.config.ts`) assert the base URL origin is `https://systemfact.vercel.app` (allow `http://localhost` / `http://127.0.0.1` for local runs) and throw otherwise, so a repo variable cannot send the production credentials to another origin. Remove the dead `playwright-report` upload step in prod-smoke.yml (no HTML reporter, and artifacts of a production login are forbidden by design).
- S4: csp-report (`app/src/app/api/security/csp-report/route.ts` and its helper, audit cites `route.ts:92` / `csp-report.ts:45-63`): parse the body FIRST and charge the rate limiter one token per emitted report, not one per request. Verify the audit's citation against the source and keep the existing contract (response status/shape) for valid and invalid bodies.
- S5: `ci.yml`: pass `github.base_ref` through an `env:` variable (`BASE_REF`) instead of interpolating it into `run:` scripts (lines ~224, ~367). `npx --yes supabase@3.0.0` is already version-pinned: keep it, add a comment, no integrity change in this PR.
- S6 (delivery): 0.73.4 -> **0.73.5** in `app/package.json`, `.release-please-manifest.json`, `app/CHANGELOG.md`, BOM-free, CRLF-preserving. Only `app/src/**` (S4) and `.github/**` need the bump by the project rule; it applies.

## Tests
- S1: a Node test for the gate decision. Extract the decision into a tiny script `app/tools/ci/ci-gate-decision.mjs` (pure function + CLI reading `NEEDS_JSON` and `EVENT_NAME` env vars) with `node --test` cases: all success -> pass; any failure/cancelled -> fail; skipped e2e/build/etc -> fail; skipped commits/version-bump on pull_request -> fail, on push -> pass. The workflow step calls it. Wire the test into the `version-bump` job's guard tests or the `unit` job (whichever already runs `node --test`).
- S2: update `check-version-bump.test.mjs` for the guard files being non-exempt.
- S3: unit test for the origin assertion helper (new `app/tools/ci/assert-lane-origin.ts` + `.test.ts`, Jest `tools/**/*.test.ts` is already matched): accepts the production origin and localhost, rejects any other origin, userinfo tricks (`https://systemfact.vercel.app@evil.test`), and look-alike hosts.
- S4: unit tests: one token per report in a batch, malformed body charges once, previous single-report behavior unchanged.

## Verification
`pnpm exec tsc --noEmit`, eslint on changed files, jest for touched areas, `node --test` for the mjs tests, and a yaml sanity check (`actionlint` not required; parse the YAML with the repo's YAML tooling or `node -e` + `yaml` if present). The real proof is PR CI itself (the gate runs on this PR); also confirm on the PR that `CI gate` still passes with `commits` and `version-bump` running.

## Risk
Risk: item 5 (delivery/CI) and item 2 (csp-report): independent gentle-ai-verify.

## Log
L1: "Continue the SystemFact security fixes ..." / "go" (owner, 2026-12-14): start PR-5 CI gate after PR-4 shipped.
