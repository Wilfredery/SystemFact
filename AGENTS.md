# AGENTS.md — SystemFact Engineering Standards

Binding rules for agents and reviewers working on SystemFact. Incident narratives,
measurements and rationale: `odd/agents-md-history.md` (linked as "History"). The full
engineering constitution remains `docs/19-directivas_desarrollo.md` — the source of truth.

## Communication (owner rule, binding, permanent)
- **Always answer the owner in English.** Give short, easy and practical answers. If the owner does not understand something, they will ask. This overrides any persona or tool default about reply language. It applies to every session, forever.
- **When the owner says they are on their phone** (pi-mobile over Tailscale), ask every question through the terminal's structured question tool (ask_user_question / ask_user_choice) so they can pick an option by number and answer without the laptop. Never rely on long free-text replies while they are away from the machine.

## Standing orders and reminders (owner, binding)
- **Production demo lane: the agent runs it itself** after a production deploy that touches sales, payments, returns or login: `gh workflow run prod-demo.yml --ref master -f confirm=WRITE-DEMO-DATA`. Read the real log lines and check the database counters before reporting. Each run consumes one B01, one B02 and one B04 for good, so run it once per relevant deploy, never on a schedule. Deploys run automatically once CI is green (see "When production must be deployed and checked"). Details: `odd/tasks/prod-demo-lane.md`.
- **PENDING BEFORE SELLING (2026-12-05; updated 2026-12-10):** the legal identity in `modules/legal/domain/legal-documents.ts` is placeholder/fake on purpose while the project is built. The owner provided the real legal name (`ShineTechData`) and contact email (`contact@shinetechdata.com`) and decided the cedula/RNC stays OPTIONAL (the boss has no RNC and declines to give the cédula): the guard, `pnpm check:legal-entity`, and the `/privacidad` and `/terminos` pages must treat `rnc` like `direccion` (shown only when set). The identity must still be real and consistent before the first sale or any charge. Lawyer review of Q3/Q5/Q7/Q8/Q9: the owner decided to proceed WITHOUT a lawyer, knowingly accepting the legal-review risk; the one-page lawyer package stays ready in `odd/tasks/legal-lawyer-review.md`. An RNC becomes mandatory again before the first charge (issuing an NCF requires one). Also pending before selling: refund/cancellation terms and tax-inclusive price display, Vercel to a paid plan (`docs/legal-boss-answers.md`).
- **Remind the owner in the first reply of a session once the date is reached:**
  - **From 2027-12-01:** renew the demo invoice-number expiry, which ends 2027-12-31, unless already done. Extend `rangoFin` earlier if a type passes 90% used. Procedure and rollback: `odd/tasks/prod-demo-lane.md` L5. Never edit validity like this for a real company.
  - **From 2027-05-07:** offer to rotate the demo user's password (about every 6 months).
- Engram holds a pinned copy under topic `ops/owner-reminders-and-standing-orders`; this section is the one that is always read.

## AI usage — model profile (owner, 2026-12-22, binding until 2027-01-22)
- The OpenCode Go Plus subscription ($40, valid until **2027-01-22**) runs the `HighOpencode-week` profile in gentle-pi. Expensive models (`glm-5.4`, `qwen4-max`, `grok-4.7`, `kimi-k3.1-pro`) are for decisions, judges and fixes ONLY; bulk work rides on the flash models (`mimo-v2.6-flash`, `deepseek-v4.1-flash`, `qwen3.8-flash`, `longcat-2.5`). Never move bulk work up to an expensive model.
- **Judgment Day stays reserved for high-risk designs** (money, auth/security, irreversible data, multi-PR architecture) — never per small PR.
- **Credit monitoring:** during the first week of the subscription, check usage every 2–3 days in the OpenCode console (opencode.ai/console → usage) and tell the owner the burn rate; afterwards weekly.
- **If credits burn faster than expected,** the first lever is the orchestrator effort `high → low` (model stays `deepseek-v4.1-flash`); the worker (`qwen3.8-flash`/medium) stays untouched. Never compensate burn by skipping checks, tests or reviews.
- **Before 2027-01-22:** schedule heavy work (security audits, releases, big review sweeps) so it finishes before the subscription ends.
- **Subagent context rule:** every delegated worker/reviewer handoff includes one line — "Read `C:/SystemFact/AGENTS.md` (project standards) before writing or reviewing" — plus the feature-document spec reference. Profile/cost rules stay with the orchestrator only — subagents never need them. Workers' own definitions never load AGENTS.md for them; that one line is the guarantee.
- **Token discipline (owner, 2026-12-22):** (1) Start a new session when the context passes about 50%: write the Engram session summary first, so the next session resumes from it. Keep one topic per session. (2) Any wait longer than a minute (CI, build, tests, long commands) runs as a background job and the turn ends; never poll or re-check while waiting. (3) Keep tool output and memory searches short: compact results, `tail`, `--stat`; never dump long logs into the conversation. Reason: cost is calls × context × price, and re-reading the context was 91% of a measured session (History).

## Skills policy — UI review and modern web (owner, 2026-12-22, binding)
- **`unslop-anything` is a checker, not a designer.** Installed globally (`~/.agents/skills/unslop-anything`, tracked in `~/.agents/.skill-lock.json`). Diagnosis only: `scan` and `review`. Never run `treat` or `style`, never let it edit code: visual changes go through the normal flow (task file → PR → multi-viewport check). Never add its hook or CI action unless the owner asks.
- **Run the detector before opening a PR that changes UI under `app/src`:** `node ~/.agents/skills/unslop-anything/scripts/detect.js app/src --json` (exit code 2 means findings). Triage every `noticeable` hit and mention them in the PR. `minor` hits are taste: report them, fix only when asked. A PR must not add `noticeable` findings.
- **Its taste is not ours.** SystemFact is deliberately a plain business app (light surfaces, thin borders, one accent). A finding that only says "looks like the default theme" is not a defect. Record brand decisions in `.unslop-anything/chart.md`.
- **Never commit `.unslop-anything/`** (the reports `review` writes).
- **Baseline (2026-12-22, `app/src`, 504 files):** 42 findings — 11 `noticeable` (8 `focus-removed`, 2 `oops-error`, 1 `slop-gradient`) and 31 `minor`.
- **`modern-web-guidance` (Google Chrome) is NOT installed as a skill.** Its description marks it mandatory on every HTML/CSS/client-JS task, which adds two network calls plus guide text to each UI task under the credit cap, and it recommends `as any` casts, which this project forbids. Use it by hand only when a task touches dialogs and popovers, forms and autofill, accessibility, or rendering performance: `npx -y modern-web-guidance@latest search "<2-5 words>"`, then `npx -y modern-web-guidance@latest retrieve "<guide id>"`. Revisit installing it with a narrowed trigger after the subscription ends (2027-01-22).

## Working method (owner, 2026-12-05, binding)
- **Judgment Day any design BEFORE building code when the work is high-risk (2026-12-10):** run the dual blind review (jd-judge-a + jd-judge-b, max 2 fix rounds) on the design/task file before the first code PR whenever the work involves money, auth/security, irreversible data effects (purges, migrations) or an architecture committing several PRs. Small, low-risk designs skip it (normal checks + pre-commit review suffice). History: `odd/agents-md-history.md`.
- **Judgment Day and review lenses are gated by scope; never weaken a model to save credits (owner, 2026-12-22, binding):** one JD per high-risk design, in its own single-topic session, never re-run without new evidence; when unsure whether a trigger holds, ask the owner before launching. Review lenses (`review-*`) are one-shot and read-only, never a full sweep: `review-risk` for auth/security/money diffs; `review-reliability` for state machines, idempotency or money math; `review-resilience` for external I/O or infra/runtime changes; `review-readability` for diffs over ~400 lines or user-facing docs; `review-validator` to validate a review/JD verdict; `review-refuter` only to refute a disputed finding or a judge disagreement. At most 2 lenses per PR; skip all on docs-only or tiny diffs. Reduce how often and how many run instead of downgrading a judge or lens, and end a session after a premium lane's verdict. History: `odd/agents-md-history.md`.
- **One PR per work unit, strictly in sequence.** Never open several PRs at once. Open the next PR only after the previous one is merged to `master` and its CI is green. The agent merges as soon as the required checks are green — no per-PR merge approval request (owner, 2026-12-22; History); deploying to production runs automatically when CI is green (see "When production must be deployed and checked"). **Auto-merge and auto-deploy apply ONLY to PRs authored by the owner account `Wilfredery`; a PR from any other author needs the owner's explicit approval before merge and before deploy (owner, 2026-12-22; History).** Stacked or parallel PRs only if the owner asks explicitly.
- **Check before implementing, to avoid solution loops.** Before writing code: (1) read the code and docs the change touches and write down the plan, the expected result and the checks; (2) state the single hypothesis for any failure from real output (logs, error, query result) before changing anything; (3) never retry the same fix, never try fixes by guessing. If one attempt fails, find the cause from the evidence and change the approach; if the second attempt also fails, stop and report to the owner with the evidence.
- **Every PR follows the same steps:** plan and task file in `odd/tasks/` → failing test first where applicable → implement → lint, typecheck, tests locally → independent verification when the risk list requires it → PR → CI green → merge → deploy when production is affected (automatic on green CI) → smoke and demo lane. Migrations always in their own commit.
- **Context for answers and decisions** lives in `docs/legal-boss-answers.md` and the Engram topic `systemfact/legal-boss-answers-2026-12-05`. Read them before touching legal text, retention, breach protocol or pricing.

## Stack
- **Next.js 16** (App Router) fullstack monolith, **TypeScript** strict, **Tailwind CSS 4**, **pnpm**.
- **Supabase** (PostgreSQL + Auth). **Prisma ORM** as the only data access layer.
- Node LTS + pnpm declared in `package.json` (`engines`) + committed lockfile. No lockfile, no PR.

## Architecture (modular monolith — ADR-013)
- One deployment. Per-module structure is mandatory:
  ```
  src/modules/<domain>/
    domain/           # pure TS entities, business rules, fiscal calculations
    application/      # use cases, orchestration
    infrastructure/   # Prisma, repositories, external services
    http/             # Server Actions / API Routes — thin adapters
  ```
- `domain/` is PURE: no imports of Next.js, React, Prisma or Supabase. All fiscal math (ITBIS per product, NCF sequences, retentions, invoice state transitions) lives here as testable functions.
- Server Actions / API Routes are thin adapters: validate input, check authorization, delegate to a use case. Zero business logic.
- Data access ONLY via Prisma from `infrastructure/`. Never call `prisma.*` from `application/`, `http/`, or components.
- React: server components by default; `"use client"` only for real interactivity. UI consumes use cases, never the ORM.

## Security (non-negotiable)
- **Multi-tenancy ALWAYS**: every context-aware query filters by `empresaId` (+ `sucursalId` where applicable). A query without that filter is a critical bug. #1 risk is cross-tenant data leakage.
- **RLS policy form is measured, do not "optimize" it (2026-12-19):** the `auth_rls_initplan` advisory flags the `current_setting(...)` policies (55); measured not worth the risk (numbers in History). Re-measure only if a tenant table passes ~1M rows. Details: `odd/tasks/refactor-optimizacion-r2.md`.
- **Server Actions MUST wrap DB access in `withTenantTransaction(ctx, fn)`**: opens a Prisma transaction, sets the RLS GUCs (`app.current_empresa_id`, `app.current_sucursal_id`, `app.current_usuario_id`, `app.current_es_admin`) with `set_config(..., true)` as the first statement, then delegates. Full convention: `docs/19-directivas_desarrollo.md` §3.1. Enforced defense-in-depth by the project-local ESLint rules `systemfact/server-action-must-wrap-tenant` and `systemfact/suscripcion-gate-enforcement` (wired in `app/eslint.config.mjs`, scoped to `src/**/actions.ts`, `actions.tsx`, `actions.*.ts` and `actions.*.tsx`). Route handlers, `data.ts` loaders and layouts are outside that glob: they still go through `withTenantTransaction`, and the tenant-wrap rule does not check them, so review them by hand.
- **Production `DATABASE_URL` must use the transaction-mode pooler** (Supavisor port 6543 or `pgbouncer=true`): the tenant GUCs are transaction-local, so nothing may rely on session state between transactions. `pnpm rls:verify` (`app/tools/scripts/verify-rls.ts`) fails outside it. The DB role must not be `BYPASSRLS` and must not own the tenant tables.
- **Server-side authorization on every action**: verify role + company + assigned branch on the server. Hiding UI buttons is NOT security.
- **Access identifier = `nombreUsuario`/unique code** (ADR-014): email is NEVER a credential. Supabase Auth uses internal synthetic emails (`<nombreUsuario>@users.systemfact.internal`), never exposed in UI.
- **Granular authorization** against the role/permission matrix; default is deny-by-default.
- **Audit log is append-only**: no UPDATE/DELETE on audit, ever.
- **No tracking without consent (ADR-022)**: only strictly necessary auth cookies, no cookie banner. Never add analytics, ad pixels, session recorders or third-party scripts (Google Analytics, Meta Pixel, Hotjar, Vercel Analytics and the like) unless the same change adds a blocking consent banner (equal-weight accept/reject, nothing runs before consent) AND updates the privacy notice (`/privacidad`) and its version in `modules/legal/domain/legal-documents.ts`.
- Secrets ONLY in `.env` (never hardcoded, never in repo). `.env.example` committed with all keys (no secrets).

## Data integrity
- **Money = Decimal**: amounts `Decimal(12,2)`, quantities `Decimal(12,3)` (ERD v4.7). Use `prisma.Decimal` in TS. NEVER `number`/float for money.
- **Inventory never edited directly**: every stock change produces a `MovimientoInventario` (sale, purchase, adjustment with reason, return). Inventory is PER BRANCH.
- **Insufficient stock blocks the sale** (no negatives). Stock is debited when CONFIRMING.
- **NCF**: consumed on document confirmation (not draft); independent sequences per type+company; warning at 90% of range; block when exhausted/expired.
- **Fiscal documents are NEVER deleted**: `Cancelada` (no fiscal effect, not in 607) vs `Anulada` (fiscal effect, reported in 608).
- **Balances/payment state are DERIVED**: always computed from the single canonical query over valid documents (total − Σreceipts − Σcredit notes + Σdebit notes). NEVER materialized or cached (ADR-017).
- **Discount = structured data** (`descuentoTipo` PORCENTAJE/MONTO + `descuentoAutorizadoPor`) frozen at confirm; applied BEFORE ITBIS (ADR-018).
- **State enums frozen**: fiscal doc `VIGENTE/CANCELADA/ANULADA`; sale `BORRADOR/CONFIRMADA/CANCELADA`; payment `COBRO/REEMBOLSO`. No free strings.
- **Atomic NCF assignment**: row-lock consumption inside the transaction.
- Master entities with history (client, supplier, product, user) are NEVER deleted: `activo=false`.

## UI/layout changes (2026-12-12, fluid-layout arc — binding)
- **Verify visually at MULTIPLE viewports INCLUDING the user's effective one.** Display scaling and browser zoom shrink the CSS viewport below the physical resolution (the owner's laptop renders ≈1093×600 effective; details and the three effective-only bugs in History). Measure with computed styles (getComputedStyle), not eyeballs alone. Screens at 1366×768 AND 1920×1080 are the minimum pair for this project.
- **Breakpoints are product decisions tied to the user's hardware**: confirm with the owner which breakpoint preserves an approved layout (2xl was chosen for the POS third zone so the 1366 laptop keeps it).
- **The list/table screens must stay fluid** — the CSP walker asserts computed `max-width: none` on `RUTAS_FLUIDAS` and fails CI otherwise; document/form views (facturas, recibos, ajuste, términos) keep their intentional reading caps and are exempt.
- **One mutation per command; verify what the PR contains.** Compound bash chains with `&&` + swallowed errors dropped a file from a PR (v0.61.0, History) and landed commits on the wrong branch. Run git mutations as single commands, check `git status`/staged files, and diff the PR against the claim before reporting done.

## Code practices
- **Strict TypeScript**: zero `any`; types derived from the Prisma schema, never hand-duplicated models.
- **Explicit errors**: use cases return typed results (success/business error); no try/catch that swallows errors.
- **Conventional commits**; one commit = one coherent work unit (code + its tests + its docs). No AI attribution in commits.
- Small functions named by business intent (e.g. `calcularRetencionISR`, `consumirSecuenciaNcf`), not generic (`process`, `handle`).
- **Parameters from DB, never hardcoded constants**: ITBIS rate (with validity), max discount %, returns term, credit term, ISR/ITBIS retentions, mora threshold.
- **Strict YAGNI**: outside reserved extension seams, no speculative flexibility.

## Dates & time
- Always store UTC (`timestamptz`). `America/Santo_Domingo` is ONLY presentation/business-calculation layer.
- "Today", mora, NCF/ITBIS validity and daily cash close are computed in `America/Santo_Domingo`.
- Conversions via a dedicated library (date-fns-tz or equivalent); no manual hour arithmetic.

## Performance (measure before optimizing)
- Lists ALWAYS paginated (default 25/page, max 100). No `findMany` without limit on list views.
- Explicit `select` on heavy lists; full `include` only on detail views.
- **No N+1**: no queries inside loops.
- Reports/KPIs via SQL aggregation (`aggregate`/`groupBy`).
- **Connection pool:** Prisma 7 runs on `@prisma/adapter-pg`, so the pool size comes from the `pg.Pool` defaults (10 connections per `PrismaClient`, no connect timeout), not from Prisma URL parameters. Change pool settings only with measurements; each server instance holds its own pool.
- Multi-table writes ALWAYS in `$transaction` (sale → invoice + inventory + movement; received purchase → inventory + avg cost; annulment → full reversal).
- Fiscal operations NEVER optimistic: definitive state shown only after real server confirmation.

## Errors
- Use cases return typed success/error results. Every business error carries a **stable code**, user message, and minimal context.
- Single error-code catalog, versioned with the domain. No ad-hoc codes in adapters/components.
- Never expose stack traces or internal Prisma errors to the client.

## Concurrency & idempotency
- Every action that CONFIRMS or mutates money/inventory/NCF is **idempotent**: retrying does not duplicate effects.
- Confirmation buttons disabled on first click AND the server revalidates everything.
- Optimistic locking (`version` column) for concurrent edits; conflicts reload data and ask for explicit retry.
- Critical contention (NCF sequence, stock on confirm, balance on parallel payments) resolved INSIDE the transaction with row locks or verified `UPDATE ... WHERE`.

## Testing
- **Jest** (unit/integration) + **Playwright** (E2E). TDD not mandatory.
- Coverage priority: (1) fiscal domain (ITBIS 18/16/0 mixed, NCF sequences, ISR/ITBIS retentions, invoice state transitions incl. Cancelada vs Anulada); (2) critical integration (sale confirm → inventory + movement; partial payment → Parcial/Pagada; received purchase → avg cost); (3) E2E (cash sale, credit sale → collection, return with B04, daily close); (4) UI.
- Domain tests run with no database (domain is pure).
- **Coverage asserts content, not just absence** (2026-12-11 black-screen lesson, binding; History): a lane that only checks "no errors / no CSP violations / URL correct" can pass a page that renders NOTHING. Every page walker (CSP walk, prod smoke) asserts each visited screen renders its `<main>`; "no problems found" is never proof a screen works.
- **A workaround inside a test/helper is a bug report, not a fix**: when a transition only passes because the test works around it, STOP and fix the app behavior — never inherit the workaround silently.
- **Any new screen or flow the owner verifies manually gets a journey E2E BEFORE the next feature ships** (owner verify-loop, 2026-12-11): the owner's manual check is acceptance, never the only coverage. Changes touching login, gates or redirects run `e2e/aceptacion-gate.spec.ts` before shipping.
- **Server Actions decide the post-action landing in ONE redirect** (Next 16, binding): an action redirect followed by a layout/gate redirect can race the client router into an empty hydrated root — a black page with the correct URL and zero console errors. Gates may redirect on direct document navigations, never as the second hop of an action transition; the login action reads what it needs (acceptance state) and lands directly.

## Git workflow
- `master` protected: advances only via reviewed, green PR.
- Branches `feature/<phase>-<module>` aligned to roadmap phases.
- Conventional commits; one work unit per commit.
- Prisma migrations always in their own reviewable commit, never mixed with feature changes.

## CI/CD (GitHub Actions)
- `.github/workflows/ci.yml` runs on every PR targeting `master` and again on `master` after the merge: ESLint (its own step on purpose: since Next 16, `next build` no longer lints), strict typecheck, `prisma validate`, unit tests, integration tests against a real Postgres 17.6 (same engine as the Supabase project; RLS enforced via the `systemfact_app` role), production build, a **prod-scope dependency audit** (`pnpm audit --prod --audit-level high`, in `ci-gate`) and a Conventional Commits guard.
- E2E (Playwright) runs on every PR against a **local, ephemeral Supabase stack** (`supabase start`, config in `supabase/config.toml`), provisioned inside the runner by `.github/ci/provision-local-e2e.sh`. It needs **zero repository secrets** and has no skip-if-missing preflight: if the stack cannot start, or if any spec is skipped, the job fails (`app/e2e/assert-no-skips.mjs`). A green job that silently skips reads as coverage it does not have. Optional repo variable `E2E_PRODUCT` (default `Arroz`).
- Production smoke (`.github/workflows/prod-smoke.yml`) — a read-only Playwright check against the deployed app (`https://systemfact.vercel.app`), manual/dispatch-only in its own `prod-smoke` environment, never part of `ci-gate`. It reads the hosted tenant read-only (never writes: no sales, no NCF, no voids) and skips fail the run exactly like the local E2E suite. Two deliberate policies (History): traces and screenshots are OFF, and there is NO Vercel protection-bypass option. Details: `odd/tasks/prod-smoke.md`.
- **Schema drift gate (2026-12-19):** the integration job runs `pnpm check:schema-drift` right after `prisma migrate deploy` (`prisma migrate diff --script`, classified by `app/tools/ci/schema-drift.ts`). It fails on ANY statement not in the allowlist (today only the two known `PRODUCTO` DB defaults left by migration 20260902160000). Fix by adding a migration in its own commit, never by widening the allowlist.
- Third-party actions are pinned to **commit SHAs**: a moved tag is code execution in CI. Nothing moves those SHAs automatically (Dependabot removed, 2026-11-07; History), so bumping one is a deliberate, reviewed change. The aggregate job **CI gate** is the single required status check.
- **Secret scan (2026-12-24, owner request):** the repo is PUBLIC, so a committed key is a leaked key. The required job `secret-scan` runs a **gitleaks release binary pinned by version and sha256** (no third-party action, no repository secrets) over the PR or push commit range with `--redact`; it is in `ci-gate` and never skippable for docs-only changes. Config is `.gitleaks.toml` (default rules plus a minimal exact-path allowlist). Bumping the gitleaks version/sha256 or widening the allowlist is a deliberate, reviewed PR (review quarterly); review any change to that file as security-sensitive, because the job reads it from the PR's own checkout. A full-history scan (2026-12-24, 1199 commits) found no real secret. Never put a real key in a committed template env file: only names, empty values. If a key is ever exposed, rotate it (add the new id, switch `FACTURA_LINK_KEY_VERSION`, remove the old key, one redeploy).

### When production must be deployed and checked (2026-11-04, maintainer-approved)
- **Merging is NOT shipping**: production is deployed by hand from Vercel. A merge that can change what the deployed app serves (`app/src/**`, `app/prisma/**`, `app/next.config.ts`, `app/proxy.ts` or `app/src/proxy.ts`, runtime dependency or `app/package.json` changes) is **not done** until it reaches production and the smoke says so. Origin of the rule: History.
- **Deploy runs automatically on green CI (owner, 2026-12-22, binding):** after a merge that changes what production serves (paths in the first bullet) and whose CI is green (`CI gate`), the agent deploys itself — `vercel deploy --prod` — and runs the production smoke; no deploy-approval request. The merge commit is named in the deploy report. Schema-carrying deploys still wait for the owner's privileged migration launcher before the smoke. **Auto-deploy follows the merge author rule:** only for PRs authored by the owner account `Wilfredery`; any other author's merged change waits for the owner's explicit approval before deploying.
- Deploy: `cd app && vercel deploy --prod`. Then `gh workflow run prod-smoke.yml --ref master` and report the **counts**, never the job colour.
- **Before deploying, run `cd app && pnpm check:legal-entity`** (2026-12-06). It fails while the legal name or contact email in `modules/legal/domain/legal-documents.ts` hold a placeholder (`NAMEUSERHERE`, `ADDRESSUSER@EMAIL.COM` or the legacy `PENDIENTE`); the cedula/RNC is OPTIONAL since 2026-12-10 and is only checked when set. Report the result in the deploy report. If it is red, stop and ask the owner — the owner may knowingly deploy red; the agent never decides that alone. The production smoke repeats the check on the live `/privacidad` and `/terminos`.
- Docs-only, test-only and CI-only changes need no deploy: nothing a visitor sees changed.
- A red smoke after a deploy is a real finding, not noise. Fix it before starting the next feature.

### Dependencies (2026-11-04, maintainer-approved — binding)
- **Nothing updates itself.** Dependabot was removed entirely (owner decision, 2026-11-07; History): dependency upgrades are manual and deliberate. A pin that never moves becomes the vulnerability.
- **Every upgrade quotes its upstream release notes in the PR**, next to the audit output. The audit only says a version is *patched*; the release notes say what else changed. A bump without both is not reviewable.
- **`@types/node` tracks the runtime major — Node 24 — never ahead of it.** Typing against another major's API is how imports compile and then fail at runtime. Same rule for any `@types/*` bound to a platform major.
- **A transitive advisory is lifted with a patch-level override** in `app/pnpm-workspace.yaml`, with the advisory id in the comment — never by rewriting a direct dependency's range to dodge it, and never by deleting the dependency.
- **Runtime versions have one source each**: Node lives in `engines.node`, the CI default (`setup-project` input `node-version`) and the Vercel project setting — change all three or none.
- **Keep `pg` pinned at 8.x and do not bump `pg`, `@prisma/adapter-pg` or `@prisma/client` casually (2026-12-19)**: production logs the `client.query() when the client is already executing a query` deprecation warning — a known upstream Prisma adapter bug (prisma/orm #31409, #31112, #30925), harmless on pg 8, refused by pg 9. Not reproducible locally, not caused by our code. Before any pg 9 / adapter upgrade, re-check those issues and run the integration suites plus the prod demo lane.
- The guard is the **`audit` job in `ci-gate`**: a production-scope advisory blocks the merge and names the advisory plus the patched version.

### Versioning — human-driven (2026-09-15; release-please RETIRED 2026-12-11)
- Release-please automatic tagging was parked permanently on 2026-09-15 and its workflow removed on 2026-12-11 (History; `docs/release-please-historia.md`). Do not reintroduce automatic release tooling unless the owner explicitly asks.
- Protocol: the owner merges a feature/fix PR and notifies the agent → owner creates the annotated `vX.Y.Z` tag + GitHub Release on the release commit, OR the agent opens a `chore: release X.Y.Z` PR to squash-merge.
- Semver (pre-1.0): `feat` → MINOR; `fix`/`perf`/`chore(release)`/`docs`/`test`/`refactor` → PATCH; `!`/BREAKING CHANGE → MINOR. Validate: `pnpm lint:commits --from origin/master --to HEAD`.

### Release convention (2026-09-18, maintainer-approved — binding)
- **Every feature/fix/refactor PR carries its own version bump** (`app/package.json` + `.release-please-manifest.json` + `app/CHANGELOG.md` edited in the PR's final patch commit), so `master` never stacks un-bumped releases. A standalone `chore(release)` PR is only for retro-syncs of missed bumps or explicit multi-PR chains ("bump at close").
- **Scope of the bump (amended 2026-11-04):** required when the PR can change the built artifact or the delivery pipeline — `app/src/**`, `app/prisma/**`, `app/next.config.ts`, `app/proxy.ts` / `app/src/proxy.ts`, runtime `app/package.json` fields, `.github/workflows/**`, `.github/actions/**`. **Exempt**: `docs/**`, `odd/**`, `**/*.md`, `README*`, `LICENSE*`, `**/*.test.ts(x)`, `**/*.spec.ts(x)` and most of `app/tools/**` — none can change what production serves, so it rides into the next release's changelog instead of paying a tag (v0.18.2 example in History). **Exception:** the guard itself is not exempt. A PR that edits the CI judge files (`app/tools/scripts/check-version-bump.mjs`, `app/tools/ci/ci-gate-decision.mjs`, `app/tools/ci/conventional-commits.ts`, `check-conventional-commits.ts`, `assert-lane-origin.ts`, and their tests) needs a bump, as does any other path outside the exempt list. When in doubt, run `node app/tools/scripts/check-version-bump.mjs origin/master` after committing; it is the authority, not this summary.
- **UTF-8 BOM rule (machine-consumed files):** NEVER write versioned config/text (`app/package.json`, `.release-please-manifest.json`, `app/CHANGELOG.md`, tsconfig, YAML consumed by Node tooling) with PowerShell 5.1 `Set-Content -Encoding UTF8` — it prepends a BOM (EF BB BF) that breaks Node JSON parsers in CI (PR #59, History). Write with `[IO.File]::WriteAllText/WriteAllBytes` using `UTF8Encoding($false)`, or verify `bytes[0] -ne 0xEF` after writing. Sonar TS sensors tolerate the BOM; Node tooling does not.
- **Any hand-made release PR merges with "Squash and merge", NEVER "Create a merge commit"** — keeps one release commit per release PR.

## Definition of Done
A feature is done when it: (1) meets the requirement + acceptance criteria; (2) respects business rules; (3) has tests per priority; (4) is documented; (5) was reviewed (human PR or another AI session with these directives).
