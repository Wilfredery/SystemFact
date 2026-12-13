# Credit-limit concurrency (T5) — row lock on CLIENTE

Fix for the pre-existing race recorded in `odd/tasks/credit-gate-company-wide.md`
T5 (JD-A-001 = JD-B-002): two concurrent `confirmarVenta` transactions for the
same client in different branches both read the pre-commit company-wide balance
(non-locking ReadCommitted) and can jointly exceed the empresa credit limit.
Owner decision D1 (2026-12-13, this session): **row lock on CLIENTE**.

## Specs

- S1 (verbatim, owner D1 answer via structured question): "Row lock on CLIENTE —
  SELECT ... FOR UPDATE on the CLIENTE row inside the confirm transaction.
  Matches the AGENTS.md precedent (bloquearSecuenciaActivaEnTx). Serialized
  confirms per client."
- S2 (from AGENTS.md, binding): "Critical contention (NCF sequence, stock on
  confirm, balance on parallel payments) resolved INSIDE the transaction with
  row locks or verified `UPDATE ... WHERE`."
- S3 (from `odd/tasks/weekend-optional-work.md` W1, verbatim route): "Route:
  owner decision D1 → design in this file or a new
  `odd/tasks/credit-limit-concurrency.md` → **Judgment Day on the design BEFORE
  code** (money item, standing order) → RED test first (concurrency: park a tx
  on a lock, use the `esperarUnEsperando` pattern from
  `app/src/integration/confirmar-venta.integration.test.ts` v2r-10 protocol) →
  implement → independent verify → own PR (one at a time) → CI → merge → deploy
  approval → smoke → demo lane (sales path)."
- S4: A credit sale to client X must never be confirmed if the client's
  company-wide outstanding balance PLUS the new sale total exceeds the client's
  `limiteCredito`, even when two confirms race. Observable end state after two
  concurrent confirms that individually fit but jointly exceed: exactly one
  invoice VIGENTE, the other rejected with the credit rejection code, final
  derived balance ≤ limite.
- S5: CONTADO (Consumidor Final / non-credit) sales take NO new lock: their
  receivable is closed by a full-total COBRO in the same transaction, so they do
  not increase the derived balance and cannot race the gate.
- S6: The ADR-017 formula, the R-C9 canonical fragment semantics, and every
  other consumer of `consultarSaldoCxcEnTx` are untouched. No schema/migration
  change. The fix lives in the cobros credit port only.

## Design

### Current flow (gate call site)

`confirmarVenta` (app/src/modules/venta/application/confirmar-venta.ts) runs the
gate inside its own tenant transaction, after the hard stock preview and BEFORE
the NCF lock/consume: `evaluarCreditoCliente` (app/src/modules/cobros/application/
credit-port.ts) → `leerPerfilCreditoEnTx` (empresa-pinned CLIENTE read) → if
`esVentaCredito`, `conSucursalAmpliadaEnTx` (branch GUC cleared) →
`consultarSaldoCxcEnTx` (canonical derived aggregate, R-C9) → filter to client in
JS → `evaluarReglaCredito`. The balance read is a plain ReadCommitted SELECT: it
takes no lock, so a concurrent confirm's invoice is invisible until commit.

### Fix: serialize per client with a row lock

Inside `evaluarCreditoCliente`, on the CRÉDITO path only, before the balance
read:

```sql
SELECT "id", "limiteCredito", "creditoHabilitado", "plazoCreditoDias"
  FROM "CLIENTE" WHERE "id" = $clienteId AND "empresaId" = $empresaId
FOR NO KEY UPDATE
```

JD round 1 amendments (JD-A-001/004/005, JD-B-002/003): (a) mode is `FOR NO KEY
UPDATE`, not `FOR UPDATE`: it still self-conflicts (confirms of the same client
serialize) but does NOT conflict with the `FOR KEY SHARE` that FACTURA / VENTA /
NOTA_CREDITO / NOTA_DEBITO inserts take through their FKs. That removes the
confirm-vs-devolucion deadlock cycle (confirm holds CLIENTE, wants EMPRESA/NCF;
devolucion holds EMPRESA/INVENTARIO, inserts NOTA_CREDITO -> KEY SHARE on CLIENTE).
(b) The table is `"CLIENTE"` (@@map), as in `bloquearClienteParaAnonimizarEnTx`
(cliente-repository.ts:486, the closest precedent). (c) The profile columns come
back FROM the locked select, so the gate evaluates the committed limit/flag after
the lock grant. (d) The statement must return exactly one row; zero rows throws.
(e) The early pre-lock profile read stays only to choose CONTADO vs CREDITO; the
post-lock profile is what `evaluarReglaCredito` receives.

implemented as `tx.$queryRaw` in a small named function
(`bloquearClienteParaCreditoEnTx`) in `saldo-cxc.repository.ts`, mirroring
`bloquearSecuenciaActivaEnTx` (ncf/infrastructure/ncf-repository.ts): explicit
`empresaId` predicate as defense-in-depth alongside CLIENTE RLS (empresa-only),
single-row result (id is the PK; a missing row would already have thrown via the
profile check). Prisma raw parameterization (no string interpolation).

Ordering inside the gate: profile read (decides CONTADO vs CRÉDITO) → CRÉDITO:
lock → widen + canonical balance read → `evaluarReglaCredito`. The lock is taken
OUTSIDE the widen (CLIENTE RLS is empresa-only; the branch GUC is irrelevant to
this statement).

Why this is correct under ReadCommitted: the second racing transaction's
`FOR UPDATE` blocks until the first commits or rolls back; the lock grant is the
serialization point, and the balance read is a NEW statement executed after the
grant, so it sees every invoice/COBRO committed before the grant. The gate then
evaluates against post-commit state and rejects the over-limit sale. The first
transaction is unaffected.

### Chosen-rejection rationale (vs verified conditional UPDATE)

There is no stored balance column to condition on: balance is DERIVED from the
canonical aggregate (ADR-017). A conditional UPDATE on Cliente would need a
synthetic serialization predicate over derived data; `FOR UPDATE` gives the same
serialization point with the canonical read after it, which is the pattern
AGENTS.md names first and the codebase already uses for NCF sequences.

### Known boundaries (accepted, not widened here)

- (Superseded by JD round 1) the profile is re-read from the locked row, so a
  committed admin limit change is honored; an admin UPDATE of CLIENTE takes a
  conflicting row lock, so it serializes against the confirm.
- Only confirm-vs-confirm is serialized. Debit notes / REEMBOLSO writes that RAISE
  the balance take no client lock; S4's invariant is scoped to confirms.
- Double-click on the same venta: the second request passes the BORRADOR check
  before the lock and, once granted, would read a balance that already holds its
  own invoice and report a credit rejection. Mitigation (T3): after the lock
  grant, the confirm re-checks the venta is still BORRADOR and returns the
  existing already-confirmed/CONCURRENCIA result.
- Lock hold time = the rest of the confirm tx (same profile as the existing NCF
  row lock; no `lock_timeout` added, consistent with that precedent).
- Deadlock: a confirm holds one CLIENTE lock (NO KEY UPDATE) then EMPRESA/NCF/
  stock; devolucion never takes more than KEY SHARE on CLIENTE, so no cycle.

### RED test (write first, must fail on master)

In `app/src/integration/confirmar-venta.integration.test.ts`, new case using the
existing parked-transaction protocol (`esperarUnEsperando`, v2r-10):

(Rewritten after JD-A-002 / JD-B-001: the harness's only park point is an
external session holding the NCF_SECUENCIA row lock, AFTER the gate and shared by
both confirms; the earlier steps would hang under the fix.)

1. Seed: client X (CRÉDITO, limite L), branches A1 and A2 of the same empresa
   (same NCF type, so both contend on one NCF_SECUENCIA row); L sized so ONE new
   sale fits but TWO jointly exceed.
2. An external session takes `FOR UPDATE` on that NCF_SECUENCIA row (v2r-10
   blocker). Start confirm #1 (A1) and #2 (A2) WITHOUT awaiting.
3. Wait until at least 2 sessions are blocked on a lock (generalized
   `esperarUnEsperando`, count 2). On master both already passed the gate on the
   pre-commit balance (deterministic RED). Under the fix #1 is parked on NCF
   holding the CLIENTE lock and #2 is parked on CLIENTE before its balance read.
4. Release the blocker; await both outcomes.
5. Assert S4: exactly one VIGENTE invoice for client X; the other result carries
   the credit rejection code; final derived company-wide balance <= L.

A separate GREEN-only test asserts via pg_locks that #2 waits on the CLIENTE row
lock, so a pass cannot be mere NCF serialization.

On master → RED (two VIGENTE invoices, balance > L). With the fix → GREEN.

### Tests kept/added beyond the RED

- Double-click case: two concurrent confirms of the SAME venta near the limit:
  the loser reports the already-confirmed result, never the credit rejection.
- One test pinning that CONTADO confirms do not take the client lock (S5):
  observe via the barrier protocol that a contado confirm completes while the
  client row is parked-locked by an external session.
- Existing confirmar-venta unit tests mock the port and stay valid; the gate's
  own unit tests (credit-port.test.ts) gain a no-DB assertion that the lock
  statement is issued before the widen read (order pin via the recording tx).

## Tasks

- T1 | S3,S4 | design + JD | THIS FILE: design doc → Judgment Day dual review
  BEFORE code (money item, standing order) → owner verdict.
- T2 | S4,S3 | code | RED concurrency test (v2r-10 parked-tx protocol) failing
  on master, committed first.
- T3 | S1,S2,S6 | code | Implement `bloquearClienteParaCreditoEnTx` +
  wire into `evaluarCreditoCliente` crédito path; contado path untouched; unit
  order-pin + contado-no-lock test; version bump (changes app/src/**).
- T4 | all | verify | Independent verification (money item, verification rule):
  verifier reads this file + the diff, runs the integration suite, returns a
  verdict per S#.
- T5 | — | ship | One PR (tests+code+docs+bump, no migration commit needed) →
  CI green → owner merge → deploy approval request (with
  `pnpm check:legal-entity` result) → prod-smoke → demo lane (sales path, once).

## Log

- L1 (verbatim, handoff `odd/tasks/weekend-optional-work.md` W1): "Two
  concurrent `confirmarVenta` transactions for the same client in different
  branches both read the pre-commit company-wide balance (non-locking
  ReadCommitted) and can jointly exceed the limit."
- L3 (2026-12-13): Judgment Day round 1 on the design (jd-judge-a, jd-judge-b).
  Applied above: FOR NO KEY UPDATE (FK KEY SHARE deadlock with devolucion),
  profile re-read from the locked row, "CLIENTE" table name, one-row assertion,
  RED test rewritten (two-waiter protocol), double-click BORRADOR recheck, S4
  scoped to confirm-vs-confirm. D2 executed: deleted `.playwright-mcp/` and the
  root-level screenshots of `fixingIssues/`; kept `fixingIssues/audit/` and
  `fixingIssues/resolution/` (owner-supplied references).
- L2 (2026-12-13, this session): owner answered D1 = "Row lock on CLIENTE"
  (verbatim in S1) and D2 = "Inspect and clean" for the untracked folders
  (tracked separately in weekend-optional-work.md W4).
