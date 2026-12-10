# billing-feature — subscriptions, trial and charging for the SystemFact service itself

PROPOSAL v3 (2026-12-10, final bounded fix after JD round 2) — no code until the owner
approves. Round-1 severe findings (6) were resolved in v2; round 2 confirmed them AND
found fix-caused defects, addressed here. Grounded in: terms 1.3 (odd/tasks/legal-v1-3.md),
boss round-3 answers, the GLM advisory (DB parameters), the kill-switch precedent,
data-lifecycle rules, provision-empresa.ts and the e2e fixture.

## D1. Payment rail (owner/boss decision; Phase A below is rail-independent)

O1 Merchant of Record (Paddle/Polar) — foreign company invoices; needs legal 1.4 (NCF
clause changes). O2 local cards (Azul/CardNet) — RNC + merchant account + integration.
O3 bank transfer + operator confirmation — RECOMMENDED to start; terms 1.3 intact.
O3 LIMIT (Judged-B, kept): terms say "Vencida la prueba, se cobra el plan elegido";
with O3 the tenant PICKS a plan in-app before trial end and receives payment
instructions; the operator confirms the transfer. If the boss wants a literal
auto-charge promise, that is a legal 1.4 amendment (boss decision, flagged).
RAIL BRANCH POINT (Judged-A, made explicit): the schema below fits O2/O3. If the boss
picks O1, PR3's fiscal guard is replaced by MoR-webhook validation and COBRO_SUSCRIPCION
gains a `transaccionExterna` idempotency source (documented branch; a small migration).
Phase A (schema + trial + prices) is identical under every rail.

## D2. Data model (frozen now)

- **`SUSCRIPCION`** — append-only ledger: id, empresaId, estado
  (`PRUEBA|ACTIVA|VENCIDA|CANCELADA`), plan (`MENSUAL|ANUAL`), inicio, trialFin, fin,
  `version`. A state change INSERTs a new row and CLOSES the previous (closedAt +
  closedBy columns on the closed row). **Writes: bootstrap context ONLY** — no tenant
  INSERT/UPDATE/DELETE ever (BEFORE INSERT/UPDATE/DELETE triggers refuse tenant context;
  the empresa_activa_guard precedent covers UPDATE only, so v3 explicitly guards INSERT
  too — Judged-A round-2 severe #2 fixed). Row lifecycle ownership:
  - Backfill migration (own commit): one open PRUEBA row per EXISTING empresa.
  - `provision-empresa.ts` extended (same PR): every newly provisioned empresa gets its
    open PRUEBA row (Judged-A/B round-2 severe #1, new-tenant half).
  - `.github/ci/e2e-fixture.sql` extended (same PR): the E2E empresa gets an open
    PRUEBA row, so the Playwright lane never fails closed (Judged-A round-2 #2).
  - Exactly one OPEN row per empresa is an invariant the bootstrap write path enforces
    (close-then-insert inside one transaction); the gate asserts it fail-closed.
- **`SOLICITUD_CANCELACION`** (separate table; the ONLY tenant-writable billing surface):
  id, empresaId (RLS own-tenant, Administrador-only server check), fechaSolicitada,
  efectivoDesde (computed, see D5), atendida Boolean, `version`. Tenants never touch
  SUSCRIPCION, so no tenant can escalate its own entitlement (Judged-A round-2 #2).
- **`COBRO_SUSCRIPCION`** — the provider's fiscal + payment record in ONE table (NOT a
  FACTURA row; the provider's service invoices never enter the tenant Factura machinery,
  which stays tenant-only): empresaId, monto Decimal(12,2), moneda (`USD|DOP`),
  tasaCambio Decimal(12,4) + fuente/fecha when DOP settles USD, plan, periodoInicio/Fin,
  baseImponible, itbisMonto (the D3 breakout), ncfSerie/ncfNumero, referenciaBanco
  (UNIQUE per banco + fecha; the O3 idempotency key), proveedorExterno/transaccionExterna
  nullable (the O1 branch), `version`. Idempotency: same (banco, referencia, monto)
  retry = typed no-op; same reference with a DIFFERENT monto = typed error
  `COBRO_REFERENCIA_CONFLICTO` (Judged-B suggestion adopted).
- **`CONFIGURACION_PLATAFORMA`** — clave, valor `VarChar(255)` (mixed types, same reason
  as the tenant precedent), tipo (`DECIMAL|TEXTO|BOOL|FECHA`), vigenciaInicio/Hasta,
  `version`. Holds PRECIO_MENSUAL_USD, PRECIO_ANUAL_USD, TASA_ITBIS_FISCAL ("18.00"),
  FECHA_INICIO_FACTURACION (see D4), provider fiscal rows (RNC as TEXTO, eCF Autorizado
  as BOOL). RLS: SELECT for AUTHENTICATED tenant sessions only; **public price reads go
  through a dedicated VIEW `PRECIOS_PUBLICOS`** (owner-readable-by-anon view selecting
  only the two price keys) that the terms page uses — anonymous visitors see prices, the
  table itself stays authenticated-only (Judged-A/B round-2: public-page conflict fixed).
  Writes: bootstrap context only.
- **`FERIADO_RD`** — own table (fecha PK, nombre): the DR official-holiday calendar,
  bootstrap-writable, read by the business-day function (Judged-B shape warning fixed).

## D3. Tax-inclusive breakout (rate from DB, exact reconciliation)

- The published prices are ITBIS-INCLUSIVE. The breakout is a dedicated pure domain
  function `descomponerPrecioConItbis(monto, tasa)` (PR1, unit-tested, budgeted — not a
  special case in the line calculators): `base = round2(monto / (1 + tasa/100))`;
  `itbis = monto - base` — the ITBIS line absorbs the rounding cent so
  base + itbis == monto EXACTLY (10.00 @ 18% → 8.47 + 1.53). The rate ALWAYS comes from
  CONFIGURACION_PLATAFORMA.TASA_ITBIS_FISCAL — no literal 1.18 anywhere (Judged-A/B:
  parameter rule). Documented: this inclusive-price basis differs on purpose from the
  tenant net-price calculators.

## D4. Trial anchor and enforcement (Judged-A round-2 severe #1 fixed properly)

- **`FECHA_INICIO_FACTURACION`** (CONFIGURACION_PLATAFORMA, set by the OWNER when they
  are ready to enforce, NOT a migration date): while it is UNSET, the gate is DORMANT —
  no lock can ever fire, tenants see a "próximamente" banner. Setting it is an explicit
  owner action (bootstrap CLI), like the migration-approval pattern.
- On the day the owner sets it: existing empresas' open PRUEBA rows get
  `trialFin = FECHA_INICIO_FACTURACION + 7 days`; empresas onboarded AFTER that date
  get `trialFin = createdAt + 7 days` (their provisioning row uses the current rule).
  Production empresa 5 therefore gets a fresh 7-day trial counted from the owner's
  activation date — the demo lane keeps writing through it.
- **Enforcement**: one shared helper `resolverEstadoSuscripcionEnTx` (same transaction,
  GUCs pinned, one indexed lookup of the open row; fail-closed on missing/unreadable row
  — with the lifecycle guarantees of D2, a missing row is a provisioning bug, and the
  E2E fixture + provisioning script make it impossible in practice). Choke point: every
  Server Action and mutating API route passes through the helper; the PR ships a test
  that enumerates all action files and fails when one is missing (the activa-audit
  failure mode, pinned).
- **Blocked when expired**: money/inventory/NCF writes, error `SUSCRIPCION_VENCIDA` +
  banner. **ALWAYS allowed, even locked**: plan selection + payment instructions,
  cancellation request, Ley 172-13 rights requests, per-company data export.
- **Phase order**: PR1 schema+migration+backfill+provision/fixture hooks+domain
  functions+column guards; PR2 tenant plan-selection + operator bootstrap CLI (record
  charge, extend subscription, set FECHA_INICIO_FACTURACION — audited via the target
  empresa's context with a dedicated `SISTEMA-operador` USUARIO seed, same pattern as
  provision-empresa.ts, noted limitation: audit rows borrow the target empresa's
  company id); PR3 gate + lock + per-company export (zip, includes the company's own
  COBRO_SUSCRIPCION list); PR4 cancellation + purge/anonymize job (audited, idempotent,
  bootstrap, excludes fiscal-protected fields per data-lifecycle S2/S7; the provider's
  own fiscal copies of the customer's charges are NEVER purged — fiscal retention, and
  the privacy notice discloses the provider-controller records); PR5 docs, version bump
  MINOR per PR, deploy approval, migration-before-code, smoke, demo lane, tag+release.
  The lock cannot fire before PR2 (charging path) and PR3 (export) are deployed.

## D5. Cancellation (Judged-A/B; boss B8/B9)

- Request (Administrador-only, even when locked) INSERTs into SOLICITUD_CANCELACION.
- `efectivoDesde = max(fechaSolicitada + 15 calendar days, open row fin)` — stored on
  the request row, so the gate reads a DATE, not a recomputation (Judged-A: the
  notice-days-later-than-fin case is representable and the unsold notice days are
  honored, never charged).
- The 30-BUSINESS-DAY export window starts at efectivoDesde. Business days = Mon-Fri
  minus FERIADO_RD, computed in America/Santo_Domingo with the tz library; boundaries
  are inclusive end-of-day so nothing locks or purges a day early.
- Trial-time cancellation: effective at confirmation (no paid period); withdrawal =
  new ledger row in SOLICITUD_CANCELACION (never a delete), allowed until efectivoDesde
  for ANY state (Judged-B UX gap adopted: not only during a notice period).

## D6. Fiscal guard (Judged-A/B severe #6; hard, in code)

- Recording a charge REFUSES with typed error `FISCAL_PROVEEDOR_NO_CONFIGURADO` while
  CONFIGURACION_PLATAFORMA lacks a real provider RNC (TEXTO, 9/11 digits, not a
  placeholder) or `eCF_AUTORIZADO=true`. The service NCF lives on COBRO_SUSCRIPCION
  (serie/numero from the provider's own sequences). The RNC prerequisite is therefore
  enforced by code, not remembered. If the boss picks O1 later, the guard is replaced
  by MoR-webhook validation (D1 branch) — an explicit, documented change.

## D7. VENCIDA lifecycle (Judged-A/B round-1/2)

- Same export window (30 business days from expiry) and purge/anonymize rule for
  never-paid VENCIDA companies as for cancellations. **This extends the published
  retention promise** ("tras cancelar" → "tras cancelar o vencer su acceso") — legal
  1.4 wording bump, boss decision required before PR4 (stricter for us, minimization).

## D8. Terms-price source (Judged-A/B round-2)

- The terms page reads prices from the `PRECIOS_PUBLICOS` view (public-safe); the unit
  test pins that the page contains no hardcoded amounts; the migration seeds the
  parameters with the values published in 1.3 (10.00 / 100.00). Any future price change
  is a parameter change + a legal review note, never a silent code edit.

## Open decisions for the owner (before PR3; Phase A PR1 starts on approval)

1. Payment rail: O1 / O2 / O3 (O3 recommended to start).
2. If O1: legal 1.4 (MoR invoices; NCF clause changes).
3. Legal 1.4 for D7's VENCIDA purge wording — approve?
4. Yearly plan: 100% charged upfront (terms already treat the paid period as covered).

---

## AMENDMENT v4 (2026-12-10, after the boss chose Paddle + the JD escalation)

### A1. Rail = Paddle Billing (Merchant of Record) — availability VERIFIED

Paddle accepts sellers registered in the Dominican Republic (paddle.com help center;
independent checks 2026-11/12). Payouts monthly by the 15th, USD supported, 5% + $0.50
per checkout. Polar (Stripe-Connect-only payouts; DR absent) and Lemon Squeezy
(shutting down 2026-11) are not viable. Paddle invoices AS the merchant of record:
global taxes, fraud, buyer support and the customer's invoice are Paddle's.

### A2. The escalated CRITICAL, fixed (INSERT-only requests)

`SOLICITUD_CANCELACION` becomes INSERT-only at the DB level, using the shipped
`usuario_aceptacion` house pattern: ENABLE + FORCE RLS, SELECT/INSERT policies only,
`REVOKE UPDATE, DELETE` from `systemfact_app`, plus an append-only trigger refusing
UPDATE/DELETE outright. `efectivoDesde`/`atendida` are therefore immutable once
written; corrections = new rows (the ledger pattern). The gate reads request dates but
can never be moved by the tenant. This is the proven in-repo answer to "RLS cannot
restrict columns" (empresa_activa_guard rationale).

### A3. Architecture under Paddle

- **Trial stays LOCAL** (no card upfront — Paddle charges only at checkout): the
  SUSCRIPCION PRUEBA row and its countdown are ours, exactly as designed. At trial end
  with no Paddle subscription → VENCIDA read-only lock, per D4.
- **Payment = Paddle checkout** (per plan, US$ 10/100): the tenant-facing page deep-links
  to the Paddle checkout; the app NEVER sees card data.
- **Webhook sync**: a single server route receives Paddle events
  (subscription.activated / updated / canceled, transaction.completed) with
  **signature verification** (Paddle signs; raw-body check server-side) and
  **event-id idempotency** (unique `eventoExterno` on the renamed `EVENTO_PADDLE`/COBRO
  record; replays are typed no-ops). Activation/extension/cancellation states become
  SUSCRIPCION ledger rows written ONLY by the verified webhook handler (bootstrap
  context). No operator charge screen needed; the operator CLI shrinks to: set
  FECHA_INICIO_FACTURACION, extend grandfathered trials, manage FERIADO_RD.
- **No service NCF**: under a MoR, Paddle invoices the customer. The terms 1.3 clause
  "por cada cobro se emite su comprobante fiscal (NCF)" changes in **legal 1.4** (one
  bump, one re-accept round) to: "el cobro y la factura los emite Paddle como
  comerciante registrado; si tu empresa necesita un comprobante fiscal dominicano,
  escríbenos y lo coordinamos" (DGII guidance: purchases of foreign digital services
  are self-reported by the RD buyer). Legal 1.4 ALSO carries the D7 VENCIDA retention
  wording ("tras cancelar o vencer su acceso") — one re-accept for both.
- **The D6 fiscal guard is REPLACED** by webhook-authenticity enforcement: unverified
  or unsigned events are refused (typed error, logged); charge state exists only from
  verified events. No RNC needed to START billing (Paddle is the seller); the RNC
  remains pending for any future direct-selling/NCF feature.
- **Prices**: stay IN the versioned legal text (consent-safe — a price the tenant
  accepted is the price in the version they accepted; Judge-A round-3 warning adopted).
  CONFIGURACION_PLATAFORMA keeps the runtime mirror, and PR5 adds a documented check
  that Paddle's configured prices equal the published terms (manual step in the
  release checklist; never a silent code edit).

### A4. Round-3 warning backlog → pinned task notes (verified fixes, no open questions)

- ALL company-creation paths get the PRUEBA row: backfill migration + provision-empresa
  + e2e fixture + seed-cloud-bootstrap(+prod ps1) + seed-e2e-automation +
  integration fixtures (the mechanical-complete fix: an AFTER INSERT trigger on EMPRESA
  creating the open PRUEBA row, plus a test enumerating the known sites).
- Public price reads: NO anon view (FORCE RLS would empty it and CI would mask it). The
  terms page keeps its prices in the legal prose (A3); CONFIGURACION_PLATAFORMA reads
  use the proven permissive policy pattern `TO systemfact_app` (login_intento lesson).
- No service NCF machinery is needed (Paddle invoices) — the sequence question
  disappears; if a manual NCF is ever requested, it is an operator process, out of app.
- VENCIDA/CANCELADA transitions: webhook handler writes ledger rows on real events;
  the gate and the purge job DERIVE expiry from dates (never a stored flag).
- Partial UNIQUE index on SUSCRIPCION (empresaId) WHERE "closedAt" IS NULL + a matching
  index for the hot read; close-then-insert keeps the invariant, the index proves it.
- FERIADO_RD: seeded with the official RD holidays for the current + next year
  (bootstrap CLI); the purge job REFUSES to run while the calendar lacks coverage for
  the whole window (fail-closed, no early purge ever).
- Enforcement choke point: a sibling ESLint rule over `src/**/actions.ts` AND
  `src/**/actions.*.ts(.tsx)` (41 files, both shapes — the wrap-tenant rule's globs)
  requiring the subscription gate import; plus an integration test.
- Business numbers become DB parameters: TRIAS_PRUEBA_DIAS (7), AVISO_CANCELACION_DIAS
  (15), VENTANA_EXPORTACION_DIAS_HABILES (30) — seeded, AGENTS parameter rule.
- Cancellation with Paddle: our request records efectivoDesde =
  max(request + 15 days, Paddle period end); the Paddle subscription is scheduled to
  cancel at period end; local enforcement (never Paddle's) keeps access until
  efectivoDesde — the notice promise is honored even when Paddle would end sooner.
- Every PR1-PR4 carries its own MINOR bump in its final commit (release convention).

### A5. Build order under Paddle (one PR at a time)

- PR1: schema (SUSCRIPCION ledger + SOLICITUD_CANCELACION + CONFIGURACION_PLATAFORMA +
  FERIADO_RD + EVENTO_PADDLE) + migration/backfill/triggers/indexes + all empresa-creation
  hooks + domain functions (trial dates, business days, inclusive prices NOT needed —
  Paddle prices are what they are) + tests. Rail-independent.
- PR2: trial countdown banner + plan-selection page deep-linking Paddle checkout +
  webhook route (signature-verified, idempotent) syncing SUSCRIPCION + operator CLI.
- PR3: enforcement gate (ESLint rule + helper) + read-only lock + per-company export.
- PR4: cancellation flow (SOLICITUD_CANCELACION + Paddle scheduled cancel) + purge job.
- PR5: legal 1.4 (Paddle invoicing wording + VENCIDA retention) as its own PR BEFORE or
  with PR4's deploy, docs/help text, deploy approval, migration-before-code, smoke,
  demo lane, tag+release.
