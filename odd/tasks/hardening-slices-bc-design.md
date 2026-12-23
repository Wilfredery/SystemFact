# Hardening slice B + C — Design (round 3, fixes from Judgment Day round 2)

Target: `odd/tasks/hardening-slices-bc.md` (specs S1–S19). Evidence basis: two read-only audits + two design-fact scouts + Judgment Day rounds 1 and 2 (judge A + judge B, all FAIL), against HEAD `d5f82a7`.
Branch: `fix/hardening-slice-bc` · one PR per work unit, migrations always in their own commit.

## Changes from round 1 (JD-A M1–M4 / m1–m5; JD-B B1, M1–M4, m1–m5)

- D12: lock taken at the top of `guardarTasasItbis`, **before** `leerTasaItbisConfigEnTx`; shared tenant lock helper extracted (no cross-module import).
- D13: no EMPRESA lock — lock the empresa's `SUCURSAL` rows `ORDER BY id FOR UPDATE` before the count.
- D14a: `ROL` is a global catalog; validate `rolId` existence + `activo`, pin the `usuarioId` to the empresa.
- D16: cleared in a cookie-capable GET route handler reached by the layout redirect; proxy lets that route through; LOGOUT audit row for the forced sign-out.
- D8: `repo-sucursal.ts` and `recibo.repository.ts` dropped from the dedup list (state primitives / serializer).
- D3/D17 rationales corrected; D4 policy narrowed to SELECT+INSERT with an immutability test; D9 kept with docblock fix; D2 sequencing aligned with the tasks; D11 names `COMPRA_SUCURSAL_INVALIDA`; D15/D18/D19 tests specified.

## Changes from round 2 (JD-A M1-R2/m6–m8; JD-B M1/M2/m1–m4)

- D13: **no row-set lock at all**. Take the EMPRESA row lock with **`FOR NO KEY UPDATE`** at the top of `cambiarEstadoSucursal`, before the target SUCURSAL lock. It serializes concurrent deactivations (`NO KEY UPDATE` conflicts with itself and with cobro/confirm's `FOR UPDATE`) while staying **compatible with every FK `FOR KEY SHARE`** (the audit INSERT's EMPRESA reference, `PAGO`/`USUARIO` references), so neither the audit cycle (JD-A M1-R2) nor the `moverUsuarioDeSucursal` cycle (JD-B M1) exists. No SUCURSAL-set lock.
- D16: covers **all** authenticated-but-not-active states — an inactive mapped row **and** an authenticated Auth session with no mapped/unbound `USUARIO` (`tenant-runtime.ts:97-100,146-157`); the GET route is a **protected** path (never in `PUBLIC_PATHS`, not under `/login`), acts only after confirming the inactive/unmapped resolution, sets `Cache-Control: no-store`, and clears the `sb-*` cookies even if `signOut()` throws; unmapped case skips the LOGOUT audit row.
- D15: absent `Origin` allowed, literal `Origin: null` **rejected** (matches Next's built-in action check, `action-handler.js:423-446`).
- D8: `recibo.repository.ts:37-53` and `compra-repository.ts:454-477` are the same shape (EMPRESA lock → clear branch GUC → MAX read → restore) and are **both** deduped: the EMPRESA lock stays, the widen window uses the helper.
- D4: new function hardened with `SET search_path = ''` and schema-qualified names (matching `20261219235000_trigger_search_path`); keep the policy role applicable; update the stale `movimientos-repository.ts:9` comment; probe runs as **superuser** via `DIRECT_URL`.
- D11: message reworded operation-neutral for both receive and cancel.

## Slice B — RLS / SQL

### D1 — `WITH CHECK` branch predicate (S2, PR B1: 4 tables; PR B2: `MOVIMIENTO_INVENTARIO`)
`prisma/migrations/20260902120000_enable_rls/migration.sql` :473/:502/:527/:552/:579 creates the five policies `FOR ALL` with an empresa-only `WITH CHECK`; each `USING` already carries the branch disjunct
`COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = '' OR <branch> = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int`.

Decision: recreate each policy with `USING` **unchanged** and `WITH CHECK` = the existing empresa `EXISTS` **plus the same branch disjunct**. Tables and branch column: `INVENTARIO` → `SUCURSAL s.id`; `DETALLE_VENTA` → `VENTA v."sucursalId"`; `DETALLE_NOTA_CREDITO` → `NOTA_CREDITO nc."sucursalId"`; `DETALLE_COMPRA` → `COMPRA c."sucursalId"`.
`MOVIMIENTO_INVENTARIO` is handled in PR B2 (D4) because its policy also becomes per-command (SELECT + INSERT only) — no double churn of the same policy in two PRs.

Semantics: branch GUC empty = company-wide → any branch of the empresa remains writable (provisioning leaves it empty, `provision-empresa.ts:166,193`). Branch GUC pinned → INSERT/UPDATE/DELETE touching another branch's row is rejected by RLS with `42501`.

Why nothing breaks today (verified by both judges): `setTenantContext` always sets a numeric `ctx.sucursalId` (`tenant/infrastructure/tenant-runtime.ts:68-73`, `tenant/domain/tenant.ts:41-44`); all writers of the five tables are branch-pinned (`inventario-repository.ts:416,495,634,671,992,1078,1235`, `:500,676,996,1082,1239`, `venta-repository.ts:408,410`, `compra-repository.ts:380,384`, `devolucion-repository.ts:253`); widen windows are read-only and restore in `finally` (`widen-sucursal-guc.ts:21-32`); seeds and integration fixtures run privileged (`seed-cloud-bootstrap.ts:40-50`, `integration/setup/fixtures.ts`).
Guard: integration test — pinned context, foreign-branch INSERT and UPDATE rejected, own-branch INSERT and UPDATE succeed — plus the D2 assert.
Rollback: recreate the policies with the empresa-only `WITH CHECK`.

### D2 — new `verify-rls.ts` assertions (S2, S3)
Follow the existing shape (catalog query, typed row, `errores[]` joined then thrown, `tools/scripts/verify-rls.ts:284-376`). Assert **semantic tokens**, not the rendered expression (Postgres casts `current_setting('app.current_sucursal_id'::text, true)`):
- PR B1: for each of the four policies the `pg_get_expr(polwithcheck, polrelid)` text contains `current_sucursal_id`, the table's branch column, and the policy is permissive `FOR ALL` (`pg_policy.polpermissive`, `polcmd = '*'`); a second query proves the branch disjunct is inside `WITH CHECK` and not only `USING`.
- PR B1: trigger `usuario_login_flow_column_guard` exists on `"USUARIO"` — pg_trigger lookup copying `verifyV2r01IdentityControls` (`:68-140`). (Aligned with PR B1, per JD-B m3; the task list says B1.)
- PR B2: trigger `movimiento_inventario_appendonly` exists on `"MOVIMIENTO_INVENTARIO"`; `movinventario_select` / `movinventario_insert` policies exist and no `FOR ALL` policy remains on that table; the `audit_select` policy text contains `current_es_admin` together with the NULL-sucursal branch.

### D3 — `audit_select` NULL-sucursal rows (S4, PR B2)
Today `enable_rls:433-443` admits every `"sucursalId" IS NULL` row to any session of the empresa. New predicate:
```sql
USING (
  <empresa GUC> = "empresaId"
  AND (
    COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
    OR ("sucursalId" IS NOT NULL AND "sucursalId" = <branch int>)
    OR ("sucursalId" IS NULL AND current_setting('app.current_es_admin', true) = 'true')
  )
)
```
Visibility: company-wide context → all empresa rows; branch-pinned admin → own branch + company-level rows; branch-pinned non-admin → own branch only.
Reader check (corrected per JD-A m2 / JD-B m1): the export route is **admin-only** (`app/(app)/suscripcion/exportar-datos/route.ts:50-54`, `ROLES_ADMIN_ONLY`), so an admin session keeps the NULL rows via `es_admin='true'` — there is **no** export visibility loss. `consultar-auditoria.repository.ts:105-111,158-165` reads under a widen window; throttles (`categoria-repository.ts:319`, `producto-repository.ts:643`) read their own non-null branch rows (`registrar-evento.repository.ts:50-66`); `cliente-repository.ts:802` reads under a widen. No non-admin audit reader exists.
Recorded consequence: LOGIN/LOGOUT rows (always NULL-sucursal, `auth-service.ts:258`) become admin-or-company-wide only.
Guard: integration assertions for both real cases — branch-pinned non-admin cannot see NULL rows; branch-pinned admin still can.

### D4 — `MOVIMIENTO_INVENTARIO` append-only + per-command policies (S3, PR B2)
No application code updates or deletes the table; only the manual probe `scripts/stock-shape.probe.ts:268` does. All movement FKs are `ON DELETE RESTRICT` (`schema.prisma:752-756`); the integration harness truncates as superuser (`integration/setup/fixtures.ts:107-109`) and triggers do not fire on TRUNCATE.
Decision:
- policy `movinventario_isolation` (`FOR ALL`) replaced by `movinventario_select` (`FOR SELECT USING <today's USING>`) and `movinventario_insert` (`FOR INSERT WITH CHECK <empresa + branch disjunct of D1>`), so RLS itself denies UPDATE/DELETE;
- function `systemfact_movimiento_inventario_readonly()` raising `MOVIMIENTO_INVENTARIO_INMUTABLE … (op=%)` with `ERRCODE='P0001'`, body hardened with `SET search_path = ''` and schema-qualified names (matching the `20261219235000_trigger_search_path` hardening, not the older `20260918` body);
- statement-level `BEFORE UPDATE OR DELETE ON "MOVIMIENTO_INVENTARIO"` trigger `movimiento_inventario_appendonly` (template `20260918_define_audit_appendonly:13-29`);
- policy role preserved (`TO PUBLIC` or the explicit `TO systemfact_app` of the current policy) and asserted by `verify-rls`; update the stale docblock at `inventario/infrastructure/movimientos-repository.ts:9` that names `movinventario_isolation`;
- probe cleanup adapted: disable the trigger around its dev-only cleanup inside the same transaction — the probe connects as **superuser** via `DIRECT_URL` (`scripts/stock-shape.probe.ts:48-56`), and with `FORCE ROW LEVEL SECURITY` on the table (`20260902130000_force_rls:38`) mere ownership would not bypass RLS.
Guard: integration test — app-role `UPDATE` and `DELETE` on own-branch rows raise `MOVIMIENTO_INVENTARIO_INMUTABLE` and the rows are unchanged (mirror of `auditoria-listed-dedupe.integration.test.ts:169`); `INSERT` still works.
Note the TRUNCATE gap: the trigger does not fire on TRUNCATE; the runtime role cannot TRUNCATE, superuser tooling can.

### D5 — `is_bootstrap` transaction scope (S5, PR B3)
`20261210230000_suscripcion/migration.sql:299-319` sets `app.is_bootstrap='true'` with `is_local=true` and never restores it. Fix: capture the previous value and restore it after the SUSCRIPCION insert (`v_prev := current_setting('app.is_bootstrap', true); … set_config('app.is_bootstrap', COALESCE(v_prev, ''), true)`), so provisioning keeps its own flag (`provision-empresa.ts:166-168`) and every other caller reverts to `''`/unset. `''` is equivalent to unset for the `= 'true'` policy checks (both judges agree). Precedent: `20261122100000:76-82`.

### D6 — SECURITY DEFINER lookup for `is_login_flow` / `is_bootstrap` (S6, PR B3: decision only)
Proposed **defer**: the flags are set only server-side (`tenant/infrastructure/login-flow.ts:43`, provisioning, operator script, triggers) via `set_config(..., true)`; no production raw-SQL surface takes client input (savepoint names are static/validated, everything else parameterized); transaction-mode pooling keeps GUCs transaction-local. The threat needs an SQL-injection primitive. Record the deferral and its revisit trigger in `odd/tasks/security-audit-2026-12-13-fixes.md`; no code.

## Slice C — code

### D7 — empresaId-only reads (S7) — NO CHANGE
`venta-repository.ts:1136` (`leerFacturaParaImpresionEnTx`), `pago-repository.ts:135` (`leerReciboEnTx`), `:89` idempotency, `:203` pagos-by-factura: reads by unique key inside the empresa, fiscal documents are empresa property, docblocks already state the intent (`pago-repository.ts:123-126`). Record the decision in the audit file; no code.

### D8 — widen dedup (S8, PR C1) — narrowed per JD-B M3
Replace the read-widen windows: `venta-repository.ts:752-766`, `inventario-repository.ts:583-595`, `pago-repository.ts:86-99`, `compra-repository.ts:454-477`, `consultar-auditoria.repository.ts:105-111` — and `recibo.repository.ts:37-53`, the same EMPRESA-lock → widen → MAX → restore pattern (judge B m3): the EMPRESA lock stays inline, only the GUC window moves to `conSucursalAmpliadaEnTx` / `conSucursalFijadaEnTx` (`tenant/infrastructure/widen-sucursal-guc.ts:74,96`).
**Excluded on purpose**: `repo-sucursal.ts:39-53` (`liberarSucursalActivaEnTx` clears the GUC with no restore by design; `activarSucursalEnTx` pins the target for the rest of the transaction — relied on by `cambiarSucursalActiva.ts:105,121`, `gestion-usuarios.ts:371,439`, `estado-sucursal.ts:119,123`).
Constraints: restore stays in `finally`; the correlativo MAX read (`venta-repository.ts:752`) must restore before any write. Behaviour is equivalent but **not** claimed byte-identical: the helper rethrows the read error instead of the restore error on double failure (accepted). Proof: full unit suite + correlativo/stock integration tests.

### D9 — cancel vs return lock order (S9, PR C2) — KEEP the swap
The cycle is **not provable** (return never locks or references `VENTA`; its movement insert omits `ventaId`, `inventario-repository.ts:1239`). Both judges recommend keeping the swap: it removes the only VENTA-before-FACTURA inversion on a money path and aligns cancel with the documented global anchor `FACTURA → EMPRESA → INVENTARIO` (`crear-devolucion.ts:290-294`, JD-A-007).
Decision: in `cancelarVentaConfirmada` (`venta-service.ts:368`) take `leerFacturaVigenteDeVentaEnTx` (`:397`) before `cancelarVentaConfirmadaEnTx` (`:389`). A missing VIGENTE FACTURA short-circuits with the same `CONCURRENCIA_CONFLICTO` and **zero writes**; the zero-row lost-flip guard still aborts under rollback.
Also in the PR: fix the stale contradictory docblock `devolucion/infrastructure/devolucion-repository.ts:57-64` ("EMPRESA → INVENTARIO → FACTURA" → the real anchor). Add a two-transaction test using the `devolucion-concurrency.integration.test.ts:117-165` harness proving serialization without deadlock.

### D10 — admin page read order (S10, PR C5)
`app/(app)/administracion/page.tsx:87-98` fires `Promise.all` before `puedeVer` (`:98`). Decision: compute the gate first, skip the reads when denied. Accepted cost: one extra action round trip on authorized loads.

### D11 — `cancelar-compra` sucursal guard (S12, PR C3)
Add an explicit branch guard in `compra/application/cancelar-compra.ts:53-90` using the existing error code **`COMPRA_SUCURSAL_INVALIDA`** (`compra/domain/errors.ts:36`), before any state write. Its message is receipt-worded today ("solo puede recibirse en su propia sucursal", `:88-89`): reword it operation-neutral so it reads correctly for both receive and cancel, and update the tests that assert the exact text. `leerCompraEnTx` filters empresa only (`compra-repository.ts:265-291`) and RLS hides other branches today, so this is defence-in-depth: test it with a mocked repository or under a widened read.

### D12 — first ITBIS save lock (S13a, PR C3) — placement fixed per JD-A M4 / JD-B M1
Problem: `actual` is read at `gestion-configuracion.ts:82` before any lock, and the only unique is `(empresaId, clave, vigenciaInicio)` (`schema.prisma:794`) — there is no single-open-window constraint, so two concurrent first saves can both read `null`, serialize on a lock, and still insert two open windows at different `vigenciaInicio` (no P2002).
Decision: **acquire the EMPRESA row lock at the top of `guardarTasasItbis`, before `leerTasaItbisConfigEnTx` (`:82`)**, then run the existing `actual !== null` / first-save paths. Extract the lock into a shared tenant-infrastructure helper (do **not** import `bloquearEmpresaEnTx` from `devolucion/infrastructure/devolucion-repository.ts:64` — ADR-013 layering); the devolución path keeps its own behaviour on top of the shared helper.
Guard: two-transaction integration test with distinct timestamps — one winner, one typed `TEN_CONCURRENCIA_CONFLICTO` (or the existing conflict code), exactly one open window.

### D13 — `ULTIMA_ACTIVA` count (S13b, PR C3) — EMPRESA `FOR NO KEY UPDATE`, no SUCURSAL-set lock (JD-A M1-R2, JD-B M1)
Problem: only the target SUCURSAL row is locked (`sucursal-gestion-repository.ts:232-237`), the count is unlocked (`:242-247`), so two concurrent deactivations of the last two active branches both pass `ULTIMA_ACTIVA` (`estado-sucursal.ts:138`).
A SUCURSAL-set `FOR UPDATE` is **rejected**: it deadlocks with `moverUsuarioDeSucursal` (holds `FOR SHARE` on the destination branch, `repo-sucursal.ts:65-78` via `gestion-usuarios.ts:467-474`, then its audit insert needs `FOR KEY SHARE` on another branch row, `usuario-gestion-repository.ts:162-176`; existing race test `integration/sucursal-activar.integration.test.ts:610-650` exercises exactly this). An EMPRESA `FOR UPDATE` is **also rejected**: it conflicts with FK `FOR KEY SHARE` from the deactivation's own audit insert (`estado-sucursal.ts:200-206`, `MOVIMIENTO_AUDITORIA.empresaId` FK `schema.prisma:830`).
Decision: at the **top of `cambiarEstadoSucursal`** (`estado-sucursal.ts:132`) take the EMPRESA row lock with **`FOR NO KEY UPDATE`** (new shared tenant-infrastructure helper), before the existing target SUCURSAL `FOR UPDATE`. Lock matrix: `FOR NO KEY UPDATE` conflicts with itself and with the cobro/confirm `FOR UPDATE` (`recibo.repository.ts:37`, `venta-repository.ts:751`) → concurrent deactivations serialize and a concurrent cobro/confirm waits behind us; it is **compatible** with `FOR KEY SHARE` requests (`MOVIMIENTO_AUDITORIA`, `PAGO`, `USUARIO` FKs) → no cycle with the audit insert and no blocking of FK references. No SUCURSAL-set lock at all.
Guard: two-transaction tests — (a) concurrent deactivation of the last two active branches → one success, one `TEN_SUCURSAL_ULTIMA_ACTIVA`; (b) deactivation vs `moverUsuarioDeSucursal`; (c) deactivation vs `cambiarSucursalActiva`; plus the existing `sucursal-activar.integration.test.ts` race must stay green.

### D14 — verifier advisories (S18, PR C3) — corrected per JD-A M2 / JD-B M2
(a) `ROL` is a **global catalog** (`schema.prisma:303-312`, `rol_global_read` `USING (true)` at `enable_rls:137-140`) with no `empresaId`; `reemplazarRolesEnTx` (`usuario-gestion-repository.ts:147-158`) receives `empresaId` and ignores it. Decision: in `reemplazarRolesEnTx` verify that the target `usuarioId` belongs to `empresaId` (the real tenant pin) and that every `rolId` exists **and is `activo`** in the global `ROL` catalog, rejecting unknown/inactive ids; RLS `usuariorol_isolation` stays the backstop.
(b) `dashboard-repository.ts` `estadoInventarioEnTx` (`:128-158`): add `AND p."empresaId" = s."empresaId"` to the `PRODUCTO` join.

### D15 — logout origin check (S14, PR C4)
`actions.logout.ts:10-14` / `auth-service.ts:570-579` clear the session without an explicit origin check. Decision: in the logout action compare the `Origin` header (fallback `Referer`) host with the request host; **absent headers are allowed** (matching Next's built-in Server Action check, `next/dist/server/app-render/action-handler.js:423-446`, `!originHost`), **literal `Origin: null` is rejected** (Next compares `'null'` to the host and aborts); a present, mismatching origin performs no state change and redirects to `/login`. Tests: same-origin allows, cross-origin blocked, both-absent allows, `Origin: null` blocked.

### D16 — `/login` ↔ `/dashboard` loop for inactive-but-authenticated users (S16, PR C4) — mechanism fixed (JD-A M3 / JD-B B1)
Problem: `(app)/layout.tsx:30-33` is a Server Component (`cookies()` read-only; `lib/supabase/client.ts:43-55` swallows `setAll`), so `signOut()` there cannot clear the session cookies and the proxy still bounces `/login` → `/dashboard`. `logout()` also resolves an *active* mapped user, so an inactive user signs out with no LOGOUT audit row (`auth-service.ts:566-570`).
Decision:
1. tenant resolution returns a **three-way** result: active context, "authenticated but inactive mapped user" (carrying `empresaId`/`usuarioId`), and "authenticated but unresolvable" (Auth session with no mapped `USUARIO`, or `authUserId` NULL — `tenant-runtime.ts:97-100,146-157`); no-session stays `null`;
2. the `(app)` layout redirects (document navigation) for **both** authenticated-not-active states to one GET route handler at `/sesion-invalida` (`app/src/app/sesion-invalida/route.ts`) — a **protected** path, never added to `PUBLIC_PATHS` and not under `/login` (an authenticated session reaches a protected path through the proxy passthrough at `proxy.ts:126`, and the public-path bounce at `:117-124` cannot fire). The handler first re-resolves and **only acts when the resolution is inactive or unresolvable** (an active user visiting the URL is redirected to `/dashboard` without signing out — no GET logout-CSRF); it performs the sign-out, writes the clearing `sb-*` cookies **even if `signOut()` throws**, sets `Cache-Control: no-store`, records the LOGOUT audit event for the inactive-mapped user through the existing audit path (the unresolvable case has no mapped user → no audit row), and redirects to `/login` in one hop;
3. the proxy keeps the existing authenticated-on-`/login` → `/dashboard` bounce for active users unchanged.
Guard: Playwright journey — no `/login` ↔ `/dashboard` loop and a landing on `/login` (a) for an inactive mapped user and (b) for an Auth session with no mapped `USUARIO`; the LOGOUT audit row asserted for (a) and absent for (b); `e2e/aceptacion-gate.spec.ts` must pass (AGENTS.md rule for login/gate changes).

### D17 — proxy matcher image suffix (S17, PR C4) — DROP, rationale corrected (JD-A m1 / JD-B #6)
`x-sf-path` is deleted at `proxy.ts:56-57` and read by `(app)/layout.tsx:59` (terms gate), but requests matching the image-suffix exclusion (`proxy.ts:144`) never reach a protected app route or that layout. Dropping the item leaves no gap; recorded in the audit file.

### D18 — `ajustar-inventario` rounding (S15a, PR C5)
`ajustar-inventario.ts:94` validates `delta.abs().toFixed(3)`, rounding a 4-decimal delta into a valid one. Decision: reject when `delta.abs()` has more than 3 decimal places (Decimal `toDecimalPlaces(3)` inequality) and use the Decimal value as-is. Unit tests: exact 3 decimals accepted; `0.0005` and `1e-4` rejected.

### D19 — DGII `rellenarAlnum` width (S15b, PR C5)
`reportes/domain/dgii/formato.ts:82-88` measures and pads by UTF-16 length. Decision: measure UTF-8 bytes (`new TextEncoder().encode(s).length`, pure, available in Node — the worker confirms it exists in the domain Jest environment) and pad with spaces to `longitud` bytes; keep the over-length rejection. Unit tests: multi-byte characters across the width boundary, padding count, byte-overflow rejection.

## Sequencing and risk

| PR | Content | Risk | Notes |
|---|---|---|---|
| B1 | D1 (4 tables) + D2 asserts (4 policies, `usuario_login_flow_column_guard`) | high (security, migration) | migration own commit, `rls:verify` + drift gate |
| B2 | D3 + D4 + D1 (`MOVIMIENTO_INVENTARIO` per-command) + D2 asserts | high (security, migration) | migration own commit |
| B3 | D5 + D6 decision recorded | high (security, migration) | migration own commit |
| C5 | D10, D18, D19 | low | inline |
| C3 | D11, D12, D13, D14 | medium (correctness, no schema) | two-tx tests |
| C1 | D8 (read-widen windows only) | medium (hot paths) | |
| C4 | D15, D16, D17 drop | medium (auth/edge) | `aceptacion-gate.spec.ts` + new journey |
| C2 | D9 (kept) | medium-high (money path) | two-tx test + docblock fix |

## Questions for the judges (round 2)

1. D1/D4 split: four tables in B1, `MOVIMIENTO_INVENTARIO` per-command in B2 — acceptable, or should one PR carry all five?
2. D13: lock the empresa's SUCURSAL rows `ORDER BY id FOR UPDATE` and no EMPRESA lock — is the `KEY SHARE` interaction with a concurrent cobro acceptable, and is the ordering enough to kill the last-active race?
3. D12: EMPRESA lock at the top of `guardarTasasItbis` with a shared helper — does that close the race with no new cycle?
4. D16: the GET route handler reached from the layout redirect, proxy lets it through for inactive sessions — complete, or does a detail break the acceptance gate?
5. D14a: `usuarioId` belongs to empresa + `rolId` exists & activo — correct bound?
6. D15: absent-or-`null` origin allowed — matches Next's built-in check?
