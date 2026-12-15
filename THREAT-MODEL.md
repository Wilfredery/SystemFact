# Threat model: SystemFact
<!-- threat-model-format: 1 -->

## System
SystemFact is a multi-tenant invoicing ERP shipped as one Next.js 16 App Router monolith in `app/` (TypeScript strict, Prisma over Postgres, Supabase Auth), deployed to Vercel and backed by a hosted Supabase Postgres project (free plan, explicitly non-production per `README.md`); production deploys are manual from Vercel with a manual smoke workflow (per `AGENTS.md`). Every request passes the auth/CSP proxy (`app/src/proxy.ts`) before routes. The repository also holds `docs/`, `odd/`, tests, seeds, CI tooling and scripts that do not ship. Reachability facts not provable from source are marked (assumed): the GitHub repository is public, the hosted Supabase PostgREST/auth endpoints are internet-reachable, and no scheduled/cron jobs exist (no `vercel.json` or cron file found).

## Owner confirmation
Owner read and confirmed the (assumed) statements on 2026-12-15: the repository is public, the hosted
Supabase PostgREST/Auth endpoints are internet-reachable, no scheduled/cron jobs exist, and prod
deploy/smoke are dispatch-only. The draft is owner-read.

## Principals
- P1 anonymous visitor: anyone on the internet. Controls: URL path/query, route params, headers, bodies on public endpoints (`/login`, legal pages, `/api/security/csp-report`, `/api/webhooks/paddle`). Trusted for: nothing.
- P2 authenticated tenant user (Operador, Despachador, Cobrador): a logged-in employee of one company. Controls: the payload of every Server Action and GET route their role group allows. Trusted for: nothing outside their role group.
- P3 tenant Administrador (boss/admin): the company owner. Controls: all admin actions, user/branch/role management, config edits, data export, audit read. Trusted for: configuring their own company only — never another tenant, never audit edits.
- P4 Paddle (payment provider): controls the webhook body and `paddle-signature` header. Trusted for: nothing until the signature verifies (`verificarFirmaPaddle`).
- P5 pull-request contributor: controls branch contents, tests and workflow edits (assumed public repo, so anyone). Trusted for: nothing.
- P6 Supabase API roles: holder of the public anon key via PostgREST/GoTrue (assumed internet-reachable); `service_role` key assumed held only by the operator. Trusted for: nothing the app does not mediate.
- P7 operator/owner: controls `.env`, Vercel project settings, Supabase project, GitHub secrets, merges. Trusted for: infrastructure and configuration.

## Assets
- A1 per-company financial data (`VENTA`, `FACTURA`, `NOTA_CREDITO`, `NOTA_DEBITO`, `PAGO`, `COMPRA`, `CLIENTE`): cross-tenant read or write is the top loss (AGENTS.md: "#1 risk is cross-tenant data leakage").
- A2 NCF sequences (`NCF_SECUENCIA`): a leaked or duplicated sequence is fiscal fraud against the DGII reporting of that company.
- A3 inventory (`INVENTARIO`, `MOVIMIENTO_INVENTARIO`): wrong stock blocks or fakes sales; negatives are forbidden.
- A4 audit log (`MOVIMIENTO_AUDITORIA`): append-only evidence of who did what; tampering destroys accountability.
- A5 user credentials and sessions: `nombreUsuario` + password, Supabase JWT/refresh cookies.
- A6 legal identity and billing: `modules/legal/domain/legal-documents.ts` text, subscription ledger and Paddle events.
- A7 fiscal configuration: ITBIS rates, discount limits, retention parameters (must come from DB, not code).

## Wanted
- W1 A tenant reads or writes another tenant's rows through any path (Server Action, route handler, page loader, export, or a query that lost its `empresaId`/GUC). Where: S2, S3, S4. Why: stated #1 risk in AGENTS.md.
- W2 An action or route that performs a DB read/write without a session, or with a role outside the module's role group (server-side, not UI hiding). Where: S2, S3.
- W3 Money/inventory/NCF integrity defects: a confirm that can double-issue an NCF, allow negative stock, compute money as float, or partially commit (sale + invoice + stock + movement not atomic). Where: S2, S4.
- W4 Audit-log tampering: any UPDATE/DELETE on `MOVIMIENTO_AUDITORIA`, or an insert attributed to the wrong tenant/user. Where: S4.
- W5 Credential attacks that defeat the login path: brute force past the throttle, account enumeration, identity confusion between `sub` and email, forged session reaching `resolverCtx`. Where: S5.
- W6 Unbounded or unvalidated external input reaching a sink: oversized webhook/CSP bodies, malformed route params, money strings that bypass the Decimal grammar. Where: S1, S3, S2.
- W7 A PR that weakens a security control (tenant ESLint rule, RLS migration, pinned action SHA, env guard) reaches `master` through CI. Where: S6.
- W8 Secrets (DATABASE_URL, Paddle secret, service-role key) leak into the client bundle, the repo, logs or a public artifact. Where: S7, S6.

## Not wanted

## Validation
- V1 (assumed) A finding names the entry (route/action), the principal that sends it, and the handler path to the sink, with `file:symbol` at every step of the read path.
- V2 (assumed) An isolation or authorization finding quotes the check that is missing or bypassed (GUC, RLS predicate, role gate) from the code; it is not enough to show two different ids in a response.
- V3 (assumed) Reproduce locally in `app/`: `pnpm lint` (includes `systemfact/server-action-must-wrap-tenant`), `pnpm exec tsc --noEmit`, `pnpm test`, `pnpm test:integration` (Postgres 17.6 with RLS role), `pnpm rls:verify`, `pnpm e2e`.
- V4 (assumed) A pipeline finding names the workflow, job and step that a contributor-controlled input reaches; a config finding names the env var and the code that consumes it.

## Surfaces
### S1 Web app routes (pages and layouts)
- paths: `app/src/app/(app)/**`, `app/src/app/(legal)/**`, `app/src/app/login/**`, `app/src/app/page.tsx`
- reached by: P1, P2, P3
- input: URL path, query string, dynamic route params, form fields on login and terms-acceptance pages
- invariants:
  - I1 Every path except `/login`, the legal pages and the CSP report endpoint requires a live session or redirects to `/login`. Enforced: `app/src/proxy.ts` `proxy`, `isPublicPath`.
  - I2 Every `(app)` page resolves the tenant header from the Supabase session and redirects to `/login` on null before rendering. Enforced: `app/src/app/(app)/layout.tsx`, per-page calls to `getCurrentTenantHeader`/`getCurrentTenantContext` (e.g. `app/src/app/(app)/venta/page.tsx`).
  - I3 Legal pages render without a session and never read tenant data. Enforced: `app/src/proxy.ts` (isLegalPath branch), `app/src/modules/legal/domain/legal-documents.ts` `isLegalPath`.
  - I4 Dynamic route params are validated as strict positive integers before any query; invalid values redirect instead of erroring. Enforced: `app/src/app/(app)/venta/factura/[facturaId]/page.tsx`, `app/src/app/(app)/cobros/recibo/[correlativo]/page.tsx`.
  - I5 The terms-gate redirect uses only the proxy-set request header; any client-supplied value is dropped first. Enforced: `app/src/proxy.ts` `proxy` (deletes/sets `RUTA_SOLICITUD_HEADER`), `app/src/app/(app)/layout.tsx` `decidirRedireccionServidor`.
  - I6 List pages paginate (page capped at `PAGINA_MAXIMA`, size default 25 / max 100). Enforced: `app/src/lib/paginacion.ts` `PAGINA_MAXIMA`, list schemas such as `app/src/modules/venta/http/validations.ts` `zListarVentasQuery`.

### S2 Server Actions (module `http/` adapters)
- paths: `app/src/modules/*/http/actions*.ts`, `app/src/modules/*/http/shared.ts`, `app/src/modules/*/http/validations.ts`
- reached by: P2, P3
- input: action payloads (ids, dates, Decimal-string money/quantities, free text up to fixed maxima), implicit session cookie
- invariants:
  - I1 Input is Zod-parsed before any DB work; a parse failure returns a stable code and touches nothing. Enforced: `app/src/modules/venta/http/actions.escritura.ts` `crearVentaAction` (`zCrearVentaInput.safeParse`).
  - I2 The tenant context is resolved from the session inside the action; null session fails with `SESION_INVALIDA`. Enforced: `app/src/modules/tenant/http/shared.ts` `resolverCtx`, `app/src/modules/tenant/infrastructure/tenant-runtime.ts` `getCurrentTenantContext`.
  - I3 All Prisma access in a Server Action happens inside `withTenantTransaction(ctx, ...)`, which pins the RLS GUCs as the first statements of the transaction. Enforced statically: `app/eslint.config.mjs` rule `systemfact/server-action-must-wrap-tenant` (`app/tools/eslint-plugin-systemfact/rules/server-action-must-wrap-tenant.ts`); at runtime: `app/src/modules/tenant/infrastructure/withTenantTransaction.ts` `withTenantTransaction` + `app/src/modules/tenant/infrastructure/tenant-runtime.ts` `setTenantContext`.
  - I4 Each capability re-checks the caller's role inside the same transaction against a module role group (deny-by-default). Enforced: `app/src/modules/venta/infrastructure/venta-repository.ts` `tieneRolPermitidoEnTx`; groups such as `ROLES_VENTA` (`app/src/modules/venta/http/shared.ts`), `ROLES_ADMIN_ONLY` (`app/src/modules/tenant/http/shared.ts`), `ROLES_GESTION_USUARIOS` (same file).
  - I5 Money, rates and quantities arrive as Decimal strings matching a fixed grammar — never floats on the wire. Enforced: `app/src/modules/venta/http/validations.ts` `zDescuentoValor`, `zCantidad`, `zPrecioUnitario`.
  - I6 Money/inventory/NCF writes pass the subscription gate inside the transaction before the callback runs (`suscripcion: "verificar"`). Enforced: `app/src/modules/tenant/infrastructure/withTenantTransaction.ts` `withTenantTransaction` + `verificarSuscripcionVigenteEnTx`, call site `crearVentaAction`.
  - I7 Login is the documented non-tenant exception (no `TenantCtx` exists yet) and is bounded by Zod field lengths. Enforced: `app/src/modules/auth/http/actions.login.ts` `loginInputSchema`, `login`.

### S3 Route handlers (API and export GETs)
- paths: `app/src/app/api/**/route.ts`, `app/src/app/(app)/suscripcion/exportar-datos/route.ts`, `app/src/app/(app)/clientes/**/exportar-datos/route.ts`
- reached by: P1 (CSP report), P4 (Paddle), P2/P3 (PDF and exports)
- input: POST bodies and headers (CSP reports, Paddle events), session cookie on GETs
- invariants:
  - I1 The CSP report endpoint is POST-only, reads at most 32 KB, never writes to the database, and answers 204 to everything. Enforced: `app/src/app/api/security/csp-report/route.ts` `readBoundedBody`, `POST`, `GET`; budget in `app/src/lib/security/csp-report.ts`.
  - I2 The Paddle webhook fails closed (503 when the secret is unset), verifies the HMAC signature, caps the body at 256 KB, and applies events only inside a bootstrap-flagged transaction. Enforced: `app/src/app/api/webhooks/paddle/route.ts` `POST`; `app/src/modules/suscripciones/domain/firma-paddle.ts` `verificarFirmaPaddle`; GUC `app.is_bootstrap` set in the route.
  - I3 Data exports require a session and the Administrador role checked before any read; no session → 401, wrong role → 403 with stable codes; responses are `no-store`. Enforced: `app/src/app/(app)/suscripcion/exportar-datos/route.ts` `GET` (`tieneRolPermitidoEnTx` + `ROLES_ADMIN_ONLY`).
  - I4 The cash-close PDF accepts no query parameters (always today, session branch only) and gates on `ROLES_VER_CAJA` inside the tenant transaction. Enforced: `app/src/app/api/caja/cierre-pdf/route.ts` `GET`.

### S4 Database, RLS and money/fiscal domain
- paths: `app/prisma/schema.prisma`, `app/prisma/migrations/**`, `app/src/modules/tenant/infrastructure/**`, `app/src/modules/ncf/**`
- reached by: P2, P3 (through the app role), P7 (operator, migrations)
- input: every query parameter and raw `set_config` value produced by the application
- invariants:
  - I1 Tenant tables have RLS enabled (and forced) with policies comparing `current_setting('app.current_empresa_id', true)` to the row's `empresaId`. Enforced: `app/prisma/migrations/20260902120000_enable_rls/migration.sql` (`venta_isolation`, `cliente_isolation`, `audit_select`, ...), `app/prisma/migrations/20260902130000_force_rls/migration.sql`.
  - I2 The four session GUCs (`app.current_empresa_id`, `app.current_sucursal_id`, `app.current_usuario_id`, `app.current_es_admin`) are set with `set_config(..., true)` inside the transaction, before any business statement. Enforced: `app/src/modules/tenant/infrastructure/tenant-runtime.ts` `setTenantContext`; nested calls rejected by `withTenantTransaction`.
  - I3 `DATABASE_URL` must use the dedicated non-BYPASSRLS, non-owner role; a privileged URL fails startup. Enforced: `app/src/lib/env.ts` `assertAppRoleUrl`, `isAppRoleUsername`.
  - I4 The audit log is append-only: SELECT and INSERT policies exist, no UPDATE/DELETE policy exists (deny by default), and appends go through one write port. Enforced: `app/prisma/migrations/20260902120000_enable_rls/migration.sql` `audit_select`/`audit_insert`, `app/src/modules/auditoria/application/auditoria-write-port.ts`.
  - I5 Money is `Decimal(12,2)`, quantities `Decimal(12,3)`, timestamps UTC, and state enums are frozen (`VIGENTE/CANCELADA/ANULADA`, `BORRADOR/CONFIRMADA/CANCELADA`). Enforced: `app/prisma/schema.prisma` header conventions and enum declarations.
  - I6 NCF consumption locks the active `empresaId + tipoNcf` sequence row `FOR UPDATE` before advancing. Enforced: `app/src/modules/ncf/infrastructure/ncf-repository.ts` (lock + advance), `app/src/modules/ncf/application/consumir-ncf.ts`.
  - I7 Multi-statement money writes (sale → invoice → stock → movement) run in one transaction with row locks; concurrent paths serialize on `FOR UPDATE`. Enforced: `app/src/modules/venta/infrastructure/venta-repository.ts` (EMPRESA/invoice `FOR UPDATE`), covered by `app/integration/concurrency.integration.test.ts`.

### S5 Auth and identity
- paths: `app/src/modules/auth/**`, `app/src/lib/supabase/**`, `app/src/proxy.ts`
- reached by: P1 (login form), P2/P3 (session use)
- input: `nombreUsuario`, password, cookies/headers (`x-real-ip`, `x-forwarded-for`)
- invariants:
  - I1 The credential is `nombreUsuario` + password; email is never a credential and identity resolves from the immutable Auth `sub`, not from email. Enforced: `app/src/modules/auth/http/actions.login.ts` `login`, `app/src/modules/auth/infrastructure/auth-service.ts` `loginWithCredenciales`, `app/src/modules/tenant/infrastructure/tenant-runtime.ts` `getCurrentTenantContext` (resolution by `sub` via `auth-identity`).
  - I2 Login brute force is throttled before the provider call, keyed by (ip, nombreUsuario), with check-and-record in one locked transaction; only a rejected password counts as an attempt. Enforced: `app/src/modules/auth/http/actions.login.ts` (`intentarAccesoDeLogin`, `descartarIntentoDeLogin`), `app/src/modules/auth/application/verificar-throttle-login.ts`.
  - I3 An inactive user resolves to a null context everywhere (pages and actions), so deactivation cuts access without deleting rows. Enforced: `app/src/modules/tenant/infrastructure/tenant-runtime.ts` `getCurrentTenantContext` (`usuario.activo` check).
  - I4 The proxy refreshes the session on every protected request and redirects unauthenticated visitors before any page runs. Enforced: `app/src/proxy.ts` `proxy` (`supabase.auth.getUser()`).
  - I5 An inactive/unlinked user never reaches a tenant sink: identity-link and provider failures are typed and do not create a session. Enforced: `app/src/modules/auth/http/actions.login.ts` (failure branches), `app/src/modules/auth/infrastructure/auth-service.ts`.

### S6 CI and delivery pipeline
- paths: `.github/workflows/*.yml`, `.github/actions/**`, `app/tools/ci/**`
- reached by: P5 (PR contents), P7 (secrets, dispatch, merges)
- input: branch contents, PR metadata, workflow inputs, repository/environment secrets
- invariants:
  - I1 Third-party actions are pinned to full commit SHAs and the workflow token is read-only (`permissions: contents: read`). Enforced: `.github/workflows/ci.yml` (e.g. `actions/checkout@3d3c42e5...`).
  - I2 CI runs ESLint (including the tenant-wrap rule), strict `tsc --noEmit`, `prisma validate`, unit tests, integration tests against Postgres 17.6 with the non-BYPASSRLS role, a production build, and an E2E lane on an ephemeral local Supabase stack that needs no repository secrets. Enforced: `.github/workflows/ci.yml` jobs `quality`, `unit`, `integration`, plus layers documented in the workflow header.
  - I3 Production deployment and the production smoke are manual/dispatch-only and never part of the required CI gate. Enforced (per AGENTS.md): `.github/workflows/prod-smoke.yml`, `.github/workflows/prod-demo.yml` exist and are dispatch-triggered (contents not read in this pass — (assumed) from AGENTS.md).

### S7 Configuration, headers and CSP
- paths: `app/src/lib/env.ts`, `app/.env.example`, `app/next.config.ts`, `app/src/lib/security/**`
- reached by: P1 (receives headers), P7 (provides env)
- input: environment variables at boot; request traffic that the CSP must constrain
- invariants:
  - I1 Server env is parsed once with Zod and fails fast; secrets live only in server-side vars, never in `NEXT_PUBLIC_*`. Enforced: `app/src/lib/env.ts` `parseServer`, `serverSchema`.
  - I2 Every response carries baseline security headers (HSTS, nosniff, DENY framing, referrer and permissions policy). Enforced: `app/next.config.ts` `securityHeaders`.
  - I3 A fresh nonce CSP is generated per request and set on both the request (for Next's inline scripts) and the response. Enforced: `app/src/proxy.ts` `proxy`, `app/src/lib/security/csp.ts` `generateNonce`, `buildContentSecurityPolicy`.

## Global invariants
- G1 Every tenant-scoped read/write is filtered by `empresaId` (application `where`) and re-enforced by RLS on the GUC set inside the same transaction. Enforced: `app/src/modules/tenant/infrastructure/withTenantTransaction.ts` `withTenantTransaction` + `app/prisma/migrations/20260902120000_enable_rls/migration.sql`.
- G2 Server-side authorization decides, UI hiding never does: every mutating entry point re-checks the role on the server inside the transaction. Enforced: `tieneRolPermitidoEnTx` call sites in `app/src/modules/*/http/actions*.ts` and `app/src/app/api/caja/cierre-pdf/route.ts`.
- G3 Failures cross the boundary as stable catalog codes; internals stay server-side (logged, never returned). Enforced: `app/src/app/(app)/suscripcion/exportar-datos/route.ts` `GET` (catch → `EXPORTACION_FALLIDA`), `app/src/modules/*/http/validations.ts` `mensajeTransporte`.
- G4 Every Server Action that touches the database is statically required to use the tenant wrapper, so a new action cannot silently bypass RLS. Enforced: `app/eslint.config.mjs` + `app/tools/eslint-plugin-systemfact/rules/server-action-must-wrap-tenant.ts`.
- G5 Fiscal documents are never deleted; state changes are enum-frozen transitions (`VIGENTE/CANCELADA/ANULADA`, `BORRADOR/CONFIRMADA/CANCELADA`). Enforced: `app/prisma/schema.prisma` enum declarations.

<!-- Draft notes for the owner (not part of the format):
Marked (assumed): public GitHub repository; internet-reachable hosted Supabase PostgREST/GoTrue; absence of scheduled/cron jobs; the dispatch-only nature of prod-smoke/prod-demo (from AGENTS.md, workflow contents not read); all Wanted/Validation entries (derived from AGENTS.md assets and least-trusted principals, no owner statement found).
Not wanted is empty on purpose for a first version.
To fill it: which past findings were closed as not actionable? -->
