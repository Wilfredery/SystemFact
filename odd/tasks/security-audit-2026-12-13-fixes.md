# SystemFact audit run-4 — TO-FIX LIST (2026-12-13, commit 649ddd8)
Source-only audit (no code executed). 29 hunters + 5 independent verifiers. Core protections held: no cross-tenant leak, no SQL injection, all write actions authorized server-side + RLS second wall.
Owner decisions applied: DANADO no second debit; credit terms admin-only (sales roles see yes/no); keep refunds on cancel; margenPorcentaje admin-only; hide saldo from Despachador; block confirm for inactive client; block ITBIS rate removal while products use it; Supabase signups closed; prod-smoke environment restricted; Paddle deferred.
Rule: one PR at a time (AGENTS.md). Suggested order below. Each item: file:line, fix, test.

## PR-1 Fiscal filing (medium) — DGII TXT parts > 1 unreachable
- reportes/ui/fiscal-panel.tsx:157-184, ui/url.ts:115-133: pass `cantidadArchivos` to PanelDgiiTxt, render one `construirHrefExportarTxt(seleccion, n)` link per part; fix copy.
- Test: component test with cantidadArchivos=3 renders parte=1,2,3.

## PR-2 Stock and money (medium, confirmed)
- A. DANADO return debits stock twice: inventario-repository.ts ~1212-1220 `registrarDevolucionEnTx`: SALIDA_MERMA delta=0 (zero-net movement, no shortage/ceiling check); crear-devolucion.ts ~379-382 preflight leaves stock unchanged for DANADO. Update cancelar-vs-devolucion.integration.test.ts:254-262 (86->90, 92->96), add sold-out DANADO case, update devolucion README.
- B. Cancel reverses cash refunds: cobros/infrastructure/pago-repository.ts:188-201 add `tipo: COBRO` to updateMany and findMany. Also check reportes/infrastructure/operacional-repository.ts:331. Test: sale with COBRO + REEMBOLSO, cancel: REEMBOLSO stays APLICADO, caja Devoluciones unchanged.

## PR-3 Role exposure (sales roles) (medium/low, confirmed)
- cliente/http/shared.ts:62-74 `toDto(c, verCredito)`; actions.lectura.ts:58,88 compute verCredito with ROLES_GESTION_CREDITO; keep creditoHabilitado only. Update actions.test.ts:255,275-277.
- Credit gate relay: venta/application/confirmar-venta.ts ~160-173, ~394-399 and cobros credit-port.ts: non-cobros roles get generic rejection code and no plazoCreditoDias.
- inventario valorInventario: inventario/http/actions.lectura.ts + consultar-inventario.ts:46 null for non-Administrador; InventarioScreen.tsx:174-178 hide KPI.
- producto margenPorcentaje: producto-consulta-projection.ts:60-61, obtener-producto.ts:80 null unless ROLES_GESTION_PRODUCTOS.
- factura print saldo: venta/application/consultar-factura-impresion.ts:106-108 saldo null unless ROLES_COBROS.
- Also check caja/ui/CajaScreen.tsx:290-295 (costoVendido, margenBruto) role gate (ROLES_VER_CAJA is Administrador-only, probably fine).

## PR-4 Races on deactivation and edit (needs two-transaction tests; one work item)
- cliente: lock CLIENTE FOR UPDATE before tieneVentasNoCanceladas (desactivar-cliente.ts, cliente-repository.ts:325,403; pattern of bloquearClienteParaAnonimizarEnTx).
- producto: FOR UPDATE on PRODUCTO before probe (desactivar-producto.ts:56; producto-repository.ts:403,415); FOR SHARE in venta-repository.ts:204.
- proveedor: FOR UPDATE on PROVEEDOR before count (desactivar-proveedor.ts:61); FOR SHARE in compra-repository.ts:206-215 / crear-compra.ts:80; confirmar-compra.ts:119-124 reject inactive supplier.
- producto edit-after-deactivate (confirmed): producto-repository.ts:357 add `activo: true`; :401-402 bump version on deactivate.
- venta confirm: venta-repository.ts:653-672 select `activo`; confirmar-venta.ts:245 return CLIENTE_INACTIVO before NCF consume.
- Tests: two-tx integration per case; unit for confirm with inactive client/supplier.

## PR-5 CI and release (medium/low)
- ci.yml:372-385 ci-gate: require `success` for each needed job; skips allowed only for commits/version-bump on push. (Master protection requires only "CI gate", 0 reviews, so this is a real gap.)
- ci.yml version-bump: run guard copy from base ref; do not exempt the guard itself.
- prod-smoke.yml / prod-demo.yml: add job-level `if: github.ref == 'refs/heads/master'`; origin assertion for PROD_BASE_URL/DEMO_BASE_URL in playwright prod configs; remove dead playwright-report upload (prod-smoke.yml:109).
- csp-report: route.ts:92 / csp-report.ts:45-63 parse first, charge one token per emitted report.
- Pin `npx supabase@3.0.0` (integrity), use env var for github.base_ref in ci.yml.

## PR-6 Login rate limit (medium, depends on Vercel header behaviour)
- login-throttle.ts / login-attempt-repository.ts: add username-only ceiling; correct docblock login-throttle.ts:107-110. Test: N failures from N distinct ips refuse attempt N+1.
- Hardening: auth-identity.ts enlazarAuthSub require provenance (operator-set marker) before first-login bind; keep hosted signups disabled.

## PR-7 Small fixes (low)
- Global margin stuck: tenant/infrastructure/administracion-config-repository.ts:230-236 write reader must ignore closed rows (or SET path closes with activa=false); test set,change,clear,set.
- ITBIS rate removal while products use it: block with message "N products still use rate X" (gestion-configuracion.ts, leerTasasItbisEnUsoEnTx).
- CSV control chars: csv-writer.ts:95 strip leading [\x00-\x20\x7F﻿] before lead check; tests.
- CSV export span cap (<=366 days, require desde/hasta) in exportar-operativos.ts / exportar.ts.
- categoria listar audit throttle 60s (listar-categorias.ts:56), reuse producto window.
- Pagination: cap `page`; auditoria `texto` max 100 chars.

## Hardening (not bugs yet)

> STATUS 2026-12-14 after PR-10 (ad67d0b, v0.73.10): SHIPPED from this list —
> reemplazarRolesEnTx deleteMany empresaId pin; fiscal 607 JOIN FACTURA/CLIENTE pins x5;
> dashboard topVendedoresEnTx PRODUCTO pin; cliente-repository fabricated esAdmin (now derived
> fail-closed from real roles). Verifier advisories added to the remaining list: (a)
> reemplazarRolesEnTx createMany still unpinned (unreachable via its sole caller; RLS
> usuariorol_isolation WITH CHECK backstops it); (b) estadoInventarioEnTx
> (dashboard-repository.ts:135) joins PRODUCTO without empresaId (pre-existing, adjacent).
RLS WITH CHECK on INVENTARIO/DETALLE_VENTA/DETALLE_NOTA_CREDITO/DETALLE_COMPRA/MOVIMIENTO_INVENTARIO binds empresa only (enable_rls.sql:460,489,514,539,565): add sucursal predicate + assert in verify-rls.ts; MOVIMIENTO_INVENTARIO no DB append-only guard; verify-rls.ts does not assert usuario_login_flow_column_guard; suscripcion trigger sets is_bootstrap for whole tx (migration 20261210230000:307); audit_select admits NULL-sucursal rows (enable_rls.sql:433); is_login_flow/is_bootstrap are plain GUC flags (consider SECURITY DEFINER lookup); tieneRolPermitidoEnTx copied in 8 modules; reads that filter empresa only and rely on RLS for branch (venta-repository.ts:1120, pago-repository.ts:130); fiscal 607 JOIN FACTURA and dashboard PRODUCTO join lack empresaId pin; cliente-repository.ts:688 fabricates esAdmin; reemplazarRolesEnTx deleteMany without empresaId; widen helper restores ctx.sucursalId and has 3 inline copies (venta-repository.ts:739-749); cancel vs return deadlock lock order (take FACTURA before VENTA flip); listarSucursales* actions lack action-level gate; admin page reads before puedeVer; estado-cuenta page ignores clienteId; cancelar-compra lacks sucursal guard (RLS covers); first ITBIS save no lock; ULTIMA_ACTIVA count unlocked; logout no explicit origin check; ajustar-inventario toFixed(3) rounding for non-HTTP callers; DGII rellenarAlnum UTF-16 vs UTF-8 width; inactive-but-authenticated user redirect loop /login<->/dashboard (proxy.ts:92, layout.tsx:29); proxy matcher image suffix: delete x-sf-path before matcher skip (optional).
Postgres role `postgres` has rolbypassrls=true in prod (Supabase-managed; runtime uses systemfact_app so low); FORCE RLS missing only on _prisma_migrations and LOGIN_INTENTO (by design).

### Hardening slices B + C — disposition (2026-12-23)

> Source: `odd/tasks/hardening-slices-bc.md` + `odd/tasks/hardening-slices-bc-design.md` (round 3,
> Judgment Day dual blind review, 2 fix rounds). Slices already shipped: **B1 v0.87.7**
> (migration 20261223120000_rls_withcheck_sucursal — branch predicate in WITH CHECK of the four
> isolation policies + verify-rls asserts, PR #471) and **B2 v0.87.8**
> (migration 20261223130000_audit_select_and_movinventario_appendonly — audit_select NULL-sucursal
> admin gate + MOVIMIENTO_INVENTARIO per-command policies + append-only trigger, PR #472).

- **S5 FIXED (slice B3, this PR)**: migration `20261223140000_suscripcion_bootstrap_scope` —
  `systemfact_suscripcion_empresa_insert()` now captures the caller's `app.is_bootstrap`, sets
  'true' only around its SUSCRIPCION insert and restores `COALESCE(v_prev, '')`; provisioning keeps
  its own flag, every other transaction reverts to non-bootstrap. Trigger definition untouched.
  Guard: `suscripcion-bootstrap-scope.integration.test.ts` (real DB, RED→GREEN).
- **S6 DEFERRED (design D6)**: replacing the plain `app.is_login_flow`/`app.is_bootstrap` GUC flags
  with a SECURITY DEFINER lookup is deferred. Rationale: the flags are set only server-side
  (`tenant/infrastructure/login-flow.ts`, provisioning, operator script, triggers) via
  `set_config(..., true)`; no production raw-SQL surface takes client input (savepoint names are
  static/validated, everything else parameterized); transaction-mode pooling keeps the GUCs
  transaction-local. The threat needs an SQL-injection primitive that does not exist today.
  **Revisit trigger: any future raw-SQL surface that takes client input** (string-concatenated SQL
  reachable from an action/route/worker) — then the lookup function replaces the flags before that
  surface ships.
- **S7 DECIDED — empresa-wide by design (design D7), no code**: `venta-repository.ts`
  `leerFacturaParaImpresionEnTx` and `pago-repository.ts` `leerReciboEnTx` / idempotency read /
  pagos-by-factura filter by `empresaId` only and read by unique key inside the empresa; fiscal
  documents are an empresa property (printing/collection may legitimately cross branches) and the
  docblocks already declare the intent. RLS stays the branch wall for everything else.
- **S17 DROPPED (design D17)**: the proxy matcher image-suffix item is dropped — image-suffix
  requests never reach a protected app route or the `(app)` layout that reads `x-sf-path`, so
  deleting the header before the matcher skip would guard an unreachable path (the JD round-1
  review showed the original premise false; re-verified at implementation time).
- Remaining slice C items (C1–C5, close-out) are tracked in `odd/tasks/hardening-slices-bc.md`.

- STATUS 2026-12-23: All hardening slices B and C shipped — B1 (v0.87.7), B2 (v0.87.8), B3 (v0.87.9), C5 (v0.87.10), C3 (v0.87.11), C1 (v0.87.12), C4 (v0.87.13), C2 (v0.87.14); details and commits in odd/tasks/hardening-slices-bc.md Log L1-L20. Production deploy of the three migrations (20261223120000, 20261223130000, 20261223140000) waits for the owner privileged launcher.

## Owner open items
- RESOLVED 2026-12-14 (owner decision): pending legal terms not enforced by write Server Actions → **ACCEPT RISK** (documented limitation, auth/README.md:218-220); the login acceptance gate still applies; revisit before the first sale.
- RESOLVED 2026-12-14 (PR-9): Admin of branch A can move a branch-B user then edit them (approved spec) — misleading comment in tenant/http/shared.ts corrected to "move first, then edit".
- RESOLVED 2026-12-14: Supabase hosted signups stay disabled (standing). Vercel header overwrite **CONFIRMED** from the provider's official docs (vercel.com/docs/headers/request-headers): "we currently overwrite the `X-Forwarded-For` header and do not forward external IPs. This restriction is in place to prevent IP spoofing" — the edge replaces client-sent x-real-ip/x-forwarded-for, so the login throttle's IP source cannot be forged by the visitor.

## Deferred (owner): Paddle

> LOG 2026-12-14 (owner, via SYSTEMFACT-PENDING-RESUME): deferred items 1 (Paddle bugs) and 2
> (subscription page UI) are SAVED FOR A FUTURE VERSION, together with the other deferred items
> (3 enlazarAuthSub provenance hardening, 4 general hardening list, 5 owner open items). Work on
> 3-5 resumed in odd/tasks/pending-audit-items.md; 1-2 stay parked until the owner reopens them
> (they touch money, so 1 starts with a design + Judgment Day before any code).
- src/proxy.ts PUBLIC_PATHS lacks /api/webhooks/paddle (webhook 307 to /login).
- suscripciones/application/registrar-evento-paddle.ts:53-113 returns {ok:false} instead of throwing: partial commit leaves no open subscription; validate ends_at/canceled_at with Date.parse in mapeo-paddle.ts.
- Subscription page: keep visible, show payment actions disabled with clear "not available in this version" wording (separate PR).

> LOG 2026-12-16 (owner, after the UI identity arc shipped v0.83.2): CONFIRMED — the Paddle arc stays parked for a FUTURE VERSION upgrade (owner: "Leave the paddle things for a future version upgrade in the log"). Scope when reopened, unchanged: (1) proxy webhook exemption beside CSP_REPORT_PATH, (2) registrar-evento-paddle ledger write path + ends_at/canceled_at validation in mapeo-paddle.ts, (3) identity binding of custom_data.empresaCodigo to the purchaser, plus the suscripcion_select RLS is_bootstrap escape from run-5. Judgment Day on the design BEFORE any code. Until then the subscription page stays fully hidden (S1, ui-identity-arc.md) and no billing path is reachable.
> LOG 2026-12-15 (security-audit run-5, owner): Paddle items stay parked for future features together with the
> items above. Run-5 confirmed and added these Paddle-arc findings (full detail: run-5 FINAL-REPORT.md):
> (a) the two bullets above re-confirmed by independent second check (X-0287ad4f4c proxy exemption;
> registrar-evento-paddle swallow = F-b78380b827); (b) NEW: suscripcion_select RLS policy lacks the
> is_bootstrap escape its sibling policies have (migration 20261210230000:131-137) — the webhook tx reads
> zero rows, the INSERT hits SUSCRIPCION_abierta_por_empresa_key, event is committed as delivered and every
> replay returns 'duplicado' (X-fef7476ba4 + F-b78380b827, one defect); (c) NEW, HIGH conditional:
> webhook trusts custom_data.empresaCodigo as tenant identity with no binding to the Paddle
> customer/subscription (mapeo-paddle.ts:51, registrar-evento-paddle.ts:39-45, F-2452c69621) — the deciding
> fact (whether a buyer can steer custom_data on the shared checkout deep link) lives in Paddle's checkout;
> when the Paddle arc reopens, its design must bind the webhook to the purchaser, and it goes through
> Judgment Day BEFORE any code (money).
> Operator-facts verified 2026-12-15: production Vercel DATABASE_URL/DIRECT_URL carry NO sslmode and NO
> uselibpqcompat params (verified from a pulled production env, secrets masked) — today's production TLS is
> the pinned-CA ssl object; the fail-closed guard + deprecating fix-cloud-ssl.ps1 is still required so it
> stays that way. Hosted Supabase /auth/v1/settings reports disable_signup=false — SIGNUPS ARE ENABLED on
> the hosted project (contradicts the earlier "owner reports signups closed" note; dashboard fix needed:
> disable signup, one click; confirmations state still unverified). GitHub fork-PR Actions approval:
> owner confirmed ON 2026-12-15 (candidate closed).

## NOT REVIEWED (coverage gaps)
Operator scripts that use the production credential: app/tools/scripts/supabase-prod-migrate.ps1, seed-cloud-bootstrap*.ts/.ps1, seed-e2e-automation-prod.ps1, set-prod-app-role.ts, provision-empresa.ts credential handling; .github/ci/provision-local-e2e.sh and e2e-fixture.sql. Not executed anywhere: all findings are source-derived; no integration/E2E run. Hosted settings unobserved: Vercel header/firewall behaviour, Supabase auth settings (owner reports signups closed).

## Fast-audit items closed or folded in
cancel reverses REEMBOLSO (PR-2), DANADO (PR-2), DGII parts (PR-1), cliente/producto deactivation races (PR-4), categoria audit (PR-7), non-admin cancel wrong error code DESCUENTO_NO_AUTORIZADO (venta-service.ts cancelarVenta: add role-specific code), pago history take:100 truncation (pago-repository.ts:253), plazo aria-describedby (ClienteFormulario.tsx:269), login audit failure after good password (actions.login.ts), 2 lint warnings (venta-ui.spec.tsx:142, check-version-bump.mjs:140), repeat identical return rejected (documented as intended; needs idempotency key only if owner wants).
