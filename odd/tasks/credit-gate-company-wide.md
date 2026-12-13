# Credit gate: company-wide CxC balance read (fix)

Fix the sale-side credit gate so it evaluates the client's debt across ALL
branches of the empresa, not only the acting branch. Docs/design deliverable
first; code comes in its own PR after Judgment Day.

## Specs

- S1: "The credit-gate bug is confirmed." — CONFIRMED 2026-12-12 by a throwaway
  integration test on the local stack (real DB, RLS on, acting A1, limit 1000,
  invoice 900 in A2, sale 500): debt in A1 => `LIMITE_CREDITO_EXCEDIDO`; debt in
  A2 => `permitido:true`. A client can get credit in A1 while owing in A2.
- S2: "Draft the design and task file for the fix" — this document is the
  deliverable of the current request; the code fix is the next work unit.
- S3 (constraint, from the prior session's recorded next steps): fix the gate by
  running its balance read inside `conSucursalAmpliadaEnTx`
  (`tenant/infrastructure/widen-sucursal-guc.ts`), company-wide. DO NOT change
  the balance formula or the pinned R-C9 coupling fragment in
  `saldo-cxc.repository.ts`.
- S4 (constraint, AGENTS.md): money bug => Judgment Day (jd-judge-a +
  jd-judge-b, max 2 fix rounds) on THIS design BEFORE the first code PR; own PR
  in sequence; independent verify (`gentle-ai-verify`) after the code.
- S5 (constraint): every balance/limit/mora rule stays in cobros; `venta` keeps
  consuming only the narrow `EvaluarCreditoPort` (R-K1). Money crosses the
  boundary as `Decimal(12,2)` strings, never floats.
- S6 (coverage): the fix ships with an integration test asserting the A2-debt /
  acting-A1 case is now rejected (`LIMITE_CREDITO_EXCEDIDO`), plus a control
  case (no A2 debt => permitido), against the real local stack with RLS on.

## Design

### Problem

`evaluarCreditoCliente` (`cobros/application/credit-port.ts`) computes
`pendienteTotal` from `consultarSaldoCxcEnTx` (`cobros/infrastructure/
saldo-cxc.repository.ts`). That aggregate's SQL filters only `f."empresaId"`,
but it runs under the caller's RLS GUCs: `FACTURA` row-level security
(migration `20260902120000_enable_rls`, `factura_isolation`) bounds visible rows
to the ACTING branch GUC. Result: the gate sees only the acting branch's
invoices, so a client's company-wide debt is understated and credit is granted
that should be refused (S1).

The file's header comment claims "CxC is intentionally COMPANY-wide, not
per-branch" — that contradicts the real, RLS-bounded behavior. The comment is
wrong; the SQL is not.

### Decision: widen at the gate, not the repository

- **Chosen (A):** in `evaluarCreditoCliente`, wrap the balance read in the
  ratified widen primitive:
  `const filas = (await conSucursalAmpliadaEnTx(tx, ctx, (tx2) =>
  consultarSaldoCxcEnTx(tx2, ctx))).filter(...)`. Credit is an empresa-level
  rule ("a customer owes the empresa, not a branch" — the repository header
  already states the intent); the gate is the consumer that needs it
  company-wide, and `conSucursalAmpliadaEnTx` is the single proven widen seam
  (auditoria/inventario/reportes precedent, DB-4).
- **Rejected (B):** make `consultarSaldoCxcEnTx` itself widen. It would silently
  change what branch users see on the CxC board, aging and mora views — a
  visibility change no one requested. Those views keep today's branch-bounded
  behavior until the owner decides otherwise.
- **Rejected (C):** touch the `FACTURA` RLS policies. Security-policy surgery
  for one consumer; forbidden blast radius for this PR.

### Widen-helper rules honored (from widen-sucursal-guc.ts)

- The gate runs inside `confirmarVenta`'s tenant tx, sequential awaits only:
  nothing else uses the same `tx` while the branch GUC is cleared.
- No nesting: `confirmarVenta` must not already be inside a widen when it calls
  the port (implementation-time check T3; add a comment at the call site).
- The helper restores `app.current_sucursal_id` in `finally`; write + audit
  inserts happen after the gate returns, under the acting branch again.
- `app.current_empresa_id` is never touched.

### Scope guards

- The aggregate SQL, the ADR-017 balance formula and the R-C9 coupling fragment
  are NOT edited (S3). Only the header comments of `saldo-cxc.repository.ts` are
  corrected (docs-only, both the file header AND the `consultarDetalleCxcEnTx`
  header at line ~870, JD-A-003) to document the TRUE consumer map (JD-B-001,
  the draft comment text was wrong): SQL scopes by `empresaId`; RLS bounds rows
  to the acting branch unless the caller widens. Consumers that ALREADY widen
  company-wide: reportes cxc-aging + dashboard (role-pinned), cliente
  desactivar/anonimizar probes (around the same balance aggregate), and — after
  this PR — the credit gate. Consumers that stay branch-bounded today: the
  cobros CxC board (`consultar-saldo-cxc.ts`, no widen) and venta's
  invoice-print saldo (`consultar-factura-impresion.ts`). No consumer changes
  visibility in this PR; the owner may revisit separately.
- Concurrency (JD-A-001 = JD-B-002, WARNING): the widened gate is still a
  non-locking ReadCommitted read, so two concurrent `confirmarVenta`
  transactions for the same client in different branches can both see the
  pre-commit balance and jointly exceed the empresa limit. This race is
  PRE-EXISTING (today's branch-bounded gate has the same hole inside one
  branch); this fix does not widen it — the fix makes cross-branch the norm, so
  it is recorded here as an explicit owner-decision follow-up (T5): a row lock
  on CLIENTE or a verified conditional UPDATE inside the confirm transaction.
  NOT silently absorbed, NOT silently dropped.
- `leerPerfilCreditoEnTx` (client profile read) is not assumed cross-branch-safe:
  the integration test doubles as the check that the profile read succeeds for a
  client whose home branch differs from the acting branch. If it fails, that is
  a separate finding reported to the owner, not silently widened here.
- Perf follow-up OUT of this PR (recorded for later): the gate filters the whole
  aggregate in JS; passing `clienteId` into the SQL is a separate, measured
  change. Perf note from the prior session stands.

### Tests (S6)

Driving layer (JD-A-004 = JD-B-003): cases that assert effects of
`confirmarVenta` (rejection code surfaced to the flow, NCF burn, branch of the
resulting writes) drive the FULL `confirmarVenta` flow end-to-end — the harness
exists at `app/src/integration/confirmar-venta.integration.test.ts` — never the
port directly, or the NCF assertion is vacuously green (coverage asserts
content, 2026-12-11 lesson).

1. RED first: integration test `credito-company-wide.integration.test.ts` —
   acting A1, `creditoHabilitado` client, limit 1000, one VIGENTE invoice for
   900 in branch A2, new sale 500 => expect `LIMITE_CREDITO_EXCEDIDO`.
   Against the CURRENT code this passes only after the fix (RED on the bug).
2. Control: same setup, invoice for 900 in A1 (acting branch) => rejected;
   identical setup with NO A2 debt => `permitido:true`.
3. Rejection burns no NCF (gate runs before the sequence consume) — assert the
   NCF counter is unchanged on the rejected case (only meaningful through the
   full flow, see driving layer).
4. Overstatement→unblock direction (JD-B-004): A1 invoice 900 with payments
   recorded at A2 totalling 900 => `permitido:true` after the fix (today the
   branch-bounded PAGO RLS hides those payments and wrongly refuses).
5. Mora also becomes company-wide (JD-A-002 = JD-B-005): an overdue (>plazo)
   A2 invoice blocks an A1 sale with the mora rejection code — pin the code.
6. Union semantics (JD-B-006): debt 400 in A1 + 700 in A2, limit 1000, sale 500
   => reject (900+500>1000) — proves widened rows are UNIONED with acting-branch
   rows, not replacing them.
7. Allowed path branch pin: on the permitted sale, the resulting FACTURA and
   inventory movement land on the ACTING branch A1 (widen→restore did not leak
   branch GUC into the writes).
8. Existing gate unit tests stay green; one existing-behavior differential: the
   A1-debt rejection case above pins behavior the request did not change.

Risk: item 1 (money logic — a wrong widen or wrong rejection could block or
allow real credit), so S4's JD + independent verify apply.

## Tasks

- T1 | S1,S2 | docs | Draft design + task file (this doc). — this deliverable.
- T2 | S4 | design/JD | Judgment Day on this design (jd-judge-a + jd-judge-b,
  max 2 fix rounds) BEFORE any code. Blocker for T3.
- T3 | S3,S5 | code+test | RED integration test (S6 cases 1–7) against current
  code; verify `confirmarVenta` call site has no widen nesting; implement the
  widen in `credit-port.ts` + fix BOTH `saldo-cxc.repository.ts` header
  comments per the true consumer map; GREEN. Own PR, single commit unit (code +
  tests + doc line), version bump. DONE (v0.71.2, commit pending PR): RED
  4-fail/2-pass baseline (cases 1,4,5,6 RED for the right reasons; 2 and 2b
  green pre-fix), GREEN 6/6 after the widen; regression net 35 integration
  (credito + confirmar-venta + cliente-cross-branch + cliente-anonimizar-saldo)
  + 880 unit green; lint 0 errors, typecheck clean. NOTES: the flow's invoice
  tipo for fiscal-id-less credit clients is B02 (fail-closed D2a) — the
  harness seeds B02, not B01; the gate's mora clock is `new Date()` (wall
  clock), not the draft fecha.
- T4 | S4 | verify | Independent `gentle-ai-verify` on the diff; full local
  suites (lint, typecheck, unit, integration); PR → CI green → merge. VERIFY
  DONE: all S# covered, 12/12 integration green, independent RED probe
  reproduced (4 fail / 2 pass with right reasons on master code); findings were
  2 advisories, both closed in the amended commit: (a) durable widen/restore
  mechanism probe `credit-port.test.ts` (clear → read → restore-to-caller
  sequence + failure-path restore, no-DB), (b) case 7's inventory-movement
  branch pin via `MovimientoInventario → Inventario.sucursalId` (the movement
  has no direct sucursalId), (c) unused imports removed. gga pre-commit review:
  PASSED.
- T5 | — | follow-up (owner decision, separate work) | Credit-limit concurrency
  (JD-A-001 = JD-B-002): concurrent confirms for the same client across
  branches can jointly exceed the limit under ReadCommitted with no lock.
  Pre-existing race, not introduced by this fix. Needs an owner decision: row
  lock on CLIENTE inside the confirm tx, or a verified conditional UPDATE. Own
  design + JD if taken.

## Log

- L1 (verbatim request): "Continue SystemFact: read the latest session summary in
  Engram (project systemfact) and Engram odd/ux-buttons-clientes-reportes/outcome.
  The credit-gate bug is confirmed. Draft the design and task file for the fix"
- L2 (evidence, Engram 1528 + session summary 2026-12-12): bug CONFIRMED by
  throwaway integration test (deleted after the run, nothing committed): cause
  is `saldo-cxc.repository.ts:57` `consultarSaldoCxcEnTx` filtering only
  `empresaId` while `factura_isolation` RLS bounds to the acting branch; the
  gate does not use `conSucursalAmpliadaEnTx`. Owner continued with the fix
  request (L1) — that is the owner decision to fix; JD-before-code (S4) still
  gates the code PR.
- L5 (2026-12-13, T4 verify + advisories): verifier verdicts per S# all
  covered; RED independently reproduced; advisory findings closed (see T4).
  Commit amended pre-push to carry the unit probe + movement pin. PR next; CI
  green and owner merge remain the gate.
- L4 (2026-12-13, T3 executed): branch `feature/fix-credit-gate-empresa-wide`
  from master (7bf97f6). One commit: widen in credit-port.ts + both header
  comments + integration test (cases 1–7) + version bump v0.71.2. Evidence in
  T3.
- L3 (2026-12-13, Judgment Day on this design, owner: "Go"): jd-judge-a +
  jd-judge-b, blind, one sweep each. 0 BLOCKER / 0 CRITICAL — JUDGMENT:
  APPROVED, zero fix rounds used. Informational rows (2 WARNING + 8
  SUGGESTION) folded into this doc as ordinary authoring: real widen-consumer
  map (B-001), line-870 comment too (A-003), concurrency race → T5 (A-001 =
  B-002), tests drive full `confirmarVenta` (A-004 = B-003), new cases 4–7
  (B-004, A-002 = B-005, B-006, A-004).
