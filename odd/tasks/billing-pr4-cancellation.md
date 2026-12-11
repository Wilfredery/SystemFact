# billing-pr4-cancellation — cancellation flow + purge job (billing PR4)

Billing feature PR4 per odd/tasks/billing-feature.md (design v4: D5, D7, A2, A4, A5)
after PR3b shipped v0.57.0. Owner approved the chain ("Go", 2026-12-11). One PR at a
time; PR5 (legal 1.4: Paddle-invoicing wording + VENCIDA retention) must MERGE AND
DEPLOY BEFORE PR4's deploy — the purge job enables the retention behavior legal 1.4
discloses.

## Specs

- S1: Owner's "Go" (2026-12-11) — build the next chain item per the v4 design:
  "PR4: cancellation flow (SOLICITUD_CANCELACION + Paddle scheduled cancel) + purge
  job" (A5) — plus D5: "Request (Administrador-only, even when locked) INSERTs into
  SOLICITUD_CANCELACION"; "efectivoDesde = max(fechaSolicitada + 15 calendar days,
  open row fin) — stored on the request row"; "Trial-time cancellation: effective at
  confirmation (no paid period)"; "withdrawal = new ledger row in
  SOLICITUD_CANCELACION (never a delete), allowed until efectivoDesde".
- S2: D7/A4: "Same export window (30 business days from expiry) and purge/anonymize
  rule"; purge job "audited, idempotent, bootstrap, excludes fiscal-protected fields
  per data-lifecycle S2/S7; the provider's own fiscal copies ... are NEVER purged";
  "the purge job REFUSES to run while the calendar lacks coverage for the whole
  window (fail-closed, no early purge ever)".
- S3: A2: "SOLICITUD_CANCELACION becomes INSERT-only at the DB level" — ALREADY SHIPPED
  in PR1 (migration 20261210230000: FORCE RLS, SELECT/INSERT grants only, UPDATE/DELETE
  revoked, append-only statement trigger raising SOLICITUD_INMUTABLE). Confirmed by
  exploration; no new policy work needed.
- S4: Numbers are DB parameters (A4): AVISO_CANCELACION_DIAS=15 and
  VENTANA_EXPORTACION_DIAS_HABILES=30 are ALREADY seeded (migration
  20261210230000:339-340) and typed in configuracion-plataforma.ts. The trial key is
  `DIAS_PRUEBA` (the design's `TRIAS_PRUEBA_DIAS` was a typo — never existed).
- S5: Privacy contract being honored (privacidad page :89-98): keep forever = fiscal
  documents, audit + login rows, users deactivated; "eliminamos o anonimizamos los
  datos personales que la normativa fiscal no nos obligue a conservar" after 30 días
  hábiles. Purge v1 scope = the tenants' CLIENTES personal data via the existing
  anonimizacion machinery (COMPLETA), company-wide; fiscal docs, audit, login rows,
  provider copies untouched.
- S6: Business-day math already exists pure (fechas-suscripcion.ts:
  esDiaHabil/calcularFinVentanaDiasHabiles, tz America/Santo_Domingo, FERIADO_RD
  passed in by the caller) — PR4 adds the FERIADO_RD repository read and a
  calcularEfectivoDesde helper (max(now+aviso, fin); trial → now).
- S7: Paddle-side scheduling NARROWED (documented decision): no PADDLE_API_KEY exists
  anywhere (only PADDLE_WEBHOOK_SECRET), so PR4 does NOT call api.paddle.com.
  Local enforcement is complete without it (the webhook already writes the CANCELADA
  ledger row on the real subscription.canceled event); the operator coordinates the
  processor-side cancellation as a support step. Owner decision pending when the
  Paddle account is provisioned. Untested money-touching API code does not ship.

## Design decisions (agent-owned, recorded)

- D-1: Withdrawal needs a typed row: migration (own commit) adds
  `tipo VarChar(12) NOT NULL DEFAULT 'SOLICITUD'` to SOLICITUD_CANCELACION
  (`SOLICITUD` | `RETIRO`). The append-only trigger only refuses UPDATE/DELETE, so
  DDL is fine. Repository: the "open" request = LATEST row; latest RETIRO ⇒ no
  pending cancellation; latest SOLICITUD ⇒ pending with its efectivoDesde. A2's
  `atendida` column is stale design text (never shipped, not needed with the typed
  ledger) — resolved as documentation, not code.
- D-2: Trial-time cancellation (estado PRUEBA): efectivoDesde = now (SD instant) —
  no paid period, immediate read-only lock per D4 semantics.
- D-3: Purge runner = a new `purgar` action in tools/scripts/suscripcion-operador.ts
  (bootstrap GUC, DRY-RUN default + --confirmar, per-empresa scope) reusing
  anonimizarClienteEnTx per client; idempotent (re-running yields no changes);
  audited through the existing anonimizacion audit motive.

## Tasks

- T1 (S1-S7): this task file. Route: inline.
- T2 (D-1): migration adding `tipo` (own commit) + repository support for the typed
  ledger + RED tests first (repository + estado merge). Route: inline.
- T3 (S1,S6): domain calcularEfectivoDesde + repository FERIADO_RD read + use cases
  solicitarCancelacion / retirarCancelacion (admin-only server check, gate OMITIR —
  allowed even locked; typed errors; audit via existing patterns). Route: inline.
- T4 (S1): HTTP action + validations codes + /suscripcion UI (admin-only button +
  confirmation dialog, client component like ConfirmarAnonimizacionCliente) + estado
  already surfaces "Cancelación programada". Route: inline.
- T5 (S2,S5,D-3): `purgar` CLI action (fail-closed on FERIADO_RD coverage,
  idempotent, audited) + unit/integration tests. Route: inline.
- T6 (S1): lint + typecheck + unit + integration green; version bump 0.58.0
  (three files, final commit); JD dual review (irreversible data effects = high
  risk); push + PR. Route: inline + jd-judge-a/b.

## Log

- L1: Owner: "Go" (2026-12-11, after the v0.57.0 report) — build the next chain item.
- L2: Exploration (gentle-ai-explore) recorded: INSERT-only table shipped in PR1;
  derivation already merges efectivoDesde; AVISO/VENTANA params seeded; no FERIADO_RD
  reader, no efectivoDesde helper, no purge job, no Paddle API client; anonimizacion
  machinery reusable (COMPLETA mode, audit motive, repo helper); CLI pattern with
  bootstrap GUC + DRY-RUN; integration harness seeds suscripcion/solicitud inline.
- L3: D-1/D-2/D-3 and S7 narrowing decided as above (agent-owned per ODD; S7 flagged
  to the owner in the PR report).
- L4: BUILT (2026-12-11): migration 20261211030000_solicitud_cancelacion_tipo (own
  commit, CHECK constraint incl.); domain calcularEfectivoDesde (12 RED→GREEN unit
  tests across efectivo-desde/solicitar/retirar) + errores-cancelacion catalog;
  repository seam (typed latest-row read, SOLICITUD-only open read, INSERT seam);
  solicitarCancelacionAction/retirarCancelacionAction (admin-only, gate OMITIR per
  D4); CancelarSuscripcionBoton client dialog wired into "Estado actual" (esAdmin);
  domain derivarFinAccesoParaPurga (5 tests) + `purgar` CLI action (latest-row
  withdrawal-aware, fail-closed VENTANA_INFUTURA, idempotent via
  CLIENTE_YA_ANONIMIZADO no-op, audit borrows the empresa admin identity — documented
  operator limitation); integration 4/4 (real RLS: insert accepted/typed row,
  second request refused, RETIRO→re-request, lowered es_admin GUC rejected).
  No production behavior until the owner sets FECHA_INICIO_FACTURACION and a
  cancellation exists.
