# Venta cambio — persist montoRecibido, print CAMBIO on the receipt

> **Status:** design revised after Judgment Day round 1 (ledger JD-A-001..JD-A-006
> fixed, docs-only). Re-judgment NOT launched. NO CODE until JD APPROVED + owner
> green light. Money + schema work → owner standing order (2026-12-10): dual
> blind review BEFORE the first code PR.

## Specs

- **S1** (owner, 2026-12-21, verbatim): "Process with the recommendation
  order, but pls always check after that, recheck, audit and evaluate before
  to implements." — recommendation #2 was: "the CAMBIO/tendered-amount
  decision… a small schema migration (`Pago.montoRecibido`), the CAMBIO line
  on the receipt, and a POS input."
  - S1 fact (suspect, judge-a): the pinned test `venta-ui.spec.tsx:585-593`
    asserts the **draft-save (GUARDAR)** payload, not the confirm payload. The
    correct target is the **CONFIRM** payload: the tendered amount rides
    `confirmarVentaAction`, never `crearVentaAction` / `actualizarVentaAction`.
    Addressed by D5 and R5 below. S1 itself is not edited (record only).
- **S2** (feature contract): the POS captures how much cash the customer
  tendered at confirm; the sale persists it; the 80mm receipt prints the CAMBIO
  line (derived, never materialized); invoices without tendered data print
  exactly as today.

## Verified facts (explorer mxxxit2o-c-chq8)

- The POS **already has** the "Monto recibido" input and a VUELTO/FALTA
  panel: `Totales.tsx:103-122`, composer state `PosScreen.tsx:115`, math
  `credito.ts:100-111` (`calcularVuelto`, Decimal). Today they are DISPLAY-ONLY
  by contract R-V22 (`Totales.tsx:132` "La venta registra el total completo").
  The confirm payload does not carry the amount today. **This feature
  deliberately reverses R-V22** (see the reversal list).
- Composer state is ONE screen-level value, but confirm runs from the
  DraftList on ANY saved draft (`PosScreen.tsx:323,548-556`). Guardar resets
  lines / descuento / cliente but NOT the amount (`PosScreen.tsx:199-202`).
  This is why the capture cannot stay in composer state (D5).
- Confirm flow: `PosScreen.tsx:323` → `confirmarVentaAction({ id })` →
  `http/actions.escritura.ts:106` → `zConfirmarVentaInput` is `{ id }` only
  (`http/validations.ts:135-138`) → `application/confirmar-venta.ts`
  (registrarCobro call, formerly "step 10", `:377-398`, `monto: totales.total`)
  → `cobros/application/registrar-cobro.ts:175` → `crearPagoEnTx`
  (`cobros/infrastructure/pago-repository.ts:42`).
- Today the NCF consume and stock exit happen BEFORE the registrarCobro step,
  and a failure there THROWS. A guard placed at that step would burn fiscal
  state on rejection (JD-A-002). The guard therefore moves PRE-CONSUME (D2).
- `Pago` (`schema.prisma:620-655`): `monto Decimal(12,2)`; relation via
  `Pago.facturaId`; no tendered-amount field. Decimal(12,2) precedents:
  `Pago.monto`, `Venta.total`, `NotaCredito.monto`.
- Credit collections (`registrar-cobro.ts:139`) and reembolsos
  (`registrar-reembolso.ts:263`) create Pagos too. Cambio applies ONLY to
  CONTADO cash; those stay NULL.
- Receipt: `Recibo80Entrada` (`domain/recibo80.ts:26`) has no cambio. The
  omission lives in `factura-print-80mm.md:128` (JD-A-003 data decisions).
  CAMBIO row goes after the metodoPago row (`recibo80.ts:212-214`). DTO:
  `FacturaParaImpresionVista:77`; additive precedent = U2's `metodoPago`
  (`:126-127`).
- Migration precedent: `20261118120000_pago_referencia/migration.sql` (one
  nullable column, `-- REVERSA:` line, no index).
- Tests that pin current behavior and will CHANGE: `venta-ui.spec.tsx:585-593`
  (draft-save payload assertion; kept, plus the new confirm test),
  `confirmar-venta.test.ts:256`, integration
  `confirmar-venta.integration.test.ts:380,518`, receipt `recibo80.test.ts`.

## Design decisions

### D1 — Schema
`Pago.montoRecibido Decimal(12,2)?` nullable, after `referencia`. Migration in
its OWN commit (nullable → no backfill, no index). Old invoices keep NULL
forever. Schema-drift gate must stay green. No DB CHECK in this migration
(JD-A-008 is a recorded suggestion, not in this revision).

### D2 — Persist path and PRE-CONSUME guard (JD-A-002)
- `zConfirmarVentaInput` gains optional `montoRecibido` string, using the
  same money bounds and regex as `zDescuentoValor` (`validations.ts:50-51`).
- Order inside `confirmarVenta` (design requirement):
  1. Load the venta. If it is not BORRADOR (already CONFIRMADA) → return
     `VENTA_INMUTABLE` now. Nothing below runs (see D6).
  2. Recompute `totales` on the server. `totales.total` is authoritative.
  3. **CAMBIO guard, typed, before any fiscal effect:**
     - `montoRecibido` absent → skip. Column stays NULL (old behavior
       byte-identical).
     - Sale is CREDITO and `montoRecibido` present → `CAMBIO_INVALIDO`
       (defensive; the UI never sends it for CREDITO).
     - Parse with `decimal.js` (domain precedent). Non-positive, or
       `< totales.total` → `CAMBIO_INVALIDO`.
  4. Existing NCF consume and stock exit.
  5. `registrarCobro(..., monto: totales.total)`. `montoRecibido` is passed to
     `crearPagoEnTx` ONLY for the CONTADO EFECTIVO pago and written to
     `Pago.montoRecibido`.
  6. The registrarCobro step keeps throwing ONLY on genuine infrastructure
     failure (unchanged semantics).
- **Nothing fiscal is consumed on any rejection.** A unit test asserts NCF
  counter and stock are unchanged after `CAMBIO_INVALIDO`.
- New stable code `CAMBIO_INVALIDO` in the venta error catalog (census +1),
  Spanish message: "El monto recibido debe ser igual o mayor al total de la
  venta."

### D3 — Derived, never materialized (ADR-017 spirit)
`cambio = montoRecibido − montoPagado`, computed at read time by the pure
domain helper `calcularCambio(montoRecibido, montoPagado)` (decimal.js).
Emits a CAMBIO row ONLY when `cambio > 0.00`. Zero, negative (inconsistent
record), or null inputs → no row. The DB stores only the tendered amount.

### D4 — Read path and receipt (JD-A-006)
- **Repository print-read:** selects `montoRecibido` additively from the
  invoice's pagos (U2 precedent).
- **Application composed read:** picks THE single Pago with `tipo = COBRO`,
  `metodoPago = EFECTIVO`, non-null `montoRecibido`.
  - none → `montoRecibido = null` (receipt unchanged);
  - more than one non-null → **fail-closed**: `montoRecibido = null` (print
    no CAMBIO);
  - exactly one → use it.
- **DTO** `FacturaParaImpresionVista` gains (additive):
  `montoRecibido: string | null` and `montoPagado: string | null`, where
  `montoPagado` is `Pago.monto` of the chosen row. The subtraction base is
  `Pago.monto`, NEVER `e.total` (they can diverge after partial void or credit
  note).
- **Domain:** `Recibo80Entrada` gains `montoRecibido` and `montoPagado`. The
  layout builder (`domain/recibo80.ts`) is the ONLY place that does arithmetic:
  it calls `calcularCambio` and emits the `CAMBIO` dosColumnas row after the
  metodoPago row (`recibo80.ts:212-214`), only when cambio > 0.00.
- **Renderers:** HTML (`Recibo80PrintScreen`) and ESC/POS byte renderer
  (`recibo80-escpos.ts`) both consume the same layout row. Neither computes
  arithmetic.
- Absent or null inputs → receipt byte-identical to today.

### D5 — UI capture at the CONFIRM step (JD-A-001, JD-A-003, S1)
- **Composer panel stays DISPLAY-ONLY.** The "Monto recibido" input and the
  VUELTO/FALTA panel (`Totales.tsx:103-122`, state `PosScreen.tsx:115`) are
  never read by confirm and never sent. Their copy is adjusted (R2).
- **Confirm interaction:** the DraftList confirm action opens a per-draft
  confirm step (following the app's existing confirm UX pattern). It shows the
  draft's server-recomputed total and, for CONTADO drafts only, an optional
  "Monto recibido" input. CREDITO drafts show no input.
- **State is scoped to that interaction, keyed by draft id** — not composer
  state. Switching drafts cannot carry another draft's value.
- **Payload:** `confirmarVentaAction({ id, montoRecibido? })`. `montoRecibido`
  is included ONLY when the operator typed a parseable value in THAT
  interaction.
- **Input rules:**
  - empty or whitespace → field omitted, confirm proceeds. FALTA is
    non-blocking: confirming without a typed amount is always possible, exactly
    as today;
  - zero, negative, unparseable, or below the draft's server-recomputed total →
    inline error shown BEFORE the call; no confirm call is made. The UI never
    sends `''` or `'0'`;
  - the server re-validates with zod (same bounds as `zDescuentoValor`) and
    Decimal; the server check is authoritative.
- **Reset rules:** clear the confirm-interaction value after any successful
  guardar, after switching drafts, after clearing the composer, and after every
  confirm attempt (success or typed failure).

### D6 — Idempotency: first persisted value wins (JD-A-005)
- A confirm on an already-CONFIRMADA sale returns `VENTA_INMUTABLE` before the
  guard and before any Pago mutation, regardless of the `montoRecibido` value
  sent. The persisted value is never changed by a retry.
- Duplicate or concurrent confirm: the existing single-transaction guarantee
  lets one winner through. The loser observes CONFIRMADA and returns
  `VENTA_INMUTABLE`. It never returns `CAMBIO_INVALIDO` and never creates a
  second Pago.
- Tests: retry-with-different-amount cases added to the R-V15 unit suite and
  the integration suite (see D7).

### D7 — Tests
- **UI (`venta-ui.spec.tsx`):**
  - (a) Type an amount in draft B's context, confirm draft A → confirm payload
    has NO `montoRecibido` (no cross-draft leakage).
  - (b) GUARDAR (draft-save) payload NEVER carries `montoRecibido` (new pin;
    the existing assertion at `:585-593` is kept for this).
  - (c) Confirm payload DOES carry `montoRecibido` when typed (new test).
  - Input rules: empty / whitespace → omitted; zero / unparseable / below total
    → inline error, no call.
  - Reset rules: after guardar, after switching drafts, after clearing the
    composer, after confirm success and after confirm typed failure.
- **Application unit (`confirmar-venta.test.ts`):** below-total, zero,
  negative, and CREDITO-with-amount → `CAMBIO_INVALIDO` with NCF and stock
  unchanged; valid amount → Pago gets `montoRecibido` only for CONTADO EFECTIVO;
  absent → NULL; retry on CONFIRMADA with a different amount → `VENTA_INMUTABLE`.
- **Integration (`confirmar-venta.integration.test.ts`):** `Pago.montoRecibido`
  persisted; NULL when absent; rejection leaves no NCF/stock/Pago rows;
  duplicate or concurrent confirm → one Pago, no `CAMBIO_INVALIDO`; retry with a
  different amount leaves the first value.
- **Domain (`calcularCambio`, layout builder):** normal cambio; zero → no row;
  negative (inconsistent record) → no row; null inputs → no row; row placed
  after metodoPago; partial-void case uses `Pago.monto`, not `e.total`.
- **Read:** zero montoRecibido Pagos → null; one non-null → chosen row;
  more than one non-null → null (fail-closed).
- **Renderers:** HTML and ESC/POS both render the CAMBIO row from the same
  layout row; old invoices (NULL) reprint byte-identically (`recibo80.test.ts`).
- **Drift gate** green after the migration (T1).
- **prod-smoke** expectation unchanged (no new page).

### D8 — Non-goals
No cambio UI in cobros (partial credit collections). No change for reembolsos.
No historical backfill. No e-CF artifacts. Open suggestions JD-A-007, JD-A-008,
and JD-A-009 are recorded only and are not part of this revision.

## R-V22 / R-V15 reversal list (JD-A-004)

Each item is its own named task. Each is a deliberate, dated reversal.

- **R1 — openspec amendment:** `openspec/changes/f2-venta-pos/design.md`
  D3 / R-V22 gains an amendment note (dated 2026-12-21) referencing this feature
  doc. The earlier rejection of a tender gate is reversed deliberately.
- **R2 — `Totales.tsx` copy:** the panel stays display-only, but the new confirm
  capture UI is introduced. Remove or adjust the "No es un pago" and "Solo
  referencia" copy, which contradicts the new capture. Suggested wording: a
  non-binding estimate, with the tendered amount entered at confirm.
- **R3 — `credito.ts` `calcularVuelto` doc:** FALTA still never blocks.
  The capture lives at confirm.
- **R4 — `validations.ts` confirm-input header comment (R-V15 amendment):** the
  sale id travels PLUS the operator-entered tendered amount for CONTADO
  EFECTIVO. Replaces the "only the sale id travels" header at `:131-138`.
- **R5 — `venta-ui.spec.tsx:585-593` rewrite:** the GUARDAR payload assertion
  KEEPS asserting no `montoRecibido` (draft-save stays clean). A NEW
  confirm-payload test asserts `montoRecibido` IS carried when typed.

The FALTA-then-confirm UX must NOT become a hard failure. Under D5 it is
non-blocking.

## Tasks (after JD approval + owner green light)

| ID | S# | Route |
|----|----|-------|
| T1 | S2 | Migration in its own commit (`Pago.montoRecibido`) + drift gate |
| T2 | S2 | Persist path: zod + PRE-CONSUME guard (D2) + `CrearPagoInput` + `CAMBIO_INVALIDO` catalog/census + idempotency tests (D6) |
| T3 | S2 | Read path (repository + composed single-Pago rule, D4) + `calcularCambio` + layout CAMBIO row + both renderers |
| T4 | S2 | UI confirm capture (D5) + reversal items R1–R5 + payload tests (D7) + full check battery |

## Log

- **L4** (2026-12-22, shipped): PR #454 merged (9f82eba, CI 9/9; the E2E lane walked the capture dialog first-run via the shared helper fix), version `0.86.0 → 0.87.0`. PRODUCTION SEQUENCE LESSON: the deploy shipped code reading `montoRecibido` BEFORE the prod migration applied — the first smoke went RED (generic "No se pudo cargar la factura" on the sentinel; the print reads throw on the missing column) and the first demo lane failed the same way via the lane's OWN helper copy (`e2e-prod-demo/pos.ts`, PR #455 fixed). After the owner ran `supabase-prod-migrate.ps1` (migration `20261222120000_pago_monto_recibido` applied): smoke 12/12 GREEN, demo lane 5/5 with the CSP walk visiting `/venta/recibo80/169`. Tag `v0.87.0` + Release published (notes carry the operational migration requirement). Independent dedicated verifier UNAVAILABLE (provider weekly quota, resets 24-dic 9am) — standing evidence: JD dual-review, per-commit GGA review, full battery. STANDING RULE learned: a schema-carrying deploy must be followed IMMEDIATELY by the migration launcher before judging any red lane, and every lane with its own POS helper copy needs the dialog walk.
- **L3** (2026-12-21, T4 implemented): confirm-step capture Dialog in PosScreen (per-draft snapshot, R-V24 Dialog pattern, scoped to the row); the drafts read now carries `clienteCredito` (VentaListRow → action DTO → BorradorFila) so the input shows for CONTADO drafts only (CREDITO drafts: no input, payload without the field — the "UI never sends it blind" requirement is met by data, not guesswork). Send/omit rules: empty → field omitted (confirm exactly as before); zero/unparseable/below-total → inline error, NO call; the server's typed `CAMBIO_INVALIDO` renders INSIDE the dialog (nothing fiscal was consumed). Reset: dialog-local state per open + closed on every outcome. R1: openspec f2-venta-pos D3/R-V22 amendment note. R2: Totales copy now truthful about the confirm-step capture. R3: credito.ts doc. R5: GUARDAR payload pinned clean (never carries montoRecibido) + new dialog tests (valid amount carried; empty omitted; inline errors with NO call; CREDITO no input; cross-draft leakage → empty dialog, `{ id }` only). Existing confirm tests adapted to walk the dialog (payload `{ id: 3 }` unchanged when no amount is typed — single-flight disable now on the dialog submit). Tests: venta suite 378/378 (confirm-ui 20/20 incl. 6 new), tsc clean, eslint clean.
- **L1** (owner, 2026-12-21, verbatim): "Process with the recommendation
  order, but pls always check after that, recheck, audit and evaluate before
  to implements."
- **L2** (2026-12-21): "Judgment Day round-1 corrections applied (ledger
  JD-A-001..JD-A-006): capture moved to the confirm step scoped per draft
  (composer panel stays display-only; GUARDAR payload pinned clean), guard
  PRE-CONSUME typed (nothing fiscal burned on rejection), input omission and
  credit-rejection rules, full R-V22/R-V15 reversal list named, idempotency
  first-value-wins, read picks the single CONTADO COBRO Pago with fail-closed
  multi-row rule, pure calcularCambio in the domain with Decimal and both
  renderers named; owner authorized fixing all confirmed findings."
