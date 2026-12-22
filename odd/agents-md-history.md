# AGENTS.md — history, incidents and rationale

The narratives and measurements behind the rules in `C:/SystemFact/AGENTS.md`.
The rules file keeps only what binds; this file keeps why. Sections link back
from the rule they support. Newest first per topic.

## Rules with their origin story

### Production deploy gate (rule: a merge is not done until it reaches production and the smoke says so)
On **2026-11-04** production was serving a build **22 days old** (`2a76c31`, PR #118) while
`master` was at **v0.18.0**. Every CI lane was green, production was a month behind, and
the deployment was the only place the missing auth gate showed. That is why "merging is
not shipping" is a rule, why the agent deploys and runs the smoke after every deploy with
counts reported. Amended **2026-12-22**: once the merge's CI is green, the agent deploys
and smokes automatically — no deploy-approval request; `check:legal-entity` stays a hard
stop when red, and schema-carrying deploys still wait for the owner's privileged migration
launcher. Auto-deploy follows the merge author rule: only PRs authored by `Wilfredery`;
any other author's merged change needs the owner's explicit approval before deploy.

### UTF-8 BOM rule (rule: never write machine-consumed config with PowerShell 5.1 `Set-Content -Encoding UTF8`)
PowerShell 5.1 prepends a BOM (`EF BB BF`) that breaks Node JSON parsers in CI. Root cause
of the **PR #59 CI break**. Sonar TS sensors tolerate the BOM; Node tooling does not.
Write with `[IO.File]::WriteAllText/WriteAllBytes` using `UTF8Encoding($false)`, or verify
`bytes[0] -ne 0xEF` after writing.

### Release-please retirement (rule: no automatic release tooling unless the owner asks)
Release-please automatic tagging was parked on **2026-09-15** (noise: auto-release PRs
kept reopening) and its workflow was **removed on 2026-12-11**. Full diagnosis, silent-run
escape hatches and root-cause notes for PRs **#27–#42**: `docs/release-please-historia.md`.
Manual versioning is the version of record. A standalone `chore(release)` PR is only for
retro-syncs of missed bumps or explicit multi-PR chains ("bump at close").

### Version bump guard (rule: enforced mechanically since the `version-bump` job)
Before the guard existed, the bump depended on judgement. **v0.18.2** was a whole patch
release for two paragraphs of docs — the ceremony the exemption list removes. The guard
(`app/tools/scripts/check-version-bump.mjs`) loads itself from the base branch so a PR
cannot weaken it.

### Dependabot removal (rule: nothing updates itself)
Dependabot was **removed entirely** on **2026-11-07**; there is no `.github/dependabot.yml`.
Dependabot once proposed `@types/node` **26.6.6** for a Node 24 project — typing against
another major's API is how imports compile and then fail at runtime. That miss is why
automatic version PRs are gone and pinned action SHAs are reviewed deliberately.

### Judgment Day before high-risk code (rule: run the dual blind review on the design first)
The **billing-design JD (2026-12-10)** caught **10 real money/security/data defects across
3 rounds** before any code existed. Fixing them at design stage cost a few subagent sweeps
instead of a rebuild. Small, low-risk designs skip it.

### Judgment Day and review lenses gated by scope (rule: gate how often and how many run, never weaken the model)
On **2026-12-22** the owner rebalanced `HighOpencode-week` after measuring token burn: the
orchestrator moved to `deepseek-v4.1-flash/high`, which ran a full ODD UI task end-to-end
for **$0.076** (59 calls, 57k output incl. 37.6k reasoning) against ~$0.94 for an earlier
`glm-5.4/high` session on lighter work. `gentle-ai-verify` moved from
`mimo-v2.6-flash/medium` to `deepseek-v4.1-flash` after a verifier loop spent ~38 calls
over ~40 minutes on Windows `cp -al` hardlink copies ("Too many links") before a parent
redirect. A review-lens sweep is the real call-storm risk (a judge model once made 494
calls in one session). Decision: keep the premium models on judges and fixes (JD is rare
and protects money/auth/schema), gate spend by scope — one JD per high-risk design in its
own single-topic session, at most 2 targeted lenses per PR, none on docs-only or tiny
diffs. Rule: "Judgment Day and review lenses are gated by scope" in `AGENTS.md`.

### Coverage asserts content (rule: "no problems found" is never proof a screen works)
The **2026-12-11 black-screen lesson**: `/aceptar-terminos` shipped **black** through three
green lanes because each lane only checked "no errors / no CSP violations / URL correct".
Two follow-up rules came from the same incident:
- **A workaround inside a test/helper is a bug report, not a fix**: the login helper masked
  a double-redirect race with a hard reload for months. When a transition only passes
  because the test works around it, stop and fix the app behavior.
- **Any new screen or flow the owner verifies manually gets a journey E2E BEFORE the next
  feature ships** (owner verify-loop): the owner's manual check is acceptance, never the
  only coverage.
- **Server Actions decide the post-action landing in ONE redirect** (Next 16): an action
  redirect followed by a layout/gate redirect can race the client router into an empty
  hydrated root — a black page with the correct URL and zero console errors.

### RLS policy form is measured (rule: do not "optimize" the `current_setting(...)` policies)
Supabase advisor `auth_rls_initplan` flags the `current_setting(...)` policies (55 of
them). Measured on **1.2M rows** under a non-superuser role: `(select current_setting(...))`
only helps full-tenant scans (**33.8 ms vs 18.5 ms**), is noise on paginated lists
(**0.055 vs 0.068 ms**) and disables parallel plans. Production tables are under **2.3k
rows**. Rewriting 55 tenant-isolation policies is not worth the risk. Re-measure only if a
tenant table passes ~1M rows. Details: `odd/tasks/refactor-optimizacion-r2.md`.

### UI/layout: effective viewport (rule: verify at multiple viewports INCLUDING the user's effective one)
Display scaling and browser zoom shrink the CSS viewport below the physical resolution
(the owner's laptop renders **≈1093×600 effective**). Three bugs (**v0.60.1, v0.63.1,
v0.63.2**) existed only at the effective size. The collapsed rail state was checked "by
numbers" (getComputedStyle) and still shipped broken. Screens at **1366×768 AND 1920×1080**
are the minimum pair for this project.

### One mutation per command (rule: run git mutations as single commands, check what the PR contains)
Compound bash chains with `&&` + swallowed errors dropped a file from a PR
(**v0.61.0** shipped a fix production lacked) and landed commits on the wrong branch.

### Merge on green CI (rule: the agent merges as soon as required checks are green; no per-PR approval)
Earlier on 2026-12-22 the owner approved merges per PR in conversation. Later the same day
the owner amended the rule: a green CI (including `CI gate`) is the merge authorization —
the agent merges without asking again. `master` still advances only through a reviewed,
green PR, and production deploys still need the owner's explicit deploy approval (amended
 the same day: deploys now run automatically once CI is green — see "Production deploy
gate").

**Security condition added later on 2026-12-22:** auto-merge and the auto-deploy that
follows apply ONLY to PRs authored by the owner account `Wilfredery`; a PR from any
other author needs the owner's explicit approval before merge and before deploy.

### Token discipline (rule: new session at ~50% context, background waits, short outputs)
On 2026-12-22 a routine session (three small docs/chore PRs) spent about $2.51 on 114
calls: 8.66M cached context tokens (91%), 99k new input and 20k output. Every call re-read
the whole conversation, which grew from 34k to 96k tokens. The owner saw 18% of the weekly
allowance used with five days left. The three rules cut what multiplies the price: the
number of calls and the context each one re-reads.

### Deferred by the owner (rule: do not reopen these until the owner does)
- **Paddle webhook route** (`app/src/app/api/webhooks/paddle/route.ts`): reported on 2026-12-22
  as calling `prisma.$transaction` directly instead of `withTenantTransaction`. The owner
  deferred it on 2026-12-22 to the long term, after the project is released for sales. Do not
  schedule, fix or re-audit it unprompted; it stays on the pending list as deferred.

## Reference notes

- **Prisma / pg deprecation warning:** production logs `DeprecationWarning: Calling
  client.query() when the client is already executing a query`. Known upstream Prisma
  adapter bug (prisma/orm **#31409**, **#31112**, **#30925**): harmless on pg 8 (queued),
  pg 9 will refuse it. Not reproducible locally, not caused by our code. Before any pg 9 /
  adapter upgrade, re-check those issues and run the integration suites plus the prod demo
  lane.
- **Release protocol (pre-1.0 semver):** `feat` → MINOR; `fix`/`perf`/`chore(release)`/
  `docs`/`test`/`refactor` → PATCH; `!`/BREAKING CHANGE → MINOR. Validate:
  `pnpm lint:commits --from origin/master --to HEAD`. Compare notes like v0.11.2–v0.11.5.
- **prod-smoke deliberate policies:** traces and screenshots are OFF (a trace of a real
  production login can capture the password; artifacts upload in a public repo) and there
  is NO Vercel protection-bypass option (the lane must see what a visitor sees). Details:
  `odd/tasks/prod-smoke.md`.
- **Tenant transaction convention in full:** `docs/19-directivas_desarrollo.md` §3.1.
