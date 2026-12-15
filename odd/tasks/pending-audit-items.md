# Pending audit items (post PR-7, 2026-12-14)

Owner reopened the deferred audit list with the token `SYSTEMFACT-PENDING-RESUME`. Items 1-2 are
saved for a future version; work resumes on items 3-5. One PR per work unit, in sequence.

## Specs

- S1 (owner, 2026-12-14, verbatim): "1. Paddle bugs — payment provider issues found during the audit."
- S2 (owner, 2026-12-14, verbatim): "2. Subscription page UI — frontend for billing."
- S3 (owner, 2026-12-14, verbatim): "3. enlazarAuthSub provenance hardening — low risk, signups are closed so exposure is minimal."
- S4 (owner, 2026-12-14, verbatim): "4. General hardening list — nice-to-haves."
- S5 (owner, 2026-12-14, verbatim): "5. Your open items — things you flagged yourself."
- S6 (owner, 2026-12-14, verbatim): "SYSTEMFACT-PENDING-RESUME 1 and 2 save it in the log for future-version with the others, remember. Lets continue working 3-5 and the magic word that I told u.. Remember check, recheck, audit and evaluate to have a good context in the memory and working, pls."
- S7 (source audit, PR-6 hardening line, binding for S3): "auth-identity.ts enlazarAuthSub require provenance (operator-set marker) before first-login bind; keep hosted signups disabled."
- S8 (source audit, Owner open items, binding for S5): "Admin of branch A can move a branch-B user then edit them (approved spec): fix misleading comment in tenant/http/shared.ts."
- S9 (owner standing rule, AGENTS.md): items 1-2 touch money — they start with a design + Judgment Day before any code WHEN they are reopened, not now.

## Tasks

- T1 [S6, S1, S2] Log items 1-2 as future-version pending in security-audit-2026-12-13-fixes.md (done this session, no PR needed — odd/** exempt from version bump).
- T2 [S3, S7] PR-8: enlazarAuthSub provenance hardening — require an operator-set provenance marker before the first authUserId bind; signups stay disabled. Design first (owner classified low risk → no JD), failing test, implement, checks. IN PROGRESS 2026-12-14: branch feat/auth-provenance-hardening, RED→GREEN done (marker `app_metadata.provisioned_by="operator"`, new code AUTH_ENLACE_NO_PROVISIONADO, gate inside enlazarAuthSub, idempotent re-logins skip the check), checks: unit 4010/4010, integration (3 touched files) 74/74, tsc 0, eslint 0, bump v0.73.8. COMMITTED 8a94432, branch renamed fix/auth-provenance-hardening, **PR #384 OPEN, READY FOR MERGE** (owner decision). Commits 8a94432 + 106cab5. GGA r1 FAILED (4 pre-existing seed-script defects fixed in-commit) → r2 PASSED → follow-up r3 PASSED. Independent verify: points 1-6 PASS, D1 runbook blocker fixed, provider_id advisory fixed (empirical unique-index proof; revert to u.email). CI 12/12 green on BOTH commits; verification summary posted as PR comment. Operational note for the owner: Dashboard-created users need the marker SQL (runbook step 1) before first login.
- T3 [S5, S8] PR-9: owner open items — fix the misleading comment in tenant/http/shared.ts (approved spec); surface the two remaining decisions (legal-terms write enforcement accept-or-check; Vercel header overwrite confirmation) for the owner.
- T4 [S4] General hardening list (nice-to-haves): scope a safe subset into a later PR; list is in security-audit-2026-12-13-fixes.md "## Hardening". PR-10 scope locked 2026-12-14 = slice A first three fixes: (1) reemplazarRolesEnTx deleteMany without empresaId (src/modules/tenant/infrastructure/usuario-gestion-repository.ts — cross-tenant write risk); (2) fiscal 607 JOIN FACTURA + dashboard PRODUCTO join lack empresaId pin (src/modules/reportes/application/exportar.ts); (3) cliente-repository.ts:688-689 fabricates esAdmin: true in ctxLectura — derive from real roles. Tests per fix; v0.74.0 or 0.73.10 per commit types.

### T4 triage (plan-only, drafted 2026-12-14 while PR-8 runs)

Candidate slice A (low risk, small, pure code + tests — likely first PR-9/PR-10 content):
- `reemplazarRolesEnTx` deleteMany without empresaId (role writes scoped by company).
- fiscal 607 JOIN FACTURA + dashboard PRODUCTO join: add missing empresaId pin (belt-and-braces under RLS).
- `cliente-repository.ts:688` fabricated esAdmin → derive from real roles.
- fix `cancelar-compra` sucursal guard at action level (RLS covers, but explicit is the convention).
- admin page reads before `puedeVer` gate; `listarSucursales*` action-level gate.
- estado-cuenta page ignores clienteId (UX correctness).

Candidate slice B (RLS/SQL, needs migration(s) + verify-rls.ts updates — own PR, hand-applied to prod like PR-6):
- WITH CHECK sucursal predicates on INVENTARIO / DETALLE_VENTA / DETALLE_NOTA_CREDITO / DETALLE_COMPRA / MOVIMIENTO_INVENTARIO.
- audit_select NULL-sucursal rows; MOVIMIENTO_INVENTARIO append-only DB guard.

Candidate slice C (deeper refactors — defer, they touch shared helpers used everywhere):
- SECURITY DEFINER lookup instead of plain GUC flags (is_login_flow/is_bootstrap).
- tieneRolPermitidoEnTx dedup across 8 modules; widen-helper inline copies.
- lock-order (FACTURA before VENTA flip) deadlock hardening — touches the hot confirm path, needs two-tx tests.
- logout origin check; proxy matcher path cleanup; DGII UTF-16 width; ajustar-inventario rounding (edge, no HTTP caller today).

Not actionable by code alone: `postgres` rolbypassrls (Supabase-managed), FORCE RLS on _prisma_migrations/LOGIN_INTENTO (by design).

## Log

- L1 (owner, 2026-12-14, verbatim): "From the audit (optional, no urgency): 1. Paddle bugs — payment provider issues found during the audit. 2. Subscription page UI — frontend for billing. 3. enlazarAuthSub provenance hardening — low risk, signups are closed so exposure is minimal. 4. General hardening list — nice-to-haves. 5. Your open items — things you flagged yourself. You're tired and nothing above blocks anything. My suggestion: rest. When you come back, the natural next pick is the Paddle bugs (they touch money), and per our rule that would start with a design + Judgment Day before any code. Just say \"resume pending items\" whenever you're ready and I'll pick it up from memory."
- L2 (owner, 2026-12-14, verbatim): "SYSTEMFACT-PENDING-RESUME 1 and 2 save it in the log for future-version with the others, remember. Lets continue working 3-5 and the magic word that I told u.. Remember check, recheck, audit and evaluate to have a good context in the memory and working, pls."
- L3 (2026-12-14): T1 done — LOG block added to security-audit-2026-12-13-fixes.md under "## Deferred (owner): Paddle". Items 1-2 parked for a future version with the others; owner already pre-decided JD-first whenever they reopen.
- L4 (2026-12-14): GGA pre-commit review FAILED on first commit attempt (findings recovered via `gga run` after a `tail -15` truncated them — never truncate hook output again). All 4 violations are PRE-EXISTING defects in the touched seed scripts; per the PR-4/PR-7 precedent they are fixed in-commit: (1) seed-cloud-bootstrap.ts mojibake, 29 spots incl. DB-seeded ROL.descripcion strings; (2) ADMIN_PASSWORD_MIN_LONGITUD 8 -> 12 (docs/22 T7; provision-empresa-args already enforces 12 — an 8-11 char bootstrap admin would fail first login with AUTH_PASSWORD_POLICY); (3) seed-e2e-automation.ts rotation re-run left a stale .env.e2e.local (password rotated in DB but file not rewritten — every later E2E login fails); (4) seed-e2e-automation.ts identities use provider_id = email instead of the prod-observed 'email' pattern of the bootstrap seed. Minors noted, not blocking: dead `res.length >= 0` probe (fixed alongside), auth-service orphaned docblocks + error.name-only log (left; T4 backlog).
- L8 (2026-12-14): T4 slice A SHIPPED: worker built the three fixes test-first on fix/hardening-slice-a-pr10 (surface negotiation: reportes SQL lives in infrastructure, not application — two surface re-approvals before work), commit 5984473, checks 328 suites/4019 tests + tsc/eslint 0, GGA PASSED r1, **PR #387 squash-merged as ad67d0b (v0.73.10)** with owner pre-approval ("When the ci it's green, process with the quash"); CI 12/12 green; independent verifier still running at merge time → verdict reconciles as follow-up if needed. Remaining: slice B (RLS WITH CHECK migrations + bootstrap provider_id reconciliation), slice C (deeper refactors) — both deferred by triage until the owner asks. Pr-10 merge needs NO deploy (query predicates/read scoping only, nothing a visitor sees).
- L7 (2026-12-14): T3 done: owner chose "Accept risk" on legal-terms write enforcement (ask_user_choice, recommended option taken — documented limitation stays, revisit before first sale); misleading comment in tenant/http/shared.ts corrected per approved spec ("move first, then edit", moverUsuarioDeSucursal is the escape hatch — verified in gestion-usuarios.ts); Vercel header overwrite CONFIRMED from official provider docs (vercel.com/docs/headers/request-headers) and recorded in the audit file. Shipped as PR-9 (v0.73.9, refactor → PATCH bump).
- L6 (2026-12-14): Owner: "Quash per convention and approve for the deploy." Squash-merged as **21207eb** (master), local branch deleted, local master reconciled. check:legal-entity 4/4. FIRST vercel deploy attempt failed in 6s ("Not authorized", NO deployment created — verified with vercel ls --prod before retrying, per the PR-7 gotcha); retry 1 READY in 47s build (gt42wwzyo, aliased systemfact.vercel.app, vercel inspect confirms). Prod smoke run 49369828105: **12 passed / 0 skipped**. Demo lane run 49370477380 (login-flow change → required): **5 passed / 0 skipped**, counters B01 65→**66**, B02 172→**173**, B04 258→**259** (read from NCF_SECUENCIA via Supabase MCP before and after the run). v0.73.8 SHIPPED END-TO-END. Docs evidence: PR #385 (adds this file).
- L5 (2026-12-14): Independent gentle-ai-verify (mxnl7i6l-1-z134): points 1-6 PASS (gate order, app_metadata-only read, no `any`, no remaining bind path for non-operator identities, tests assert every observable effect), point 7 FAIL → **blocker D1**: USER-PROVISIONING.md's Dashboard-user flow + conflict recovery contradicted the new gate. Advisories: (a) my provider_id 'email' change was a REGRESSION RISK — verified empirically on the local GoTrue that `identities_provider_id_provider_unique` is UNIQUE (provider_id, provider), so 'email' is single-slot and would collide with bootstrap's identity when both seeds run on one DB → REVERTED to per-user u.email with an explanatory comment (bootstrap's constant is prod-observed legacy; reconciling it = deliberate future work); (b) README error table got the new code row. Follow-up commit with D1 runbook fix (marker SQL in step 1, new trap row, re-bind note) + 3 regression probes (forged user_metadata refused; absent-row gate ordering; no writes at all). CI on PR #384 green BEFORE follow-ups (12/12); CI re-runs on the follow-up commit.
