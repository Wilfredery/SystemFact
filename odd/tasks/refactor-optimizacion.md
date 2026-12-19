# Refactor + optimization arc (audit first, no code changes)

Owner-approved 2026-12-19. Audit is a CRITICAL HIGH-RISK step: two independent passes. Pass 1 = code reading (done). Pass 2 = measured verification (Docker Postgres EXPLAIN, bundle analysis, Playwright, tsc/eslint). Read-only: no source edits, no commits of source.

## Specs
- S1: "do the audit twice to make sure in each steps" (owner, verbatim: "when u do the audit be careful this step its a critical high risk one so try to do an excellent audit maybe run it twice to make sure in each steps")
- S2: Only measurable items become work. No number, no change.
- S3: Fiscal math, NCF, stock/inventory movement, money/balance rules, credit gate = DO-NOT-TOUCH without review (Judgment Day before any change).
- S4: Owner tools available: playwright-mcp and docker ("if u want to do a deep check"). Never touch production data.
- S5: One PR per item, strictly in sequence; migrations in their own commit.

## Tasks
- T1 Pass 1 audit (3 explorers: data, frontend, structure) - done
- TPass 2 verification: DB (docker EXPLAIN D1-D4, D8)
- TPass 2 verification: frontend (bundle F4/F5, Playwright F1-F3 at 1093x600, 1366x768, 1920x1080)
- TPass 2 verification: structure (tsc/eslint/knip, re-check S1-S10)
- TConsolidate ranked, measured backlog; owner picks order

## Pass 1 findings (unverified estimates)
Data: D1 PAGO no index (empresaId,facturaId); D2 NOTA_CREDITO/DEBITO facturaOriginalId; D3 MovimientoInventario sort (fecha,id); D4 CLIENTE order by nombre; D8 DETALLE_VENTA/COMPRA productoId. D5 KPI JS reduce (DO-NOT-TOUCH), D6 NCF lock loop (DNT), D7 stock lock loop (DNT), D9 deliberate (rentabilidad/operacional un-paged reads).
Frontend: F1 six screens fetch after hydration (CxC board mount-only is a deliberate design D-4); F2 layout serial awaits; F3 dashboard serial awaits; F4 zod in client bundle; F5 date-fns-tz in client (compra); F6 useless "use client" (table, label, error-panel); F7 monolithic screens.
Structure: S1 tieneRolPermitidoEnTx x8 (authz, med); S2 http/shared helpers x14; S3 oversized files (inventario-repository 1293, saldo-cxc 1024, CxcBoardScreen 983); S4 paddle webhook uses prisma directly; S5 auth actions without withTenantTransaction (likely sanctioned); S6 DIAS_MORA_BLOQUEO_CREDITO=30 hardcoded (owner decision); S7 dead export TIPO_RETENCION_ISR_POR_DEFECTO; S8 reportes format es-DO vs shared en-US; S9 lib->domain PAGINA_MAXIMA; S10 eslint-disable 5 prod.

## Consolidated measured backlog (pass 1 + pass 2, 2026-12-19)
Ranked. M = measured in pass 2. Each item = one PR, in order (S5).
1. B1 DONE v0.84.4 (measured: /venta 183->94 KB gz, cxc-board 181->92 KB; lazy zod at submit + zod-free transport-errors.ts) (M, F4) zod out of client bundles: move error constants (VALIDATION_ERROR/CONEXION_FALLIDA/mensajeTransporte) from cobros/http/validations.ts to a zod-free file. zod = ~89 KB gz in first load of /venta (183 KB), /cobros, /cobros/cxc-board (181 KB), /cobros/factura, /cobros/estado-cuenta (~50% each). Risk low.
2. B2 DONE-pending-deploy v0.84.5 (migration `20261219193500_indices_acceso`, rama `perf/b2-indices-acceso`; `prisma migrate diff --exit-code` contra una base scratch Postgres 17.6 creada desde todas las migraciones no reporta drift para los cinco índices) (M, D3/D4/D8/D1) additive indexes, migration in its own commit: MOVIMIENTO_INVENTARIO(fecha,id) 33x-281x; CLIENTE(empresaId,nombre,id) 6x-91x; DETALLE_VENTA(productoId) 2.6-4.4x and DETALLE_COMPRA(productoId) 2.9-7.9x; PAGO(empresaId,facturaId) up to 23x for per-invoice history ONLY (does not speed the canonical saldo query). Counts stay full scans. Risk low (write cost of the new indexes not measured).
3. B3 DONE v0.84.6 (timing not measured; concurrency tests) (code-only, F2/F3) run independent awaits together in (app)/layout.tsx:37/44 and dashboard/page.tsx:27/33. Timing NOT measured (no auth stack). Risk low.
4. B4 DROPPED (date-fns-tz is imported by ~10 client-reachable files incl. shared/ui/format/date.ts used by CxpPanel; removing it from CompraFormulario alone saves nothing; AGENTS.md prescribes the lib). Original: (M, F5) date-fns-tz out of CompraFormulario hoyIso (8 KB gz; shared/ui/format/date.ts also pulls it on 13 routes). Low value.
5. B5 DONE v0.84.9 (single impl tenant/infrastructure/roles-usuario.ts, 8 repos re-export; unit 344 suites/4274 tests and 9 integration suites/137 tests identical before and after on Docker Postgres). Original: (S1, authz) consolidate 8 copies of tieneRolPermitidoEnTx (6 byte-identical, 2 whitespace-only diffs) to tenant/infrastructure/roles.ts; first run the 9 integration suites on Docker Postgres (unrun). Risk med.
6. B6 PARTIAL DONE v0.84.8 (ROLES_ADMIN_ONLY single pure definition tenant/domain/grupos-de-roles.ts; resolverCtx left per module on purpose: 4 lines each, per-module test mocks; lesson: importing tenant/http/shared into pure modules loads the supabase client + env validation). Original: (S2) consolidate resolverCtx x6 and ROLES_ADMIN_ONLY x4; keep error() per module (19 copies total). Risk low-med.
7. B7 DONE v0.84.10 for the fiscal symbols after Judgment Day (2 blind judges, SAFE x6; esRangoAgotado, TIPO_RETENCION_ISR_POR_DEFECTO, leerFacturaDeVentaConfirmadaEnTx deleted; ESTADOS_COMPRA_606, DIAS_VENTANA_PROXIMAS_A_VENCER un-exported). Earlier: PARTIAL DONE v0.84.7 (deleted ALL_GUARDADO_ERROR_CODES, esProductoExento; un-exported messageForVentaGuardado, resolverEstadoProducto, resumenAPagina). SKIPPED on purpose: esRangoAgotado (NCF), TIPO_RETENCION_ISR_POR_DEFECTO + ESTADOS_COMPRA_606 (DGII), leerFacturaDeVentaConfirmadaEnTx (confirmar-venta), DIAS_VENTANA_PROXIMAS_A_VENCER (saldo-cxc) = need Judgment Day batch; src/lib/utils.ts kept (shadcn alias in components.json). Original: (S7/knip) delete 5 dead symbols (TIPO_RETENCION_ISR_POR_DEFECTO, leerFacturaDeVentaConfirmadaEnTx, esRangoAgotado, esProductoExento, ALL_GUARDADO_ERROR_CODES), un-export 5, delete src/lib/utils.ts. Keep suscripciones/ui cluster (parked for Paddle arc). Risk low.
8. B8 DONE v0.84.14 for CxcBoardScreen (982 -> 393 lines, verbatim move to ui/cxc-board/, 234 tests identical); inventario-repository and saldo-cxc.repository intentionally NOT split (money/stock, no measured benefit). Original: (S3) split oversized files; CxcBoardScreen (982) first (low risk); inventario-repository (1292) and saldo-cxc.repository (1023) are DO-NOT-TOUCH without Judgment Day.
9. B9 DONE v0.84.13 (4 lint warnings fixed, 7 -> 3; F6 "use client" removal SKIPPED on purpose: zero runtime gain, error-panel attaches onClick; S9 PAGINA_MAXIMA left). Original: (F6, S9, S10) housekeeping: drop useless "use client" (table, label, error-panel); PAGINA_MAXIMA placement; stale eslint-disable in csv-writer.ts:80.
Refuted / no change: D2 NC/ND index (planner never uses it, single-tenant seed; re-evaluate multi-tenant), S4 paddle webhook (sanctioned, billing-feature A3), S5 auth actions (ADR-020), S6 DIAS_MORA=30 (owner decided), S8 es-DO formats (deliberate), D9 un-paged reports (deliberate).
DO-NOT-TOUCH without Judgment Day: D5 (KPI JS reduce), D6 (NCF lock loop), D7 (stock lock loop), S6, fiscal/NCF/stock/money files from pass 1.
DONE v0.84.12: CI drift gate (pnpm check:schema-drift, allowlist = 2 PRODUCTO defaults). NEW (Judgment Day, 2026-12-19): 3 billing indexes declared in schema without migration -> migration 20261219223000_indices_facturacion (v0.84.11); NO CI drift gate exists in .github (follow-up). B8: CxcBoardScreen split NOT done (worker died twice on network; low value, kept as optional). B9 housekeeping optional.
Unverified: F1 post-hydration fetch, F2/F3 timings (need local Supabase auth), integration suites for B5, multi-tenant selectivity for D1/D2.

## Log
L1 (owner 2026-12-19): "I'd like to do a refactory, optimization with recent good practice of course... FOcus about optimization and refactory codes"
L2 (owner): "when u do the audit be careful this step its a critical high risk one so try to do an excellent audit maybe run it twice to make sure in each steps, ok?"
L3 (owner): "Just in case remember that I have playwright-mcp and docker if u want to do a deep check, ok?"
L4 (2026-12-19): B2 implemented on branch `perf/b2-indices-acceso` (commits: migration+schema, then release bump 0.84.5) — NOT pushed, NOT applied to production. D2 REFUTED stays out. Pending: PR, CI, merge, deploy approval, then `app/tools/scripts/supabase-prod-migrate.ps1`.
