# Refactor + optimization, round 2 (2026-12-19) — audit result

Owner request (verbatim): "Do a process again to improve, check, correct and fix just in case refactor and optimize the project". Read-only audit; nothing changed in code yet. Round 1: odd/tasks/refactor-optimizacion.md.

## Specs
- S1: two passes (signals/code reading, then measurement); only measured items become work.
- S2: fiscal/NCF/stock/money and RLS (tenant isolation) = high risk: no change without measured benefit + review.
- S3: deploys need explicit owner approval per this round (round 1 approval was for that arc).

## Findings and verdicts
| ID | Finding | Evidence | Verdict |
|----|---------|----------|---------|
| R2-1 | 55 RLS policies re-evaluate current_setting() per row (advisor auth_rls_initplan) | Probe, 1.2M rows, 5 tenants, non-superuser role: full-tenant scan 33.8 ms vs 18.5 ms with (select ...); paginated LIMIT 25 0.055 vs 0.068 ms (noise); (select ...) also disables parallel plans. Probe Q2 discarded (sequence-sharing artifact). Prod biggest table = 2,274 rows | DO NOT CHANGE (risk on tenant isolation > gain) |
| R2-2 | 46 unindexed FKs (advisor INFO) | Prod stats: all tables < 2.3k rows; app never deletes parents (soft deactivate); child lookups by parent already covered by uniques/B2 indexes | NO ACTION; revisit if tables grow |
| R2-3 | 11 "unused index" notices | They are the indexes created today (no traffic yet) + the 2 partial uniques | DO NOT DROP |
| R2-4 | ROL has 2 permissive SELECT policies (advisor) | 6 findings, one table | NO ACTION (part of RLS, same as R2-1) |
| R2-5 (DONE v0.84.15 pending prod apply) | 4 trigger functions with mutable search_path (usuario_login_flow_column_guard, empresa_activa_guard, empresa_codigo_immutable, usuario_nombre_prefijo_guard) | All plpgsql triggers, NOT SECURITY DEFINER (migrations 20261114130000, 20261121200000, 20261122100000) so run with caller privileges; advisor WARN is generic | CANDIDATE: one migration `ALTER FUNCTION ... SET search_path = public, pg_temp` (low risk, hygiene); needs independent verifier + owner running the prod migrate launcher |
| R2-6 | Leaked-password protection disabled (Auth) | Supabase Pro feature | NO ACTION; belongs to the existing "move to paid plan" pending item |
| R2-7 | pg "client already executing a query" DeprecationWarning, 9 error-level lines/24h in Vercel logs | Known upstream bug prisma/orm #31409 #31112 #30925 (adapter-pg 7.10 + pg>=8.19); NOT reproducible locally (8 patterns); harmless on pg 8.23 (queued); pg 9 will refuse | NO CODE CHANGE; keep pg pinned 8.x, do not bump pg/adapter until upstream fixed; record in AGENTS.md |
| R2-8 | AGENTS.md CI section lacks the schema-drift gate added in v0.84.12 (docs rule: document new commands) | grep: no mention of check:schema-drift in AGENTS.md/docs | CANDIDATE: docs-only PR (no deploy) |
| R2-9 (DONE v0.84.16: 1279 -> 474 lines, 43 suites/665 tests identical) | AdministracionScreen.tsx 1279 lines (UI) | wc -l; same shape as CxcBoardScreen | OPTIONAL: verbatim split like B8 (needs deploy + demo lane) |
| R2-10 | Authz coverage | 80 server actions: 0 real gaps (17 heuristic hits verified: reportes delegate to shared helper + use-case role gate; own-user prefs; session reads). 7 route handlers: session + tenant tx; reportes exports delegate to use-case gate; csp-report public by design; paddle webhook signature + bootstrap | OK |
| R2-11 | Invariants | no money as number, no manual date math, no empty catch, no analytics scripts (ADR-022 holds), 1 intentional console.log (csp-report.ts:211) | OK |

## Unverified (stated, not hidden)
- 13th reportes use-case file without a visible role-gate reference (likely a helper) not identified.
- N+1 loop detection by regex is unreliable (it missed the known deliberate NCF/stock loops).
- Raw $queryRaw tenant-filter audit across all repositories not done in this round (round 1 data-layer pass covered the hot queries).
- Two explorers and one earlier worker died on network drops; their checks were redone inline.

## Log
L1 (owner 2026-12-19): "Do a process again to improve, check, correct and fix just in case refactor and optimize the project"

## Follow-up noted by the R2-5 verifier (not done, out of scope)
Two older trigger functions have no pinned search_path and were NOT listed by the advisor: `systemfact_audit_readonly` (20260918) and `systemfact_usuario_auth_user_id_no_null` (20260930). Candidate for a future sweep once the advisor or a review flags them.
