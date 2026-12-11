# billing-pr3b-export — per-company data export (billing PR3b)

Billing feature PR3b per odd/tasks/billing-feature.md (design v4 + amendment A) after
PR3a shipped the dormant enforcement gate (v0.56.0, PR #333). Session continues the
owner-approved billing chain; one PR at a time, master at v0.56.0.

## Specs

- S1: "Continue the billing feature — read the Engram session summary and
  systemfact/billing-design-judgment-day, then build PR3b (per-company export)."
- S2: Design D4 (billing-feature.md): "PR3 gate + lock + per-company export (zip,
  includes the company's own COBRO_SUSCRIPCION list)". Under the Paddle amendment (A3)
  no COBRO_SUSCRIPCION table exists; the company's own billing records are its
  SUSCRIPCION ledger rows + its EVENTO_PADDLE events — the export includes those, and
  this mapping is the documented design intent (memory: "zip with the company's own
  data" incl. its billing list).
- S3: Design D4 enforcement list: "ALWAYS allowed, even locked: plan selection +
  payment instructions, cancellation request, Ley 172-13 rights requests, per-company
  data export." The export route NEVER gates on subscription state (reads stay open;
  withTenantTransaction default `omitir`), so a locked tenant's admin can still
  download.
- S4: Memory (billing-design-judgment-day): "PR3b = per-company data export screen +
  route (like clientes/[id]/exportar-datos; admin-only; zip with the company's own
  data)". Route skeleton, auth, caps and typed errors follow
  src/app/(app)/clientes/[id]/exportar-datos/route.ts exactly.
- S5: Admin-only: role gate INSIDE the transaction via tieneRolPermitidoEnTx with
  exactly ["Administrador"] (ROLES_ADMIN_ONLY), 403 NO_AUTORIZADO before any read;
  empresaId only from the session context, never from a URL param.
- S6: Capped export: every dataset queries LIMITE+1, trims, exposes `truncado`
  flags (cliente export precedent, LIMITE 1000). Explicit `select` projections;
  every query pins ctx.empresaId (defense in depth on top of RLS GUCs).
- S7: Response: application/zip attachment, filename without PII beyond empresa id,
  Cache-Control no-store, X-Content-Type-Options nosniff, UTF-8 no BOM; typed errors
  via respuestaError shape {ok:false,error:{code,message}}.
- S8: The /suscripcion page gains an admin-only download entry (esAdmin gate, same
  pattern as the plan buttons). No new page → no session-smoke PAGES entry.
- S9: Version bump MINOR (0.57.0) in the PR's final patch commit (three version
  files, BOM-free). No migration in this PR.
- S10: Zip via a direct dependency on fflate 0.8.3 (already in the pnpm tree
  transitively via pdfkit; no advisories) — PR body quotes why and shows the prod
  audit gate result.

## Tasks

- T1 (S1-S4): task file. Route: inline (this commit).
- T2 (S6,S7): RED tests — route.test.ts (mocked collaborators, cliente precedent
  shape) + use-case unit test (truncado flags, empresaId pinning). Route: inline.
- T3 (S2,S5,S6): infrastructure export-repository (per-dataset capped selects in
  suscripciones/infrastructure, Prisma access allowed there) + application use case
  `exportarDatosEmpresa(tx, ctx)` returning typed result with manifest (counts,
  truncado, fecha). Route: inline.
- T4 (S2,S7,S8): GET route src/app/(app)/suscripcion/exportar-datos/route.ts with
  fflate zipSync; admin-only link on /suscripcion page. Route: inline.
- T5 (S9): lint + strict typecheck + unit suite green; version bump 0.57.0.
  Route: inline.
- T6: Judgment Day dual review over the diff (security-relevant: whole-company data
  exposure; owner standing rule) → fixes → branch push + PR. Route: inline +
  jd-judge-a/b.

## Log

- L1: "Continue the billing feature — read the Engram session summary and
  systemfact/billing-design-judgment-day, then build PR3b (per-company export)."
  (2026-12-11, this session's request.)
- L2: Context recovered from Engram session summary (2026-12-10) + topic
  systemfact/billing-design-judgment-day (obs 1513): PR3a shipped v0.56.0; PR3b next;
  PR4 = cancellation + purge; PR5 = legal 1.4 before PR4 deploy.
- L3: Exploration delegated (2 rounds, gentle-ai-explore): route/zip/RLS conventions
  and repository inventory recorded above in Specs; zip dependency chosen = fflate.
- L4: Judgment Day round 1 over fd2e9d4+c0d1a39 (2026-12-11). Judge B: PASS with
  2 MODERATE (audit values bypass the proyectarCambioAuditoria allowlist; no test
  pins the repository where clauses) + 5 MINOR. Judge A: FAIL with 1 SEVERE — the
  bootstrap-only EVENTO_PADDLE select policy made the tenant read return [] silently
  under RLS — plus MODERATEs (export incomplete for its stated purpose; unmapped
  Paddle events silently excluded) and MINORs (zip inside the tx; raw invariant
  throw; unbounded sucursales findMany; weak route-test fixture). Merged fixes:
  migration 20261211020000_evento_paddle_export (tenant-scoped select policy, own
  commit) + real-RLS integration test; 4 new capped datasets (detallesVenta,
  notasCredito, notasDebito, inventario); audit rows now export the allowlisted
  projection only; ZIP built after the tx closes; typed 500 EXPORTACION_FALLIDA +
  dedicated EXPORTAR_DATOS_NO_AUTORIZADO 403; ROLES_ADMIN_ONLY hoisted to
  tenant/http/shared (cliente re-exports); repository where-clause unit tests; full
  -shape route fixture (every ZIP entry parsed). DOCUMENTED NARROWING (accepted
  instead of a fix): EVENTO_PADDLE rows with empresaId NULL are bootstrap-only and
  never appear in a tenant export (unattributable events are operator-visible only);
  sucursales uncapped by design (a company has a handful of branches; silently
  trimming them without a truncado flag would corrupt the snapshot).
- L5: Environmental incident during integration (diagnosed separately per the
  incident rule): systemfact_test had drifted (tables owned by postgres, harness
  role it_migrator lacking TRUNCATE). Repaired with the repo's own idempotent
  provision-integration-db.sql + re-GRANT TRUNCATE; the new migration was applied to
  systemfact_test by psql with _prisma_migrations bookkeeping (prisma CLI points at
  the dev DB; CI applies migrations itself).
- L6: SHIPPED 2026-12-11: PR #334 closed (migration commit used `db:`; the guard
  only allows `migrate`) and recreated cleanly as PR #335 (same tree, verified vs
  master). CI gate green → squash-merged 406ba12 → master CI green →
  check:legal-entity 4/4 → prod migration applied+verified via MCP → deployed
  dpl_VGsJLW7934EQvnvQmBdGsGYp9jUA → prod smoke 12 passed / 0 failed / 0 skipped
  (run 48712347156) → tag+release v0.57.0. No demo lane (no sales/payments/
  returns/login changes).
