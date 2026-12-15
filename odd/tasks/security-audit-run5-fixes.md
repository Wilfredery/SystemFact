# Security-audit run-5 fixes

Fixes the confirmed findings of security-audit run-5 (see run-5 FINAL-REPORT.md, memory topic
`systemfact/security-audit-run5-results`). One PR per work unit, strictly in sequence. Paddle-arc
items stay parked in odd/tasks/security-audit-2026-12-13-fixes.md (Deferred Paddle, 2026-12-15 log).

## Specs

- S1 (run-5 owner decision, verbatim): "Start" — owner approved the recommended order: PR-1 operator
  TLS cluster, PR-2 subscription cancel-loop clamp, PR-3 credit gate, PR-4 page-ceiling sweep,
  PR-5 low cluster; Paddle arc stays parked for future features (logged 2026-12-15).
- S2 (X-3658dc80aa / X-06dd2ee1da / X-8bed70a4b4, run-5 confirmed): `app/tools/scripts/backup-cloud-db.ps1`
  defaults libpq `sslmode=require` (encrypt WITHOUT certificate verification) and never supplies a CA:
  default `-SslMode` to `verify-full` for cloud hosts and mount/pin the Supabase Root 2021 CA (the PEM
  used by `app/src/lib/supabase-ssl.ts`) into the docker container as `sslrootcert` on every
  psql/pg_dump invocation; fail loudly when the CA file is missing. Keep `require` only for local hosts.
- S3 (X-c7b101ec02..X-99249c312d cluster, run-5 confirmed): every operator/E2E DB client builds its
  connection from a raw DSN with NO ssl object (node-postgres resolves `ssl:false` = plaintext):
  `app/e2e/utils/db.ts:13`, spec-local pools in `app/e2e/factura-print.spec.ts:23` and
  `app/e2e/recibo-print.spec.ts:19`, `app/tools/scripts/diag-cxc-prod.ts:35`,
  `app/tools/scripts/prod-connection-diag.ts:28`, `app/tools/scripts/seed-cloud-bootstrap.ts:732`,
  `app/tools/scripts/set-prod-app-role.ts:45`, `app/tools/scripts/suscripcion-operador.ts:55`.
  Pass the pinned-CA ssl object (`supabaseDatabaseSsl(...)` from `app/src/lib/supabase-ssl.ts`) to each,
  mirroring `app/src/lib/prisma.ts:8-14`.
- S4 (X-1b5eba94fa, run-5 confirmed): `app/tools/scripts/fix-cloud-ssl.ps1` re-introduces the
  unverified-TLS DSN (`?sslmode=require&uselibpqcompat=true`) to Vercel production/preview and is not
  deprecated: mark it deprecated/refuse to run (hard fail with pointer to `harden-cloud-tls.ps1`).
- S5 (F-568d32bb94, run-5 confirmed): a `DATABASE_URL`/`DIRECT_URL` carrying `sslmode` or
  `uselibpqcompat` silently degrades pinned-CA TLS to unverified (`pg` merges `parse(connectionString)`
  last, per the module's own documented contract at `supabase-ssl.ts:18-22`): make the runtime FAIL
  CLOSED — throw at startup when the DSN's query string carries those params. Guard must NOT break local
  dev DSNs (verify `app/.env.example`, seeds, e2e fixture DSN shapes first); test-first.
- S6 (X-570b912715, run-5 confirmed): `app/tools/scripts/supabase-prod-migrate.ps1` builds prod DSNs
  with no TLS parameter and runs `prisma migrate deploy` with them: build the operator DSN param-free
  and enforce verification for the CLI step the way `harden-cloud-tls.ps1` does (marker/scrub check),
  so no step of the flow is unverified.

## Tasks

- T1 (S2..S6) → PR-1 "Operator tooling TLS verification": implement S2-S6 in one work unit + version
  bump (src changes). Route: worker + GGA pre-commit review + focused tests.
  ✅ DONE — PR #388, commit ee72e0d, squash-merged 058e990 (v0.73.11), CI green, deployed h50yjelgh,
  prod smoke 49439967339: 12 run / 0 skipped, all passed. GGA r1 FAILED (2 pre-existing defects in
  touched files fixed in-commit) → r2 PASSED.
- T2 (X-db5e88df3e) → PR-2 clamp: expired `fin` ⇒ no notice-day extension in
  `app/src/modules/suscripciones/domain/fechas-suscripcion.ts` / `estado-suscripcion.ts` (money →
  small low-risk design: normal checks, no JD per owner rule).
  ✅ DONE — PR #389, commit 7c38742, squash-merged ce16d5f (v0.73.12), CI green, deployed 3804bzj27,
  prod smoke 49442912628: 12 run / 0 skipped, all passed. GGA r1 PASSED.
- T3 (F-3ce59445e2) → PR-3 credit gate: skip non-positive `saldoPendiente` rows in
  `app/src/modules/cobros/application/credit-port.ts:146-159` mirroring `saldo-cliente-port.ts:11-13`.
  ✅ DONE — PR #390, commit c031dc9, squash-merged 3abb5be (v0.73.13), CI green, deployed 4w6jo3g88,
  prod smoke 49444859616: 12 run / 0 skipped, all passed. GGA r1 PASSED.
- T4 (6 low findings) → PR-4 page-ceiling sweep: `PAGINA_MAXIMA` into venta (validations.ts:116 /
  venta-service.ts:527), venta-drafts, compra, inventario, proveedor, cobros transports.
  ✅ DONE — PR #391, commit (branch feature/audit-run5-page-ceilings), squash-merged 10bb982
  (v0.73.14), CI green, deployed cb0t9ox0p, prod smoke 49448623744: 12 run / 0 skipped, all passed.
  GGA r1 FAILED (output truncated; findings never identified) → two re-runs on identical content
  PASSED; the plausible concern (PAGINA_INVALIDA catalog) verified pre-existing and compliant.
- T5 (low cluster) → PR-5: conventional-commits delimiter hardening; ANSI-strip in operator CLIs;
  branch-switch last-admin guard + stale-esAdmin re-proofs; proxy redirect cookie carry-over;
  `.env.e2e.local` mode 0600; supabase/config.toml minimum_password_length 12.
  ✅ DONE — PR #392, commit (branch feature/audit-run5-low-cluster), squash-merged 7520385
  (v0.73.15), CI green, deployed hz8yh6adn, prod smoke 49452819022 (counts at close). Worker
  interaction_required once → parent approved 4 derived test paths (tests + behavior = one unit);
  GGA r1 PASSED. Hosted Supabase dashboard settings (password 12, signups off) remain OWNER actions.
- T6 → docs evidence PR (this document's task evidence + the uncommitted odd/ log lines; docs-only,
  no version bump per the release convention exemption).

## Log

- L2 (2026-12-15, parent): PR-5 commit slice exceeded the ~400-line guideline (618 insertions, 21 files, ~60% tests) — the 7 approved low-cluster fixes shipped as ONE reviewable unit per the owner-approved order; delivery shape: single PR.
- L1 (2026-12-15, owner, verbatim): "With the paddle, save in the log that u have pending with the
  others in the future. 1. The github yes. 2. Can u check it by yourself. The paddel one as I told u
  keep the information in the log with the others to work in future features. After answer u this,
  whats the order recommendation to start working on this." — followed by "Start" (2026-12-15):
  owner approved starting the fix arc in the recommended order.
