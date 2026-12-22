# Judgment Day ledger — venta-cambio-monto-recibido (FROZEN, round 1)

- target: `odd/tasks/venta-cambio-monto-recibido.md` (immutable target at judgment time)
- round: 1
- judges: jd-judge-a (task mxxxltwh-d-hfsk), jd-judge-b (task mxxxltwm-e-34y6), launched blind and in parallel, identical scope
- skill resolution: paths-injected (AGENTS.md standards passed to both via the task)

## Confirmed severe (both judges) — owner authorized round-1 correction 2026-12-21

- **JD-A-001** [CRITICAL, fixed] **Wrong-sale attachment.** `dineroRecibido` is ONE screen-level state
  (`PosScreen.tsx:115`) but confirm runs from the DraftList on ANY saved draft
  (`PosScreen.tsx:323,548-556`); Guardar resets lines/descuento/cliente but NOT the amount
  (`PosScreen.tsx:199-202`). A stale or mis-scoped tendered amount would be persisted on a
  DIFFERENT sale's Pago and printed as a wrong CAMBIO on a fiscal document (or trip
  CAMBIO_INVALIDO and block a valid sale). The design defines no per-draft capture/reset
  rule and no test.
- **JD-A-002** [CRITICAL, fixed] **Guard placement after the NCF burn.** Step 10
  (`confirmar-venta.ts:377-398`) runs AFTER NCF consume + stock exit and THROWS on failure.
  CAMBIO_INVALIDO there = opaque internal error; a typed return after consume = a confirmed
  invoice with no COBRO (phantom PENDIENTE cash sale). The guard must run PRE-CONSUME against
  the server-recomputed `totales.total`, typed, so nothing fiscal is burned on rejection.

## Confirmed warnings (both judges) — parent-authorized corrections (owner decision 2026-12-21: fix all confirmed findings)

- **JD-A-003** [WARNING, fixed] Input guards incomplete: empty string (the input defaults to
  ''), zero, whitespace; UI must OMIT (never send ''/'0'); unclear outcome when montoRecibido
  arrives for a CREDITO sale (persisting it would print CAMBIO on a credit invoice).
- **JD-A-004** [WARNING, fixed] R-V22 reversal incomplete: the contract lives in
  `openspec/changes/f2-venta-pos/design.md` D3 (deliberately rejected a tender gate),
  `Totales.tsx` copy ("Solo referencia"/"No es un pago"), `credito.ts` doc, and the
  `validations.ts:131-138` "only the sale id travels" header (R-V15) — ALL must be updated
  deliberately; the FALTA-then-confirm UX becomes a hard failure under the current D2.
- **JD-A-005** [WARNING, fixed] No idempotency analysis: retry on an already-confirmed sale with
  a DIFFERENT amount must not mutate the persisted Pago (first value wins), and duplicate
  confirms must not fail CAMBIO_INVALIDO; add the retry case to the R-V15 tests.
- **JD-A-006** [WARNING, fixed] Read side under-specified: which Pago supplies the value (the
  CONTADO COBRO row; fail-closed when several non-null); subtraction base (Pago.monto vs
  e.total — they can diverge after partial void/credit note); decimal.js (not Prisma.Decimal)
  in the domain; negative CAMBIO on inconsistent data → print nothing rather than a wrong
  figure; the layout's Cambio row inputs named exactly.
- **JD-A-007** [SUGGESTION, A only] No plausibility bound: the money regex accepts up to
  999,999,999.99 — a typo (10,000,000 on a 100.00 sale) persists a permanently wrong CAMBIO
  (retry refused, VENTA_INMUTABLE). Consider a relative cap or confirm prompt.
- **JD-A-008** [SUGGESTION, B only] Migration safeguards: optional DB CHECK (montoRecibido >=
  monto), RLS/grant inheritance note, check Pago select/serialization paths (cobros views,
  607 export) for the new column.
- **JD-A-009** [SUGGESTION, B only] Fiscal note: CAMBIO is informational (outside totals/ITBIS
  breakdown); old invoices (NULL) reprint byte-identically (needs a regression test);
  CANCELADA/ANULADA invoices with a NULL amount print no CAMBIO; both renderers (HTML + ESC/POS)
  named for the row.

## Suspect (one judge only — recorded, not actionable without corroboration)

- **S1** (judge-a, CRITICAL) `venta-ui.spec.tsx:585-593` pins the GUARDAR (draft-save,
  `crearVentaAction`) payload, not the confirm payload — D5's rewrite plan targets the wrong
  test; the tendered amount must ride the CONFIRM call, so the UI must capture it in the
  confirm path, and the draft-save payload must stay clean.

## Status

- Round-1 correction authorized by owner 2026-12-21. JD-A-001..JD-A-006 fixed in `odd/tasks/venta-cambio-monto-recibido.md` (docs-only; see its Log L2) by jd-fix-agent (task mxxxwbl3-f-ekju). JD-A-007..JD-A-009 and S1 unchanged (out of scope, recorded). S1 fact addressed by the confirm-payload pin (D5/R5).
- Scoped re-judgment round 1: jd-judge-a (mxxxz2wz-g-jgzp) and jd-judge-b (mxxxz2x4-h-2r82) — ALL `verified`, no regressions: {"resolutions":[{"id":"JD-A-001","outcome":"verified"},{"id":"JD-A-002","outcome":"verified"}]}. Judge-b confirmed the required ordering is implementable against the current code (state check :260 → totals recompute :285 → NCF consume :320).

JUDGMENT: APPROVED ✅ (round 1, no severe rows survive, both judges corroborate)

Next: implementation T1→T4 per the approved design (owner ordered the recommendation flow with checks before code; the JD gate is satisfied).
- Receipt journey E2E shipped independently: PR #452 merged (test-only; CI 9/9).
