# AGENTS.md — SystemFact Engineering Standards

Coding standards and engineering rules for agents and reviewers working on the SystemFact codebase.
These rules derive from the canonical engineering constitution in the project documentation
(`docs/19-directivas_desarrollo.md`), which remains the full source of truth.

## Communication (owner rule, binding, permanent)
- **Always answer the owner in English.** Give short, easy and practical answers. If the owner does not understand something, they will ask.
- This overrides any persona or tool default about reply language. It applies to every session, forever.
- **When the owner says they are on their phone** (pi-mobile over Tailscale), ask every question through the terminal directly — the harness's structured question tool (ask_user_question / ask_user_choice), which renders numbered options in the terminal — so the owner can pick an option by number from the phone and answer without the laptop. Never rely on long free-text replies while they are away from the machine.

## Standing orders and reminders (owner, 2026-11-07, binding)
- **Production demo lane: the agent runs it itself** after a production deploy that touches sales, payments, returns or login (owner: "keep in mind to do it by yourself"): `gh workflow run prod-demo.yml --ref master -f confirm=WRITE-DEMO-DATA`. Read the real log lines and check the database counters before reporting. Each run consumes one B01, one B02 and one B04 for good, so run it once per relevant deploy, never on a schedule. Deploys themselves still need the owner's explicit approval. Details: `odd/tasks/prod-demo-lane.md`.
- **PENDING BEFORE SELLING (owner, 2026-12-05, binding; updated 2026-12-10):** the legal identity in `modules/legal/domain/legal-documents.ts` is placeholder/fake on purpose while the project is built. **2026-12-10 the owner provided the real legal name (`ShineTechData`) and contact email (`contact@shinetechdata.com`) and decided the cedula/RNC stays OPTIONAL** (the boss has no RNC and declines to give the cédula): the guard, `pnpm check:legal-entity`, and the `/privacidad` and `/terminos` pages must treat `rnc` like `direccion` (shown only when set). The identity must still be real and consistent before the first sale or any charge. **Lawyer review of Q3/Q5/Q7/Q8/Q9: the owner decided 2026-12-10 to proceed WITHOUT a lawyer, knowingly accepting the legal-review risk**; the one-page lawyer package stays ready in `odd/tasks/legal-lawyer-review.md` for when a lawyer appears. An RNC becomes mandatory again before the first charge (issuing an NCF for the service requires one). Also pending before selling: refund/cancellation terms and tax-inclusive price display, Vercel to a paid plan (`docs/legal-boss-answers.md`).
- **Remind the owner** in the first reply of a session once the date is reached (owner: "Keep me in mind close to that date"):
  - **From 2027-12-01:** renew the demo invoice-number expiry, which ends 2027-12-31, unless it is already done. Extend `rangoFin` earlier if a type passes 90% used. Procedure and rollback: `odd/tasks/prod-demo-lane.md` L5. Never edit validity like this for a real company.
  - **From 2027-05-07:** offer to rotate the demo user's password (about every 6 months).
- Engram holds a pinned copy under topic `ops/owner-reminders-and-standing-orders`; this section is the one that is always read.

## Working method: one PR at a time, verify before building (owner, 2026-12-05, binding)
- **Judgment Day any design BEFORE building code when the work is high-risk (owner, 2026-12-10, binding):** run the dual blind review (jd-judge-a + jd-judge-b, max 2 fix rounds) on the design/task file before the first code PR whenever the work involves money, auth/security, irreversible data effects (purges, migrations) or an architecture committing several PRs. Small, low-risk designs skip it (normal checks + pre-commit review suffice). Rationale: the billing-design JD (2026-12-10) caught 10 real money/security/data defects across 3 rounds before any code existed; fixing them at design stage cost a few subagent sweeps instead of a rebuild.
- **One PR per work unit, strictly in sequence.** Never open several PRs at once. Open the next PR only after the previous one is merged to `master` and its CI is green. Stacked or parallel PRs are allowed only if the owner asks for them explicitly.
- **Check before implementing, to avoid solution loops.** Before writing code: (1) read the code and docs the change touches and write down the plan, the expected result and the checks; (2) state the single hypothesis for any failure from real output (logs, error, query result) before changing anything; (3) never retry the same fix, and never try fixes by guessing. If one attempt fails, find the cause from the evidence, change the approach, and if the second attempt also fails stop and report to the owner with the evidence.
- **Every PR follows the same steps:** plan and task file in `odd/tasks/` → failing test first where applicable → implement → lint, typecheck, tests locally → independent verification when the risk list requires it → PR → CI green → merge → deploy approval request when production is affected → smoke and demo lane. Migrations always in their own commit.
- **Context for answers and decisions** lives in `docs/legal-boss-answers.md` (legal answers) and the Engram topic `systemfact/legal-boss-answers-2026-12-05`. Read them before touching legal text, retention, breach protocol or pricing.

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
- `domain/` is PURE: no imports of Next.js, React, Prisma or Supabase. All fiscal math
  (ITBIS per product, NCF sequences, retentions, invoice state transitions) lives here as testable functions.
- Server Actions / API Routes are thin adapters: validate input, check authorization, delegate to a use case. Zero business logic.
- Data access ONLY via Prisma from `infrastructure/`. Never call `prisma.*` from `application/`, `http/`, or components.
- React: server components by default; `"use client"` only for real interactivity. UI consumes use cases, never the ORM.

## Security (non-negotiable)
- **Multi-tenancy ALWAYS**: every context-aware query filters by `empresaId` (+ `sucursalId` where applicable). A query without that filter is a critical bug. #1 risk is cross-tenant data leakage.
- **RLS policy form is measured, do not "optimize" it (2026-12-19)**: Supabase advisor `auth_rls_initplan` flags the
  `current_setting(...)` policies (55). Measured on 1.2M rows under a non-superuser role: `(select current_setting(...))`
  only helps full-tenant scans (33.8 ms vs 18.5 ms), is noise on paginated lists (0.055 vs 0.068 ms) and disables
  parallel plans; production tables are under 2.3k rows. Rewriting 55 tenant-isolation policies is not worth the risk.
  Re-measure only if a tenant table passes ~1M rows. See `odd/tasks/refactor-optimizacion-r2.md`.
- **Server Actions MUST wrap DB access in `withTenantTransaction(ctx, fn)`**: the wrapper opens a Prisma transaction, sets the RLS GUCs (`app.current_empresa_id`, `app.current_sucursal_id`, `app.current_usuario_id`, `app.current_es_admin`) with `set_config(..., true)` as the first statement, and delegates to the callback. See `docs/19-directivas_desarrollo.md` §3.1 for the full convention. Enforced defense-in-depth by the project-local ESLint rule `systemfact/server-action-must-wrap-tenant` (wired in `app/eslint.config.mjs`, scoped to `src/**/actions.ts(x)`).
- **Server-side authorization on every action**: verify role + company + assigned branch on the server. Hiding UI buttons is NOT security.
- **Access identifier = `nombreUsuario`/unique code** (ADR-014): email is NEVER a credential. Supabase Auth uses internal synthetic emails (`<nombreUsuario>@users.systemfact.internal`), never exposed in UI.
- **Granular authorization** against the role/permission matrix; default is deny-by-default.
- **Audit log is append-only**: no UPDATE/DELETE on audit, ever.
- **No tracking without consent (ADR-022)**: the app sets only strictly necessary auth cookies and needs no cookie banner. Never add analytics, ad pixels, session recorders or third-party scripts (Google Analytics, Meta Pixel, Hotjar, Vercel Analytics and the like) unless the same change adds a blocking consent banner (equal-weight accept/reject, nothing runs before consent) AND updates the privacy notice (`/privacidad`) and its version in `modules/legal/domain/legal-documents.ts`.
- Secrets ONLY in `.env` (never hardcoded, never in repo). `.env.example` committed with all keys (no secrets).

## Data integrity
- **Money = Decimal**: amounts `Decimal(12,2)`, quantities `Decimal(12,3)` (ERD v4.7). Use `prisma.Decimal` in TS. **NEVER `number`/float for money.**
- **Inventory never edited directly**: every stock change produces a `MovimientoInventario` (sale, purchase, adjustment with reason, return). Inventory is PER BRANCH.
- **Insufficient stock blocks the sale** (no negatives). Stock is debited when CONFIRMING.
- **NCF**: consumed on document confirmation (not draft); independent sequences per type+company; warning at 90% of range; block when exhausted/expired.
- **Fiscal documents are NEVER deleted**: `Cancelada` (no fiscal effect, not in 607) vs `Anulada` (fiscal effect, reported in 608).
- **Balances/payment state are DERIVED**: always computed from the single canonical query over valid documents
  (total − Σreceipts − Σcredit notes + Σdebit notes). NEVER materialized or cached (ADR-017).
- **Discount = structured data** (`descuentoTipo` PORCENTAJE/MONTO + `descuentoAutorizadoPor`) frozen at confirm; applied BEFORE ITBIS (ADR-018).
- **State enums frozen**: fiscal doc `VIGENTE/CANCELADA/ANULADA`; sale `BORRADOR/CONFIRMADA/CANCELADA`; payment `COBRO/REEMBOLSO`. No free strings.
- **Atomic NCF assignment**: row-lock consumption inside the transaction.
- Master entities with history (client, supplier, product, user) are NEVER deleted: `activo=false`.

## UI/layout changes (2026-12-12, fluid-layout arc — binding)
- **Verify visually at MULTIPLE viewports INCLUDING the user's effective one.** Display scaling and
  browser zoom shrink the CSS viewport below the physical resolution (the owner's laptop renders ≈1093×600
  effective): three bugs (v0.60.1, v0.63.1, v0.63.2) existed only at the effective size. Measure with
  computed styles (getComputedStyle), not eyeballs alone — the collapsed rail state was checked "by numbers"
  and still shipped broken. Screens at 1366×768 AND 1920×1080 are the minimum pair for this project.
- **Breakpoints are product decisions tied to the user's hardware**: confirm with the owner which
  breakpoint preserves an approved layout (2xl was chosen for the POS third zone so the 1366 laptop keeps it).
- **The list/table screens must stay fluid** — the CSP walker asserts computed `max-width: none` on
  `RUTAS_FLUIDAS` and fails CI otherwise; document/form views (facturas, recibos, ajuste, términos) keep
  their intentional reading caps and are exempt.
- **One mutation per command; verify what the PR contains.** Compound bash chains with `&&` + swallowed
  errors dropped a file from a PR (v0.61.0 shipped a fix production lacked) and landed commits on the wrong
  branch. Run git mutations as single commands, check `git status`/staged files, and diff the PR against
  the claim before reporting done.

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
- Coverage priority: (1) fiscal domain (ITBIS 18/16/0 mixed, NCF sequences, ISR/ITBIS retentions, invoice state transitions incl. Cancelada vs Anulada);
  (2) critical integration (sale confirm → inventory + movement; partial payment → Parcial/Pagada; received purchase → avg cost);
  (3) E2E (cash sale, credit sale → collection, return with B04, daily close); (4) UI.
- Domain tests run with no database (domain is pure).
- **Coverage asserts content, not just absence** (2026-12-11 black-screen lesson, binding): a lane that only checks
  "no errors / no CSP violations / URL correct" can pass a page that renders NOTHING — `/aceptar-terminos` shipped black
  through three green lanes that way. Every page walker (CSP walk, prod smoke) asserts each visited screen renders its
  `<main>`; "no problems found" is never proof a screen works.
- **A workaround inside a test/helper is a bug report, not a fix** (same lesson): the login helper masked the
  double-redirect race with a hard reload for months. When a transition only passes because the test works around it,
  STOP and fix the app behavior — never inherit the workaround silently.
- **Any new screen or flow the owner verifies manually gets a journey E2E BEFORE the next feature ships**
  (owner verify-loop, 2026-12-11): the owner's manual check is acceptance, never the only coverage. Changes touching
  login, gates or redirects run `e2e/aceptacion-gate.spec.ts` before shipping.
- **Server Actions decide the post-action landing in ONE redirect** (Next 16, binding): an action redirect followed by
  a layout/gate redirect inside the same client transition can race the client router into an empty hydrated root —
  a black page with the correct URL and zero console errors. Gates may redirect on direct document navigations, never
  as the second hop of an action transition; the login action reads what it needs (acceptance state) and lands directly.

## Git workflow
- `master` protected: advances only via reviewed, green PR.
- Branches `feature/<phase>-<module>` aligned to roadmap phases.
- Conventional commits; one work unit per commit.
- Prisma migrations always in their own reviewable commit, never mixed with feature changes.

## CI/CD (GitHub Actions)
- `.github/workflows/ci.yml` — runs on every PR targeting `master` and again on `master`
  after the merge: ESLint, strict typecheck, `prisma validate`, unit tests, integration tests
  against a real Postgres 17.6 (same engine as the Supabase project; RLS enforced via the `systemfact_app` role), production build,
  a **prod-scope dependency audit** (`pnpm audit --prod --audit-level high`, in `ci-gate`) and a Conventional Commits guard.
  Third-party actions are pinned to **commit SHAs**: a moved tag is code execution in CI. Nothing moves those SHAs
  automatically (Dependabot removed, owner 2026-11-07), so bumping one is a deliberate, reviewed change. The aggregate
  job **CI gate** is the single required status check.
- E2E (Playwright) runs on every PR against a **local, ephemeral Supabase stack**
  (`supabase start`, config in `supabase/config.toml`), provisioned inside the runner by
  `.github/ci/provision-local-e2e.sh`. It needs **zero repository secrets** and has no
  skip-if-missing preflight: if the stack cannot start, or if any spec is skipped,
  the job fails (`app/e2e/assert-no-skips.mjs`). A green job that silently skips reads as
  coverage it does not have. Optional repo variable `E2E_PRODUCT` (default `Arroz`).
- Production smoke (`.github/workflows/prod-smoke.yml`) — a read-only Playwright check against
  the deployed app (`https://systemfact.vercel.app`). It is manual/dispatch-only: production is
  deployed by hand from Vercel (no Vercel↔GitHub integration), so the smoke is run after a manual
  deploy, in its own `prod-smoke` environment, and is never part of `ci-gate`. It reads the hosted
  tenant read-only (never writes: no sales, no NCF, no voids) and skips fail the run exactly
  like the local E2E suite. Two policies are deliberate and must not be "improved": traces and
  screenshots are **off** (a trace of a real production login can capture the password, and the
  artifacts are uploaded in a public repo), and there is **no Vercel protection-bypass option at
  all** — the lane must see what a visitor sees, and an opt-in flag is still a knob whose trigger
  would sit in a weaker-protected place than the secret it gates (`R1-workflow-env-conflation`).
  See `odd/tasks/prod-smoke.md`.
- **Schema drift gate (2026-12-19)**: the integration job runs `pnpm check:schema-drift` right after `prisma migrate deploy`
  (`prisma migrate diff --script`, classified by `app/tools/ci/schema-drift.ts`). It fails on ANY statement that is not
  in the allowlist (today only the two known `PRODUCTO` DB defaults left by migration 20260902160000). A
  `@@index`/column in `schema.prisma` with no migration, or the reverse, now breaks the build instead of drifting
  silently (three billing indexes sat unmigrated for ten days). Fix by adding a migration in its own commit, never by
  widening the allowlist.

### When production must be deployed and checked (2026-11-04, maintainer-approved)
- Merging is **not** shipping: production is deployed by hand from Vercel. A merge that can change
  what the deployed app serves (`app/src/**`, `app/prisma/**`, `app/next.config.ts`, `app/proxy.ts`
  or `app/src/proxy.ts`, runtime dependency or `app/package.json` changes) is **not done** until it
  reaches production and the smoke says so.
- The agent does not assume that deployment: it **asks for explicit manual-deploy approval**, naming
  the commit and what the smoke will prove.
- Deploy: `cd app && vercel deploy --prod`. Then `gh workflow run prod-smoke.yml --ref master` and
  report the **counts**, never the job colour.
- **Before asking for deploy approval, run `cd app && pnpm check:legal-entity`** (2026-12-06). It fails while the
  legal name or contact email in `modules/legal/domain/legal-documents.ts` hold a placeholder
  (`NAMEUSERHERE`, `ADDRESSUSER@EMAIL.COM` or the legacy `PENDIENTE`); the cedula/RNC is OPTIONAL since
  2026-12-10 and is only checked when set. Tell the owner the result in the approval request. The owner
  may knowingly deploy with it red; the agent never decides that alone. The production smoke repeats the
  check on the live `/privacidad` and `/terminos`.
- Docs-only, test-only and CI-only changes need no deploy: nothing a visitor sees changed.
- A red smoke after a deploy is a real finding, not noise. Fix it before starting the next feature.
- Why this exists: on 2026-11-04 production was serving a build 22 days old (`2a76c31`, #118) while
  `master` was at v0.18.0 — every lane green, production a month behind, and the deployment was the
  only place the missing auth gate showed.

### Dependencies (2026-11-04, maintainer-approved — binding)
- **Nothing updates itself.** Dependabot was **removed entirely** (owner decision, 2026-11-07: dependency
  upgrades are manual and deliberate; there is no `.github/dependabot.yml`). The pinned action SHAs are
  therefore ours to move: re-check them when CI breaks or at least once a quarter, and bump them in a
  reviewed PR that quotes the upstream release notes. A pin that never moves becomes the vulnerability.
- **Every upgrade quotes its upstream release notes in the PR**, next to the audit output. The
  audit only says a version is *patched*; the release notes say what else changed. A bump without
  both is not reviewable — that miss happened with `next` 16.4.5 (it was correct: the November 2026
  security release, but the PR showed only the audit's patched range).
- **`@types/node` tracks the runtime major — Node 24 — never ahead of it.** Typing against another
  major's API is how imports compile and then fail at runtime. Same rule for any `@types/*` bound to
  a platform major. (Dependabot once proposed 26.6.6 for a Node 24 project; that is why automatic version PRs are gone.)
- **A transitive advisory is lifted with a patch-level override** in `app/pnpm-workspace.yaml`, with
  the advisory id in the comment — never by rewriting a direct dependency's range to dodge it, and
  never by deleting the dependency from `package.json` to make the audit quiet.
- **Runtime versions have one source each**: Node lives in `engines.node`, the CI default
  (`setup-project` input `node-version`) and the Vercel project setting — change all three or none.
- **Keep `pg` pinned at 8.x and do not bump `pg`, `@prisma/adapter-pg` or `@prisma/client` casually (2026-12-19)**:
  production logs a `DeprecationWarning: Calling client.query() when the client is already executing a query`. It is a
  known upstream Prisma adapter bug (prisma/orm #31409, #31112, #30925): harmless on pg 8 (the query is queued), but
  pg 9 will refuse it. Not reproducible locally and not caused by our code (no `include` in production code). Before
  any pg 9 / adapter upgrade, re-check those issues and run the integration suites plus the prod demo lane.
- The guard is the **`audit` job in `ci-gate`** (`pnpm audit --prod --audit-level high`): a
  production-scope advisory blocks the merge and names the advisory plus the patched version. That
  is the protection against "a vulnerability in the future", not an automatic bump.

### Versioning — human-driven (2026-09-15; release-please RETIRED 2026-12-11)
- Release-please automatic tagging was parked permanently on 2026-09-15 and its
  workflow (`.github/workflows/release-please.yml`) was REMOVED on 2026-12-11 (noise
  auto-release PRs kept reopening; manual versioning is the version of record).
  Do not reintroduce automatic release tooling unless the user explicitly asks.
- Protocol: user merges a feature/fix PR and notifies the agent → user creates the
  annotated `vX.Y.Z` tag + GitHub Release on the release commit (compare notes like
  v0.11.2–v0.11.5), OR the agent opens a `chore: release X.Y.Z` PR to squash-merge.
- Semver (pre-1.0): `feat` → MINOR; `fix`/`perf`/`chore(release)`/`docs`/`test`/`refactor`
  → PATCH; `!`/BREAKING CHANGE → MINOR. Validate: `pnpm lint:commits --from origin/master --to HEAD`.

### Release convention (2026-09-18, maintainer-approved — binding)
- **Every feature/fix/refactor PR carries its own version bump** (`app/package.json` +
  `.release-please-manifest.json` + `app/CHANGELOG.md` edited in the PR's final patch commit),
  so `master` never stacks un-bumped releases. A standalone `chore(release)` PR is only for
  retro-syncs of missed bumps or explicit multi-PR chains ("bump at close").
- **Scope of the bump (amended 2026-11-04, maintainer-approved):** the bump is required when the PR
  can change the built artifact or the delivery pipeline — `app/src/**`, `app/prisma/**`,
  `app/next.config.ts`, `app/proxy.ts` / `app/src/proxy.ts`, runtime `app/package.json` fields,
  `.github/workflows/**`, `.github/actions/**`. **Exempt**: `docs/**`, `odd/**`, `**/*.md`,
  `README*`, `LICENSE*`, `**/*.test.ts`, `**/*.test.tsx`, `**/*.spec.ts`, `**/*.spec.tsx` and
  `app/tools/**` — none of it can change
  what production serves, so it rides into the next release's changelog instead of paying a tag
  (tsx amendment 2026-11-17: the project ships RTL `.test.tsx`/`.spec.tsx` suites; the rule
  exempts tests, not one extension)
  (v0.18.2 was a whole patch release for two paragraphs: that is the ceremony this removes).
  Follow-up: make it mechanical in CI (a step that fails when a non-exempt path changed and the
  three version files did not), so the rule stops depending on judgement.
- **UTF-8 BOM rule (machine-consumed files):** NEVER write versioned config/text
  (`app/package.json`, `.release-please-manifest.json`, `app/CHANGELOG.md`, tsconfig, YAML
  consumed by Node tooling) with PowerShell 5.1 `Set-Content -Encoding UTF8` — it prepends a
  BOM (EF BB BF) that breaks Node JSON parsers in CI (root cause of the PR #59 CI break).
  Write with `[IO.File]::WriteAllText/WriteAllBytes` using `UTF8Encoding($false)`, or verify
  `bytes[0] -ne 0xEF` after writing. Sonar TS sensors tolerate the BOM; Node tooling does not.
- **Any hand-made release PR merges with "Squash and merge", NEVER "Create a merge commit"**
  — keeps one release commit per release PR, the convention since the release-please era.
- Historical release-please diagnosis, silent-run escape hatches, and root-cause notes
  (PRs #27–#42): `docs/release-please-historia.md`.

## Definition of Done
A feature is done when it: (1) meets the requirement + acceptance criteria;
(2) respects business rules; (3) has tests per priority; (4) is documented;
(5) was reviewed (human PR or another AI session with these directives).
