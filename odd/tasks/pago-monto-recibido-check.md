# PAGO "montoRecibido" CHECK — database guard for the cash-tendered amount

> **Status:** `JUDGMENT: APPROVED` (Judgment Day round 1, 2026-12-24: judge A 6 rows and
> judge B 7 rows, NO BLOCKER or CRITICAL; every WARNING/SUGGESTION folded into this
> revision). Code may start. High-touch area (money data + schema migration).

## Specs

- **S1** (owner, 2026-12-24, verbatim): "Yes, but run Judgment Day on it first" — answer to
  "Add the DB safety check (montoRecibido must be >= monto) to the PAGO table? It only
  blocks invalid rows. Easy to remove. Needs your migration launcher."
- **S2** The database refuses a `PAGO` row whose `montoRecibido` is set unless the row is a
  COBRO, `montoRecibido > 0` and `montoRecibido >= monto`. A NULL `montoRecibido` is always
  accepted (card/credit rows, refunds, rows created before the CAMBIO feature). The CHECK is
  a second wall behind the application checks (`confirmar-venta.ts:210-214, 337-343`,
  `registrar-cobro.ts:160-167`), never a replacement. Scoping to `tipo = 'COBRO'` encodes the
  schema invariant "refund/credit rows keep NULL" (`schema.prisma:645-647`, JD-A-004/JD-B-003);
  it is not scoped to `metodoPago` on purpose (only EFECTIVO exists; a future method that
  also tenders cash stays valid).
- **S3** Migration (own commit, own folder), written like the precedent
  `20261206120000_producto_margen_porcentaje` (header with WHY / interactions checked /
  IDEMPOTENT / ROLLBACK):
  ```sql
  SET LOCAL lock_timeout = '3s';
  ALTER TABLE "PAGO" DROP CONSTRAINT IF EXISTS "PAGO_montoRecibido_cambio_check";
  ALTER TABLE "PAGO" ADD CONSTRAINT "PAGO_montoRecibido_cambio_check"
    CHECK ("montoRecibido" IS NULL OR ("tipo" = 'COBRO' AND "montoRecibido" > 0 AND "montoRecibido" >= "monto"));
  ```
  Plain `ADD CONSTRAINT` (NO `NOT VALID`/`VALIDATE`): `prisma migrate deploy` runs the whole
  file in ONE implicit transaction, so the ACCESS EXCLUSIVE lock is held to commit either way
  and the split buys nothing (JD-A-001/JD-B-001); at 226 rows the scan is trivial.
  `lock_timeout` makes the ALTER fail fast instead of queueing every PAGO read behind it.
  ROLLBACK note in the file header: `ALTER TABLE "PAGO" DROP CONSTRAINT IF EXISTS
  "PAGO_montoRecibido_cambio_check";` PLUS a follow-up migration or a `_prisma_migrations`
  registry fix, because the drift gate cannot see CHECKs and a bare DROP silently leaves the
  registry saying the guard exists (JD-A-003).
- **S4** Evidence before building (read-only production query, 2026-12-24): 226 PAGO rows,
  0 with `montoRecibido`, 0 violating, no CHECK on PAGO. Query used (re-runnable):
  `select count(*) total, count(*) filter (where "montoRecibido" is not null) con_monto,
  count(*) filter (where "montoRecibido" is not null and ("montoRecibido" <= 0 or
  "montoRecibido" < "monto" or "tipo" <> 'COBRO')) violan from "PAGO";`. Writer analysis by
  both judges: the only `pago.create` is `crearPagoEnTx` (callers `registrarCobro` and
  `registrarReembolso`, which never passes `montoRecibido`); no `pago.update`/raw SQL on PAGO;
  `monto` is immutable after insert, refund `monto` is stored positive, Decimal(12,2) both
  sides with Zod capping input at 2 decimals, so no rounding gap (JD-B-004, JD-A-004).
- **S5** Tests (integration, real DB, app role `systemfact_app`, ALWAYS inside
  `withTenantTransaction` because PAGO is under RLS):
  1. Each violating case runs in ITS OWN transaction (a 23514 aborts the tx; later statements
     would fail with 25P02 and mask the real cause): `monto 118.00 / montoRecibido 117.99`
     rejected; `montoRecibido = 0` rejected; negative rejected; a REEMBOLSO row carrying a
     non-null `montoRecibido >= monto` rejected (pins the `tipo` scope).
  2. The SQLSTATE is read explicitly (raw `$executeRaw` insert and the adapter error cause,
     asserting the code/constraint name `PAGO_montoRecibido_cambio_check`), never "any error
     thrown"; "writes nothing" is checked in a SEPARATE transaction afterwards.
  3. Accepted: `montoRecibido = monto`, `> monto`, NULL, and the scale-2 boundary
     `monto 0.01 / montoRecibido 0.01`; a REEMBOLSO with NULL.
  4. `pg_constraint` assertion: the constraint exists with `convalidated = true` and its
     definition mentions `tipo`.
  5. The existing suites that set `montoRecibido` (`consultar-factura-impresion`,
     `confirmar-venta`/`registrar-cobro` integration, the CAMBIO tests) are RE-RUN and stay
     green (JD-B-005f); `pnpm check:schema-drift` and `pnpm rls:verify` stay green.
  6. Error surfacing is an accepted outcome, tested once: if the constraint ever fires inside
     `confirmarVenta`, the whole sale rolls back, no NCF is consumed, and the client gets the
     generic failure, never the Postgres text (the database check is a second wall; the
     application validates first) (JD-B-006).
- **S6** Process (AGENTS.md): ONE PR with THREE commits: (1) the migration ALONE, (2) the
  integration test, (3) the version bump + CHANGELOG entry (path `app/prisma/**` requires a
  bump). Schema-carrying deploy WAITS for the owner's privileged launcher
  (`app/tools/scripts/supabase-prod-migrate.ps1`), then verify read-only
  (`pg_constraint`: present and `convalidated = true`), then deploy, smoke, and the demo lane
  only if the deploy touches sales/payments (it ships no runtime code). Rollback per S3.

## Tasks

- **T1** Judgment Day on this design — DONE (`JUDGMENT: APPROVED`, see Log).
- **T2** Migration commit + test commit + bump commit in one PR (worker, parent commits).
- **T3** Owner runs the launcher in production; agent verifies read-only; deploy + smoke.

## Log

- **L1** (owner, 2026-12-24): asked to focus on the optional items "to have a good process".
- **L2** (audit): the optional items were audited read-only; this is ITEM 2 (the DB CHECK).
- **L3** (owner): chose Judgment Day first (S1).
- **L4** (JD round 1): judge A JD-A-001..006 and judge B JD-B-001..007, all WARNING/SUGGESTION:
  NOT VALID/VALIDATE is cosmetic under one-transaction migrate deploy (dropped, `lock_timeout`
  added), SQL not idempotent vs precedent (DROP IF EXISTS added), predicate not scoped to
  COBRO (added), test pitfalls (own tx per violation, SQLSTATE read, convalidated, boundary),
  rollback/registry note, three-commit plan. No BLOCKER/CRITICAL: `JUDGMENT: APPROVED`.
- **L5** (2026-12-24, evidence — SHIPPED): PR #503 squash-merged as ca136c5 (v0.87.27), three commits (migration alone, tests, bump); CI gate green incl. the Integration lane that ran the migration on a real Postgres; independent `gentle-ai-verify` (Risk: item 1) no merge-blocking findings (re-derived the predicate against every PAGO writer: `crearPagoEnTx` <- `registrarCobro`/`registrarReembolso`; no update/upsert/raw insert). Tests: 13 new integration (RED 8 failed / 5 passed before applying; each violating case in its own tx; SQLSTATE 23514 and the constraint name read from the driver cause: raw insert surfaces as Prisma `P2010`, `pago.create` as `P2039`), full integration 851/851, `rls:verify` OK, `check:schema-drift` OK. Owner applied the migration with the privileged launcher ("Database schema is up to date"); verified read-only in production: migration finished, constraint `PAGO_montoRecibido_cambio_check` present with `convalidated = true` and the approved definition, 226 PAGO rows / 0 with `montoRecibido`. Deploy: first attempt failed with the known transient CLI error `Not authorized` (no deployment created; confirmed with `vercel ls --prod`), retry READY (systemfact-97rx6bg7a); prod smoke 14 passed / 0 skipped. First demo lane run FAILED on a precondition, not on the guard: 'No listed product has at least 2 units of stock in the demo branch' (Arroz at 1.000 after earlier lane runs); nothing consumed (NCF counters unchanged, the failed run created and cancelled one draft). Owner restocked through the app (AJUSTE +50, 1 -> 51, user DEMO-admin). Demo lane re-run 51489712047: 5 passed / 0 skipped; NCF counters B01 84->85, B02 191->192, B04 277->278 (exactly +1 each); COBRO/REEMBOLSO rows written under the guard. Note: the lane's payments carry no tendered amount (`montoRecibido` NULL), so the tendered-amount branch of the CHECK is covered by the integration tests only until the first real cash sale with change.
- **L6** (lessons): the demo lane needs >= 2 units of stock in the demo branch (each run debits 1-2 and the return restocks only 1); restock through an AJUSTE in the app, never SQL. Rollback of the CHECK = `DROP CONSTRAINT IF EXISTS` + a follow-up migration or `_prisma_migrations` registry fix (the drift gate cannot see CHECKs).
