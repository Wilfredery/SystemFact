# Deactivation races: cliente, producto, proveedor (audit PR-4, fix v0.73.4)
DRAFT DESIGN for Judgment Day (concurrency = high-risk category per AGENTS.md; review BEFORE code). Source: odd/tasks/security-audit-2026-12-13-fixes.md PR-4. Every path:line below was re-read against master 824f34e (the audit citations had drifted; corrected inline).

## Specs
- S1: cliente deactivation takes the row lock BEFORE the sale probe, so a concurrent sale create/edit and a deactivation serialize and one of them loses cleanly.
- S2: producto deactivation takes `FOR UPDATE` on PRODUCTO before the movement probe; sale and purchase line preparation share-lock the PRODUCTO rows they read (`FOR SHARE`, ascending id).
- S3: proveedor deactivation takes `FOR UPDATE` on PROVEEDOR before the purchase probe; compra create/update-draft share-lock the PROVEEDOR and PRODUCTO rows they read.
- S4: confirm re-checks `activo`: venta confirm rejects an inactive client; compra confirm rejects an inactive supplier (`confirmar-compra.ts:119-124` only null-checks today).
- S5: an inactive producto/proveedor cannot be edited: `activo: true` in the WHERE of `actualizarProductoEnTx` (producto-repository.ts:347-368) and `actualizarProveedorEnTx` (proveedor-repository.ts:184-205); deactivation bumps `version` for producto and proveedor (cliente already does, cliente-repository.ts:320-327).
- S6 (delivery): 0.73.3 -> **0.73.4** in `app/package.json`, `.release-please-manifest.json`, `app/CHANGELOG.md`, BOM-free.

## The race (verified)
Deactivation today = read row -> probe (`count` of non-cancelled documents) -> `updateMany activo=true -> false`, with NO lock (desactivar-cliente.ts:~62-82, desactivar-producto.ts:~48-70, desactivar-proveedor.ts:~54-78). Under READ COMMITTED the probe does not see an uncommitted sale/purchase inserted by another transaction, so: T1 probe = 0, T2 inserts a draft referencing the master and commits, T1 deactivates and commits -> an active document points at an inactive master (the soft delete never trips an FK).

## Design
Principle: deactivation takes the strongest row lock on the master FIRST; every writer that creates a reference takes a share-class lock on the master row (`FOR SHARE` on CLIENTE as today; `FOR KEY SHARE` on PRODUCTO/PROVEEDOR, JD-A-004: it conflicts with `FOR UPDATE` yet not with the `FOR NO KEY UPDATE` of ordinary price/ITBIS/supplier edits) and reads `activo` AFTER the lock. `FOR UPDATE` conflicts with `FOR KEY SHARE` (PRODUCTO/PROVEEDOR writers), `FOR SHARE` (CLIENTE, existing) and with the implicit FK key-share, so exactly one order happens:
- reference first: deactivation waits, then its probe (a NEW statement snapshot after the wait) sees the committed document -> `*_TIENE_*` error.
- deactivation first: the writer waits on `FOR SHARE`, then reads `activo=false` -> existing `*_INACTIVO` / `LINEA_INVALIDA` error.

### S1 cliente
- `desactivar-cliente.ts`: call the existing `bloquearClienteParaAnonimizarEnTx` (cliente-repository.ts:484-497, `FOR UPDATE`) right after the tenant row load and BEFORE `tieneVentasNoCanceladas`; re-read `activo` after the lock (a concurrent deactivate/anonymize may have won while we waited). Rename it `bloquearClienteEnTx` (one caller extra; no behavior change for anonymization); keep a thin test pin for the SQL.
- Writer side already correct: `leerClienteParaVentaEnTx` does `FOR SHARE` then reads `activo` (venta-repository.ts:255-264), used by create AND every draft update (venta-service.ts:151,162,231,249). No change.

### S2 producto
- New `bloquearProductoEnTx` (`SELECT id FROM PRODUCTO WHERE id AND empresaId FOR UPDATE`) in producto-repository.ts, called in `desactivarProducto` before `tieneMovimientosActivos` (:415); re-check `activo` after the lock.
- Writer side: `leerProductosParaLineasVentaEnTx` (venta-repository.ts:~194-216) and `leerProductosParaLineasEnTx` (compra-repository.ts:~240) keep their typed `findMany` (JD-B-004: no raw type conversion) and are PRECEDED by one lock statement `SELECT id FROM PRODUCTO WHERE empresaId AND id = ANY(${ids}::int[]) ORDER BY id FOR KEY SHARE`; the read then runs after the lock. Ascending id gives a deterministic order so two writers locking overlapping sets never cross. Foreign ids simply lock nothing and are omitted by the read as today.

### S3 proveedor
- `bloquearProveedorEnTx` (`FOR UPDATE`) in proveedor-repository.ts, called in `desactivarProveedor` before `tieneComprasNoCanceladas` (:256); re-check `activo`.
- Writer side: `leerProveedorClasificadoEnTx` (compra-repository.ts:~206-225) takes `FOR KEY SHARE` then reads. Used by create (crear-compra.ts:80-100) and confirm. Compra draft update never changes `proveedorId` (it reuses `actual.proveedorId`), but it runs the same preparation, so it gets the lock for free.

### S4 confirm
- venta: `leerClienteParaElegibilidadEnTx` (venta-repository.ts:653-668) also selects `activo`; confirm returns the existing `CLIENTE_INACTIVO` when false. JD-A-001/B-001 corrected: that read (confirmar-venta.ts:267) runs BEFORE the credit gate and CONTADO sales never take the gate lock, so the read itself takes `FOR SHARE` on CLIENTE first (same statement as `leerClienteParaVentaEnTx`, held to commit; one transaction never blocks on its own locks, so the gate's later `NO KEY UPDATE` in the same transaction is fine), then reads `activo`. Consumidor Final is never inactive (deactivation protects it).
- compra: `leerProveedorClasificadoEnTx` already returns `activo`; add the `!proveedor.activo -> PROVEEDOR_INACTIVO` check at confirmar-compra.ts:119-124. After S1-S3 the draft itself pins the master (deactivation is blocked while any non-cancelled document references it), so S4 is defense in depth for drafts that predate this fix; no product check at confirm (the line guard is the same pin).

### S5 edit after deactivate
- `activo: true` in both WHEREs; `count === 0` already maps to the optimistic-lock conflict, which is the right user outcome (reload shows inactive). `desactivarProductoEnTx`/`desactivarProveedorEnTx` add `version: { increment: 1 }` so a stale edit form fails even before the `activo` predicate. Neither module has a reactivation path (verified by grep), so no reactivation interplay.

## Lock-order / deadlock analysis (verified by the explorer, path:line in Log L2)
- Deactivation: one `FOR UPDATE` on one master row, then reads only (counts take no locks), then `updateMany` on the same row. It waits on nothing after acquiring, so it cannot close a cycle.
- Writers: venta create/update = CLIENTE `FOR SHARE` then PRODUCTO `FOR SHARE` (ascending); compra create/update = PROVEEDOR then PRODUCTO `FOR SHARE`. Share locks are mutually compatible. They take no EMPRESA/NCF/INVENTARIO locks in these paths.
- Venta confirm keeps its order CLIENTE (`NO KEY UPDATE`) -> NCF -> VENTA -> EMPRESA -> INVENTARIO -> PRODUCTO (inventory README). Confirm does not newly lock PRODUCTO `FOR SHARE` (lines already pinned). A product deactivation waiting behind a confirm's PRODUCTO `FOR UPDATE` (inventory path) holds nothing the confirm needs.
- Corrected after JD round 1 (JD-A-002, B-003): deactivation/drafts also wait on EMPRESA key-share when inserting VENTA/COMPRA/AUDITORIA behind a confirm/receipt/devolucion holding EMPRESA `FOR UPDATE`, so "waits on nothing" is only true for the master row. The PRODUCTO `FOR UPDATE` taker is `recibirCompra` (inventario-repository.ts:~790; order INVENTARIO -> PRODUCTO), not venta confirm. A 3-party cycle (receipt holding INVENTARIO(P) wanting PRODUCTO(Q); draft holding Q key-share wanting EMPRESA; confirm holding EMPRESA wanting INVENTARIO(P)) is possible: it EXTENDS the existing receipt-vs-confirm deadlock window, Postgres aborts one victim (40P01), nothing is corrupted. DECISION: accepted residual risk (key-share instead of share removes the edit contention; drafts are short transactions); no `lock_timeout` added (deactivation is rare, admin-only; a long wait is correct behavior). Not tested (a deadlock test is nondeterministic).

## Tests (RED first, every one through the public use case, integration harness on real Postgres)
Helpers exist: `esperarEsperando`/`esperarUnEsperando` + `crearClienteBloqueador` (compra-concurrency.integration.test.ts:31-75), pattern in confirmar-venta.integration.test.ts:444-476.
1. cliente: tx A holds sale-create open (after `FOR SHARE`, before commit); tx B deactivate parks on the lock; A commits; B returns `CLIENTE_TIENE_VENTAS`; client stays active. Inverse: B (deactivation) holds, A create parks, B commits, A returns `CLIENTE_INACTIVO`, no sale row.
2. producto: same two interleavings with a venta draft line and with a compra draft line (4 cases): `PRODUCTO_TIENE_MOVIMIENTOS` / inactive-line rejection.
3. proveedor: same two interleavings with compra create.
4. S4: confirm a venta whose client was deactivated before the fix (seeded directly) -> `CLIENTE_INACTIVO`, no NCF consumed, no stock moved; compra confirm with inactive supplier -> `PROVEEDOR_INACTIVO`, row stays BORRADOR.
5. S5: edit of an inactive producto/proveedor returns the conflict code and leaves the row unchanged; deactivate bumps version.
6. Previous behavior pins (one per touched command): deactivate with no references still succeeds and audits; deactivate idempotent second call -> `*_YA_INACTIVO`; venta/compra create with active masters unchanged.
7. Unit SQL assertions for the new lock statements (pattern: venta-repository.test.ts:22-29, cliente-repository.test.ts:357-366).
8. Update paths (JD-A-003/B-002): a draft UPDATE that adds a product, and one that switches the client (venta), and a compra draft update that adds a product, each interleaved with the deactivation of that master (both orders).
9. Overlapping product sets locked by two writers in opposite request order complete without deadlock (ascending-id ordering); a producto/proveedor edit (price/ITBIS) while a draft is open does NOT wait (key-share vs no-key-update).
No test sleeps: parking is observed via `pg_stat_activity` `wait_event_type='Lock'`.

## Non-goals
- No new reactivation path; no change to anonymization, credit gate, or inventory locks; no schema migration (locks are SQL-only, no DDL).

## Risk
Risk: item 4 (concurrency) -> design + Judgment Day before code.

## Tasks
- T1 (S1-S6, route: worker, commit: pending): cliente + producto desactivar lock and producto repo edits DONE inline (desactivar-cliente.ts, desactivar-producto.ts, producto-repository.ts bloquearProductoEnTx/WHERE activo/version). REMAINING for worker: proveedor lock + WHERE + version; writer-side locks (producto key-share before findMany in venta-repository.ts and compra-repository.ts; proveedor key-share in leerProveedorClasificadoEnTx); venta confirm (leerClienteParaElegibilidadEnTx takes `FOR KEY SHARE`, NOT `FOR SHARE`, see L4, and selects activo; confirmarVenta returns CLIENTE_INACTIVO); compra confirm PROVEEDOR_INACTIVO; fix existing unit tests/mocks; update CHANGELOG/versions.

## Log
L1: "Continue the SystemFact security fixes. Read memory topic odd/security-audit-fixes-progress and run PR-4 (deactivation races) — design first, then Judgment Day. CHeck in memory."
L2 (explorer, 2026-12-14): no deadlock cycle in the read paths; deactivation takes no lock today; gaps = confirm never checks activo (venta-repository.ts:653, confirmar-compra.ts:119), compra create/update take no master locks (compra-repository.ts:206-249,306), update WHEREs lack activo (producto-repository.ts:347, proveedor-repository.ts:184). Venta confirm order CLIENTE(NKU) saldo-cxc.repository.ts:931 -> NCF ncf-repository.ts:60 -> VENTA venta-repository.ts:683 -> EMPRESA :738 -> INVENTARIO registrar-salidas-venta.ts:95.
L3 (Judgment Day round 1, 2026-12-14): judge A 3 WARNING + 1 SUGGESTION, judge B 3 WARNING + 1 SUGGESTION, zero severe rows -> no fix round; all valid points folded into the design above. JUDGMENT: APPROVED.
L4 (build, 2026-12-14): venta confirm lock MUST be `FOR KEY SHARE`, not `FOR SHARE`: every confirm (CF included) takes `FOR NO KEY UPDATE` on CLIENTE in the credit gate, so two confirms each holding `FOR SHARE` then waiting for `NO KEY UPDATE` would deadlock each other. `FOR KEY SHARE` still conflicts with deactivation `FOR UPDATE` and is compatible with `NO KEY UPDATE`. Integration test file already written and RED: app/src/integration/deactivation-races.integration.test.ts (13 failing of 19).
