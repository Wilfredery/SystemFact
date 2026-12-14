# Weekend session — optional work list (handoff from 2026-12-13)

Prepared for a NEW session (owner: "weekend-claude profile") to work the optional
items left after v0.71.2 shipped. The credit-gate fix itself is DONE and live in
production — do NOT reopen it. Read this file, the linked spec files, and the
Engram topic `odd/credit-gate-company-wide/tasks` (obs 1531) before starting.

## State of the world when this list was written

- `master` = `264a048` (v0.71.2, PR #366 squash-merged), production deployed and
  verified: prod-smoke 12/0/0, prod-demo 5/0/0, NCF counters B01 60 / B02 166 /
  B04 253 (40/34/47 left, valid to 2027-12-31). Nothing pending deploy.
- All suites green: 880 unit, integration (RLS), E2E, lint 0 errors, typecheck
  clean, prod audit clean.

## Decision points the owner deferred TO THIS SESSION (ask first, before any work)

- **D1 — T5 approach:** row lock on CLIENTE (`SELECT ... FOR UPDATE` inside the
  confirm tx) vs verified conditional UPDATE vs propose-with-JD. The owner said
  "this question do it for the new profile session": re-ask the owner, then run
  the chosen route.
- **D2 — untracked folders** `fixingIssues/` and `.playwright-mcp/` at the repo
  root: the owner said "ask this question too when I have the new profile
  model". If the owner picks cleanup: LIST the contents first, delete only
  obvious disposable artifacts, report anything kept.

## Work items (priority order)

- **W1 | T5 — credit-limit concurrency race (money, high-risk)** | Spec:
  `odd/tasks/credit-gate-company-wide.md` T5 + Log L3. Two concurrent
  `confirmarVenta` transactions for the same client in different branches both
  read the pre-commit company-wide balance (non-locking ReadCommitted) and can
  jointly exceed the limit. Pre-existing hole (also in-branch today); the v0.71.2
  fix made cross-branch the norm, which is why it surfaces now. Route: owner
  decision D1 → design in this file or a new `odd/tasks/credit-limit-concurrency.md`
  → **Judgment Day on the design BEFORE code** (money item, standing order) →
  RED test first (concurrency: park a tx on a lock, use the
  `esperarUnEsperando` pattern from `app/src/integration/confirmar-venta.integration.test.ts`
  v2r-10 protocol) → implement → independent verify → own PR (one at a time) →
  CI → merge → deploy approval → smoke → demo lane (sales path).
  Reference points: `AGENTS.md` "critical contention resolved INSIDE the
  transaction with row locks"; `bloquearSecuenciaActivaEnTx`
  (`ncf/infrastructure/ncf-repository.ts`) is the existing FOR UPDATE precedent;
  the gate call site is `credit-port.ts` (widen already there, sequential).
- **W2 | Perf — push `clienteId` into the gate SQL** | The gate reads the whole
  empresa aggregate then filters in JS (`credit-port.ts`). Options: filter
  inside the canonical fragment WITHOUT changing its shape for other consumers
  (add an OPTIONAL predicate), or a gate-local wrapped query. Constraint: do not
  change the ADR-017 formula or the R-C9 fragment semantics; measure before and
  after (EXPLAIN on realistic data). Own PR; low risk if the fragment is
  untouched — decide size honestly.
- **W3 | Docs — UX-arc task-file evidence** | `odd/tasks/ux-buttons-clientes-
  reportes.md` only records through T4; the evidence for PRs 2–5 (#362–#365)
  lives in Engram + PR bodies. Docs-only commit(s), no version bump (exempt),
  no deploy needed. Source: Engram obs 1528 + the PR bodies.
- **W4 | Housekeeping — D2** | After the owner answers D2: inspect
  `fixingIssues/` and `.playwright-mcp/`, report, clean or leave. Nothing
  tracked touches them today.

## Hard rules for the session (unchanged, from AGENTS.md)

- One PR per work unit, strictly in sequence; PR only after the previous is
  merged and green. Judgment Day on high-risk designs BEFORE code. Version bump
  in every PR that changes `app/src/**`. Migrations in their own commit. Never
  commit unless asked (work-unit commits on a feature branch for large ODD work
  are the exception). Push/PR/merge are part of the standing workflow, but
  production deploy and the merge-vs-manual choice stay owner decisions.
- Money logic → independent verify after code. Before any deploy-approval
  request: `cd app && pnpm check:legal-entity` (must be green; cedula/RNC is
  optional and only checked when set).
- After a production deploy touching sales/payments/returns/login: run the demo
  lane ONCE yourself (`gh workflow run prod-demo.yml --ref master -f confirm=WRITE-DEMO-DATA`),
  read real log counts and the NCF counters (Supabase MCP `execute_sql`,
  project `tcyxwkcrmontkrtbyxfm`, empresa 5 — needs `project_id`).
- Reminders standing (no action due yet): password-rotation offer from
  2027-05-07; demo NCF renewal from 2027-12-01 (extend `rangoFin` earlier if a
  type passes 90% — B02 is the tightest at 34 runs left).

## Log

- L1 (verbatim, owner 2026-12-13): "Ok, prepare a list to do cause we're going to
  do a new session using a weekend-claude profile to work with the optional work
  that u suggest me."
- L2: owner deferred D1 and D2 to this session ("This question do it for the new
  profile session" / "Ask this question too when I have the new profile model to
  continue working in the new session").
- L3 (2026-12-13, weekend session): W1 DONE (PR #367, v0.71.3, deployed; smoke 12/0/0, demo 5/0/0, counters B01 61 / B02 167 / B04 254). W3 DONE (PR #368, docs-only). W4 DONE (deleted `.playwright-mcp/` and the root screenshots of `fixingIssues/`; kept `audit/` and `resolution/`). Tags v0.65.0-v0.71.3 pushed.
- L4: W2 DROPPED on purpose. Production holds 128 FACTURA / 156 PAGO / 54 NOTA_CREDITO / 0 NOTA_DEBITO rows, so the gate's full-empresa read costs nothing measurable. A client filter on the outer FACTURA alone would not prune the PAGO/NC/ND sub-aggregates (they group by facturaId), so a real gain needs rewriting the pinned R-C9 money fragment shared by the CxC board, aging, print and the gate: high risk for no gain. Reopen when an empresa passes about 20k invoices; measure with EXPLAIN first.
