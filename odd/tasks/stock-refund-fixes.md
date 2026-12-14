# Stock and refunds: DANADO return and cancel-with-kept-payments (audit PR-2, fix v0.73.2)
DRAFT DESIGN for Judgment Day (money + stock = high risk per AGENTS.md; review BEFORE code). Source: odd/tasks/security-audit-2026-12-13-fixes.md PR-2. Owner decisions: DANADO return must NOT debit stock a second time (2026-12-13); cancelling a sale reverses NO payments — the cash history is immutable (2026-12-14, ask_user_choice; see `## Log` L2).

## Specs
- S1: A DANADO line in a B04 return writes a SALIDA_MERMA movement with cantidadMovida 0.000 (anterior == nueva) and never changes INVENTARIO.cantidad; it never fails with STOCK_INSUFICIENTE_BLOQUEO and is not subject to the stock ceiling. VENDIBLE lines still restock (+) and keep the ceiling check.
- S2: The return preflight in crear-devolucion.ts leaves simulated stock unchanged for DANADO lines (consistent with S1, including sibling VENDIBLE+DANADO lines of the same product).
- S3: **Cancelling a CONFIRMADA sale reverses NO payments.** Both COBRO and REEMBOLSO rows stay APLICADO with their frozen monto; the cancel writes no PAGO row at all. Rationale: the cash already entered (COBRO) and already left (REEMBOLSO) the till on the days it happened, and a caja day is DERIVED live from PAGO (there is no persisted cierre table — `prisma/schema.prisma` has no CIERRE model), so flipping a payment after the fact would retroactively rewrite an already-closed day's drawer. Cash history is immutable; a cancel changes the sale's state and the stock, never the money. Owner decision 2026-12-14.
- S4: Cancel's stock reposition still nets returns (calcularReposicionNeta): DANADO returned units are not re-credited (unchanged behaviour). Expected numbers: stock 100, sell 10 (90), DANADO return 4 (90), cancel restores 6 (96); movements SALIDA_VENTA -10, SALIDA_MERMA 0, REPOSICION_CANCELACION +6. (Unaffected by the pure-delta extraction below — same arithmetic, one owner.)
- S5: **Payments of an ANULADA sale remain APLICADO; their derived saldo/cobradoNeto is historical data, excluded from CxC pendientes by the VIGENTE filter.** The cancel is payment- and NC-neutral: it writes no PAGO row and touches no NOTA row, so the ANULADA invoice's derived figures equal the values that row carried immediately before the cancel. Every receivable surface is gated on `FACTURA.estado = 'VIGENTE'`, so the row simply leaves the board/aging/mora set (it does not become a negative pending); the estado grid keeps an ANULADA cell whose payment-state counts are 0 by the same VIGENTE filter. Nothing negative is accepted or displayed anywhere.

## Tasks
- T1 (S1,S2,S4): new `inventario/domain/delta-devolucion.ts` + `registrarDevolucionEnTx` sign-gated rewrite + `crear-devolucion` preflight; RED first: delta domain tests, cancelar-vs-devolucion S4/mixed/sold-out cases, registrarDevolucionEnTx integration. Route: worker. Commit 1.
- T2 (S3,S5): venta-service keep-both (delete step 2b), retire the pago-repository reversal export, flip case 3.10, venta-service.test edits, new balance test `cancelar-saldos.integration.test.ts`, corte-stability test. Route: worker. Commit 2.
- T3 (docs+bump): READMEs + probe note + `devolucion.ts:52` comment; bump 0.73.2 in the three files, BOM-free. Route: parent. Commit 3.
- T4: full lint/tsc/jest/integration + differential check; PR, CI green, merge. Route: parent.
- T5: owner-approved deploy + prod smoke + demo lane once. Route: parent.

## S5 worked examples (computed from the real canonical SQL)
Canonical derivation, verified line by line in `app/src/modules/cobros/infrastructure/saldo-cxc.repository.ts`:

```
saldoPendiente = f."total"
  − Σ PAGO("tipo"='COBRO'    AND "estado"='APLICADO')                  -- :86-93
  + Σ PAGO("tipo"='REEMBOLSO' AND "estado" IN ('REGISTRADO','APLICADO')) -- :94-101
  − Σ NOTA_CREDITO(VIGENTE: "monto" + "itbis")                          -- :103-107
  + Σ NOTA_DEBITO(VIGENTE: "monto" + "itbis")                           -- :110-114
WHERE f."estado" = 'VIGENTE'                                            -- :116
```
(`saldo-cxc.repository.ts:75-81` is the arithmetic; `:116` is the gate that makes an ANULADA row structurally absent.) The refund guard's signed term is `saldo-cxc.repository.ts:772-792`: `cobradoNeto = Σ COBRO/APLICADO − Σ REEMBOLSO(REGISTRADO|APLICADO)`, read under the same `FOR UPDATE` lock (`bloquearYCalcularSaldoFacturaEnTx`, `:825` also requires VIGENTE → returns `null` for an ANULADA invoice). The automatic refund is `min(NC monto+itbis, cobradoNeto)` (`devolucion/application/crear-devolucion.ts:463-478`). The estado grid reproduces the same base CTE but includes every estado at row level while the payment-state counts are FILTERed to VIGENTE (`reportes/infrastructure/operacional-repository.ts:306-361`, FILTERs at `:359-361`) — and its derived `"saldo"` column is never projected to the caller.

**A. Contado + DANADO return + refund, then cancel.** Factura total 1180.00 (neto 1000.00 + ITBIS 180.00).
1. Confirm CONTADO → COBRO 1180.00 APLICADO.
2. DANADO return of 400.00 neto + 72.00 ITBIS → NOTA_CREDITO 472.00 VIGENTE; refund = min(472.00, 1180.00) = 472.00 → REEMBOLSO 472.00 APLICADO.
   VIGENTE snapshot: saldo = 1180.00 − 1180.00 + 472.00 − 472.00 = **0.00**; cobradoNeto = 1180.00 − 472.00 = **708.00**.
3. Cancel (S3 keep-both) → both PAGO rows still APLICADO, NC still VIGENTE; the ANULADA row derives **saldo 0.00 / cobradoNeto 708.00** — bit-identical to step 2.
   Under the discarded COBRO-reversal semantics the same row derived saldo = 1180.00 − 0 + 472.00 − 472.00 = 1180.00 and cobradoNeto = 0 − 472.00 = **−472.00** (a refund against cash the system had just un-recorded). Keep-both removes that negative by construction.

**B. Partial credit, no refund.** Total 1180.00, CRÉDITO sale, COBRO 400.00 APLICADO, no return, no refund.
VIGENTE snapshot: saldo = 1180.00 − 400.00 = **780.00**; cobradoNeto = **400.00**. Cancel → identical **780.00 / 400.00** on the ANULADA row.

**B'. Partial credit + return capped by collected cash.** COBRO 400.00, then DANADO return NC 472.00 → refund = min(472.00, 400.00) = 400.00 → REEMBOLSO 400.00 APLICADO. saldo = 1180.00 − 400.00 + 400.00 − 472.00 = **708.00**; cobradoNeto = 400.00 − 400.00 = **0.00**. Cancel → identical. Because the invoice is now ANULADA, `bloquearYCalcularSaldoFacturaEnTx` returns `null` and `registrar-reembolso` rejects with `FACTURA_COBRO_NO_VIGENTE`, so no further cash can leave against a cancelled sale.

**Domain rule (the risk-2 resolution).** Cancel is payment- and NC-neutral, therefore the derived figures on an ANULADA invoice are frozen at their last VIGENTE values. `saldo ≥ 0` and `cobradoNeto ≥ 0` are invariants of a VIGENTE row — collections are bounded by `saldoPendiente` and refunds by `cobradoNeto` (`cobros/domain/pago.ts:132-136`, `reembolsoExcedeMontoCobrado`) — so freezing them is safe and the discarded reversal (which zeroed COBRO *behind* the refund's back) was the only way either number could go negative.

**What the user sees after the cancel in example A:** CxC board / aging / mora — the invoice is gone (VIGENTE gate `:116`), so it is in no pending total. Estado-de-facturas grid — one ANULADA/B02 cell: facturas 1, monto 1180.00, pendientes 0, parciales 0, pagadas 0 (FILTERs `operacional-repository.ts:359-361`; the derived saldo is never shown). Invoice payment history — the detail screen currently rejects any non-VIGENTE invoice with `FACTURA_COBRO_NO_VIGENTE` (`cobros/application/consultar-detalle-cxc.ts:89-104`), so the cancelled invoice renders no history at all; the two APLICADO rows remain the historical truth in the ledger, and no user-visible surface shows a negative. Changing that detail surface is OUT OF SCOPE for this PR. Caja for the two original days — cobros 1180.00 (`caja-repository.ts:96-102`) and devoluciones 472.00 (`:122-128`), unchanged forever.

## Code
- **New pure domain rule** `app/src/modules/inventario/domain/delta-devolucion.ts` (precedent: `venta/domain/reposicion-neta.ts`, `cobros/domain/pago.ts`; ADR-013 domain purity — no Prisma/Next/React import):
  ```ts
  export type TipoReposicionDevolucion = "VENDIBLE" | "DANADO"; // local union, mirrors devolucion/domain/devolucion.ts:52
  /**
   * Signed stock delta of ONE returned line: VENDIBLE -> +cantidad (restock),
   * DANADO -> 0 (the unit was already disposed on the physical return; a second
   * debit is a phantom loss). `cantidad` is the positive Decimal(12,3) magnitude.
   * @throws InventarioDomainError(CANTIDAD_INVALIDA) when cantidad <= 0
   */
  export function calcularDeltaDevolucion(
    tipoReposicion: TipoReposicionDevolucion,
    cantidad: Decimal,
  ): Decimal;
  ```
  The local union is structurally identical to both callers' enums (the generated Prisma `TipoReposicion` and devolucion's `TIPO_REPOSICION` are string-literal unions), so no runtime coupling and no domain→domain cycle. **Both** call sites derive their checks from the SIGN of the returned delta — `> 0` → `verificarTechoDeStock`, `< 0` → availability guard, `= 0` → neither — so the preflight and the repository cannot disagree.
- inventario/infrastructure/inventario-repository.ts `registrarDevolucionEnTx`: replace `:1211-1229` (the local `esMerma`/`delta`/negative/ceiling block) with `const delta = calcularDeltaDevolucion(linea.tipoReposicion, cantidad); const nueva = anterior.plus(delta);` plus the sign-gated guards. The movement row stays unconditional (`cantidadMovida: delta` → 0.000 for DANADO, `cantidadAnterior === cantidadNueva`). Update the stale docstring `:1157-1162` ("DANADO debits it / hard STOCK_INSUFICIENTE_BLOQUEO block" is no longer true) and `@throws :1170` (drop `STOCK_INSUFICIENTE_BLOQUEO`; keep `INVENTARIO_NO_ENCONTRADO | STOCK_MAXIMO_EXCEDIDO | CANTIDAD_INVALIDA`); `Phase C` comment `:1197` becomes "per-line delta + one movement + audit".
- **No-op audit row (pinned decision):** when a DANADO line yields delta 0 the `registrarAuditoriaStockEnTx` ACTUALIZAR row IS still written. Rationale: "one movement + one audit per returned line" stays an unconditional invariant (no branch to get wrong), and the append-only audit is the only evidence that a damaged unit was received and disposed — skipping it makes the DANADO receipt invisible in stock history.
- devolucion/application/crear-devolucion.ts preflight `:367-393`: per line use `calcularDeltaDevolucion`, apply the same sign-gated checks to the simulated balance (DANADO leaves it unchanged, so sibling VENDIBLE+DANADO lines of one product agree with the repository by construction). Comments `:371-376` and `:455-458` updated accordingly (the refund comment's floor is `bloquearY…cobradoNeto`, still correct).
- venta/application/venta-service.ts: **DELETE** the reverting `PagoAplicadoReversado` step 2b `:406-428` and its import `:31`. In its place keep a 4-line comment at the same spot recording why no reversal happens (S3, owner 2026-12-14) so the deliberate absence is documented where the reversal used to be. `:389-398` ("every step below THROWS … the flip, the annul, the reposition and the audits roll back together") stays true and unchanged.
- cobros/infrastructure/pago-repository.ts: **retire** `revertirPagosAplicadosDeVentaEnTx` (`:176-218` docstring+function) and its `PagoAplicadoReversado` interface (`:163-172`) — sole-caller check run: `grep -rn revertirPagosAplicadosDeVentaEnTx src` returns only `venta-service.ts:31/414` (production) and `venta-service.test.ts` mocks/assertions, so the export has exactly one caller. Deleting beats keeping a live reversal helper with a stale docstring: a dormant "flip APLICADO→REVERTIDO on cancel" function is precisely the semantics the owner rejected, and strict YAGNI forbids dead exports. The previously planned `tipo: COBRO` filter change is **dropped** (the function does not survive). `TipoPago` stays imported (still used by `FilaPagoHistorial`).
- caja/infrastructure/caja-repository.ts and reportes/infrastructure/operacional-repository.ts: **NO change needed, verified by construction** (replaces the previously "to check" item). `cobrosEfectivoPorMetodoEnTx` (`:96-102`) sums `tipo='COBRO' AND estado='APLICADO'` inside a half-open SD window on `p."fecha"`; `reembolsosEfectivoEnTx` (`:122-128`) sums `tipo='REEMBOLSO' AND estado='APLICADO'` in the same window. Under keep-both a cancel writes no PAGO row at all, so neither `estado` nor `fecha` of any historical payment can change: **both totals are stable BY CONSTRUCTION** — not because a query was patched, but because the mutation is gone. `estadoFacturasGridEnTx` (`:306-361`) needs no edit: the derived `"saldo"` is only used inside VIGENTE FILTERs that already exclude an ANULADA row's payment state.
- **Stale-docs inventory to fix in the same commit** (each still describes the pre-fix behaviour):
  - `inventario/infrastructure/inventario-repository.ts:1157-1162` (APPLY claim: "DANADO debits it … hard block") and `:1170` (`@throws` lists `STOCK_INSUFICIENTE_BLOQUEO`); `:1197` Phase C comment.
  - `devolucion/application/crear-devolucion.ts:455-458` (refund/prorrateo comment) and the preflight comment `:367-371`.
  - `devolucion/domain/devolucion.ts:52` (the `TIPO_REPOSICION` comment: DANADO's ledger effect is now a zero-delta SALIDA_MERMA, not a second debit).
  - `inventario/README.md:111-113` ("DANADO returns remain an inventory exit and cannot reduce stock below zero") and `:28`.
  - `devolucion/README.md:60-64` ("A `DANADO` loss over the locked balance throws") and `:10`.
  - `app/scripts/stock-shape.probe.ts` header/cycle Q (`:9`, `:389-464`): note in the file that cycle Q now passes with a zero-net merma, and mark it **"do not reuse for the differential check"** — it asserts the ledger shape against the seed, not old-vs-new behaviour, and a zero-net line makes two different implementations agree.
- **Release bump:** 0.73.1 → **0.73.2** in the THREE files — `app/package.json`, `.release-please-manifest.json` (repo root), `app/CHANGELOG.md` — written BOM-free (`[IO.File]::WriteAllText` with `UTF8Encoding($false)`, then verify `bytes[0] -ne 0xEF`). PowerShell 5.1 `Set-Content -Encoding UTF8` is forbidden here (AGENTS.md BOM rule).

## Tests (RED first)
- **New `inventario/domain/delta-devolucion.test.ts`** (pure, no DB): VENDIBLE → `+cantidad`; DANADO → `0`; both for the same product and magnitude; `cantidad <= 0` → `CANTIDAD_INVALIDA`; `3.000`/`0.500` Decimal(12,3) shapes preserved.
- **New balance-derivation test** (`src/integration/`, e.g. `cancelar-saldos.integration.test.ts`) asserting the S5 numbers through the REAL canonical query, not a mock: example A after the cancel → `consultarSaldoCxcEnTx` returns no row for that factura, `estadoFacturasGridEnTx` returns one ANULADA cell with facturas 1 / monto "1180.00" / pendientes 0 / parciales 0 / pagadas 0, and `bloquearYCalcularSaldoFacturaEnTx` returns `null`; the pre-cancel VIGENTE read is asserted equal to saldo "0.00" / cobradoNeto "708.00". Examples B and B' assert "780.00"/"400.00" and "708.00"/"0.00" respectively; every asserted saldo/cobradoNeto is `>= 0`.
- `src/integration/cancelar-confirmada.integration.test.ts` case 3.10 **flips** to keep-both: same PAGO row, `estado` stays `APLICADO`, tipo/monto frozen, `expect(await db.eventoAuditoria.count({ where: { entidad: "Pago" } })).toBe(0)` (no `PagoAplicadoReversado`-style ANULAR rows on cancel), the sale is CANCELADA, the invoice ANULADA, and `bloquearYCalcularSaldoFacturaEnTx` still `null`.
- `src/integration/cancelar-vs-devolucion.integration.test.ts`: S4 case B 86→90 / cancel 92→96 with movements per S4; **new mixed VENDIBLE+DANADO same-product sibling NC case** (the preflight/repository agreement the judges flagged: e.g. sell 10, return 4 VENDIBLE + 2 DANADO in ONE NC → stock 10−10+4 = 4, the DANADO lines write 0.000, preflight never blocks); **new sold-out DANADO case** (stock 0, DANADO return succeeds, stock stays 0, one VIGENTE NC, movement cantidadMovida 0.000, anterior == nueva == 0.000).
- inventario registrarDevolucionEnTx integration/unit: DANADO never goes negative, never calls `verificarTechoDeStock`, leaves `INVENTARIO.cantidad` byte-identical, and writes exactly one movement + one ACTUALIZAR audit row per line (including the zero-delta one); VENDIBLE unchanged.
- `src/modules/venta/application/venta-service.test.ts`: delete the `revertirPagosAplicadosDeVentaEnTx` mock wiring (`:51`, `:99`, `:201`) and its assertions (`:494-496`, `:569`, `:579`), delete the "reverts them and audits ONE 'Pago' ANULAR per row" case (`:533-560`), and add "CONFIRMADA with live APLICADO payments: cancel writes NO payment change and NO Pago audit row (keep-both, 2026-12-14)" — `registrarEventoAuditoriaEnTx` not called, `anularFacturaDeVentaEnTx` called once, reposition unchanged.
- **Caja corte stability** (`caja/application/consultar-cierre-diario.test.ts` + an integration assertion): read the corte for the sale day, then cancel the sale on a LATER SD day, then read the same corte again → `totalCobrado`, the method rows and `devoluciones` are identical (the PAGO rows' `estado` and `fecha` are untouched). This is the test that would have caught the retroactive-day shift.
- **Differential check** (shared code, scratch dir at the base commit): VENDIBLE-only returns and cancels of sales **without** payments must be identical (stdout/errors/counters/movement rows). For a cancel of a sale **with** a COBRO the behaviour CHANGES **intentionally** — record the deltas as expected, never as regressions: COBRO stays `APLICADO` (was `REVERTIDO`), no Pago ANULAR audit rows, the ANULADA row's saldo/cobradoNeto equal their pre-cancel values (was saldo +1180.00 / cobradoNeto −472.00 in example A), and any historical caja day's totals are now stable. `scripts/stock-shape.probe.ts` is NOT the differential harness (see the stale-docs note).

## Risks to challenge in Judgment Day
1. **SETTLED** — data already written by the old behaviour: no data migration (forward-only). See `## Production data check`: 0 DANADO NC lines, 0 cancelled sales with a REEMBOLSO.
2. **SETTLED by S5 + the 2026-12-14 owner decision.** Balance derivation on a cancelled sale: both payments stay APLICADO, so nothing moves behind the refund guard's back; the worked examples (A, B, B') are computed from the real canonical SQL and are all non-negative; the ANULADA row is excluded from every receivable surface by the VIGENTE gate.
3. Idempotency and NCF: unchanged — the zero-net movement keeps the same single-row-per-line + unique-key expectations; no NCF sequence or consumption change.
4. **CONFIRMED:** closed caja days are derived live (no persisted cierre model), and no report expects the old reversal — the only thing that "expected" it was cancel's own payment flip, which this design retires. The new corte-stability test pins it.

## Log
L1: Owner: "process step by step in the recommendation order as professional, recent and best practice, safe and security way." Decisions: option B for DANADO; keep refunds on cancel (2026-12-13).
L2 — "Owner chose keep-both (2026-12-14, ask_user_choice): cancelling a sale reverses NO payments; both COBRO and REEMBOLSO stay APLICADO; closed caja days never shift."
L3 — Judge A re-judgment WARNING (informational): the S5 payment-history sentence described a surface that does not exist (detalle screen returns FACTURA_COBRO_NO_VIGENTE for ANULADA); sentence corrected 2026-12-14, surface change out of scope. JD terminal verdict: APPROVED (0 severe findings after one fix round).

## Production data check (read-only, 2026-12-13)
DANADO credit-note lines in prod: 0. Cancelled sales that have a REEMBOLSO: 0 (30 refunds exist in total, none on a cancelled sale). Conclusion: forward-only fix, no data correction script needed (risk 1 settled); risk 2 is settled by S5 above (balance on a cancelled sale with a kept payment).

## Evidence recorded for JD-A-001 (fixed)
- Verified in source, not assumed: `saldo-cxc.repository.ts:75-81` (derivation), `:86-93` (COBRO/APLICADO join), `:94-101` (REEMBOLSO REGISTRADO|APLICADO join), `:103-114` (VIGENTE NC/ND joins), `:116` (VIGENTE gate), `:772-792` (cobradoNeto), `:825` (VIGENTE gate on the locked read) — the S5 numbers follow from those exact predicates.
- `devolucion/application/crear-devolucion.ts:463-478`: refund = `min(NC monto+itbis, cobradoNeto)`, which is what makes example A's REEMBOLSO 472.00 and 708.00 cobradoNeto correct.
- `reportes/infrastructure/operacional-repository.ts:306-361` (FILTERs `:359-361`): the grid projects no saldo and counts payment state only for VIGENTE.
- `caja/infrastructure/caja-repository.ts:96-102` and `:122-128`: both totals keyed on `estado='APLICADO'` + `p."fecha"` window → stable by construction under keep-both.
- Sole-caller check for the retired export: `grep -rn revertirPagosAplicadosDeVentaEnTx src` → `venta-service.ts:31/414` + `venta-service.test.ts` only.
- Runtime evidence: N/A — documentation-only unit (no code, no tests, no commit in this batch). Rollback boundary: the design doc is untracked on `master`; rollback = restore the prior text, no code touched.
