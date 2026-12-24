# Factura PDF via QR — customer downloads the invoice on their phone

> **Status:** JUDGMENT: APPROVED (2026-12-23). Round 1 ledger JD-A-001..012,
> JD-B-001..015 fixed docs-only; round 2 both judges verified all 10 severe IDs, no
> regressions. NO CODE until owner green light. High-risk (public login-less read of personal data, schema, RLS)
> → AGENTS.md "Judgment Day any design BEFORE building code".

## Specs

- **S1** (owner, 2026-12-23, verbatim): "Is there a way to convert the QR into the
  invoice pdf that the user can download it? I think that way to use the QR its a
  good one ... Before do a check, recheck, audit and evaluate before implements,
  this step is very important."
- **S2** (owner decisions, 2026-12-23): link lifetime **30 days**; Judgment Day on
  the design first; **signed link + per-invoice revoke flag**; client name and RNC
  on the public PDF **only for B01 invoices with a 9-digit company RNC**, everyone
  else shows "Consumidor final" (never a personal cédula); privacy notice ships in
  the **same PR** as the public route.
- **S3** The 80mm receipt QR points to a public, login-less URL that returns the
  invoice as a PDF download. The authenticated `/venta/factura/[id]` stays for
  logged-in users. Receipts printed before the switch keep their old QR.
- **S4 Signed link (replaces stored tokens; fixes JD-A-001/B-001, A-002/B-003,
  A-003/B-002, A-005/B-004).** URL: `/f/<v>.<empresaId>.<sucursalId>.<facturaId>.<mac>`
  where `mac = base64url(HMAC-SHA256(key_v, "factura-pdf:v1|empresaId|sucursalId|facturaId"))`.
  - Key: env `FACTURA_LINK_KEY_<v>` (≥32 random bytes, never in repo); the server
    accepts the current and the previous version (rotation). Rotating without a
    previous = kill switch for ALL links.
  - The URL is deterministic: reprints, ESC/POS retries and second printers rebuild
    the SAME link; nothing raw is stored, no token table, no growth, no cleanup.
  - The MAC is verified (constant-time, `timingSafeEqual`) AFTER a strict format
    and length check and BEFORE any database call. Malformed or forged requests
    cost no DB connection and return the generic 404.
  - The server action that feeds the receipt mints the URL (key stays server-side)
    on a canonical origin from env, not `window.location.origin` (audit L2).
- **S5 No privileged resolver.** The ids in the verified URL are MAC-bound, so the
  read runs through the normal `withTenantTransaction` with a dedicated
  **public ctx**: `empresaId` + `sucursalId` from the URL, `esAdmin=false`,
  `usuarioId` = a non-user sentinel (never a real cashier; T4 verifies what
  `TenantCtx`/GUC policies accept without impersonation). No SECURITY DEFINER, no
  service role, no `app.is_bootstrap`, no BYPASSRLS. Query: `factura` by
  `id AND empresaId AND sucursalId`, explicit `select` whitelist, no `include`.
  Any mismatch or missing row → the generic 404.
- **S6 Read-time validity (fixes JD-A-004/B-005, A-009).** A request is served only if
  ALL hold, evaluated per request, fail-closed, in this order: link version known;
  MAC valid; `now() (DB clock, UTC) <= factura.fechaEmision + 30 days`;
  `factura.estado = VIGENTE`; `empresa.activa = true`; the client is not
  anonymized; no row in `FACTURA_ENLACE_REVOCADO`. Void, cancel, anonymization and
  tenant shutdown therefore kill links with no write-time hook to forget.
- **S7 Per-invoice revoke.** Table `FACTURA_ENLACE_REVOCADO(facturaId PK FK, empresaId,
  sucursalId, revocadoEn, revocadoPorUsuarioId)`: insert-only, tenant RLS like
  `FACTURA`, no UPDATE/DELETE. An admin action revokes one invoice's link. Not on
  `FACTURA` (keeps fiscal rows untouched and the lock scope minimal).
- **S8 PDF content.** A narrow public DTO (NOT `FacturaParaImpresionVista`, which
  carries `usuarioNombre` and `saldo`): company legal name/RNC/address, branch,
  NCF + type, emission date, lines, ITBIS per rate, totals, payment method.
  Client name + RNC only per S2. EXCLUDED: `saldo`, `descuentoAutorizadoPor`, costs,
  `nombreUsuario`, cashier name, client phone/address, any cédula.
  Mandatory labels: "COPIA / REPRESENTACIÓN IMPRESA — sin valor fiscal propio — no
  es comprobante fiscal electrónico", the generation timestamp (America/Santo_Domingo)
  and the invoice state at generation, plus "Notas de crédito posteriores no se
  reflejan en esta copia". Max 500 lines per PDF; more → generic 404 and a log line.
- **S9 Response and abuse controls (fixes JD-A-005/B-004, B-010, B-013).**
  `Cache-Control: no-store`, `Referrer-Policy: no-referrer`,
  `X-Robots-Tag: noindex`, `X-Content-Type-Options: nosniff`,
  `Content-Disposition: attachment; filename="factura.pdf"` (no NCF/name in the
  filename), no cookies (ADR-022). The DB read runs in a short transaction that
  closes BEFORE pdfkit runs (no pool connection held during generation). The real
  rate limit is a Vercel Firewall rate-limit rule on `/f/*` (documented in the PR,
  verified by the owner), NOT an in-memory counter. Cold-start/duration of the PDF
  is measured on the real Vercel plan in T5 before the flag is turned on.
- **S10 Honest limits (fixes JD-A-008/B-009, B-012).** The link is a bearer URL:
  anyone holding the paper can download within 30 days. The token is in the path, so
  Vercel platform logs and the phone's history record it; application code never
  logs the URL, and the doc accepts the platform-log exposure (team access only).
  After 30 days the customer cannot re-download; a saved PDF cannot be revoked.
- **S11 Rollout and rollback (fixes JD-B-015, A-007/B-011).** Feature flag
  `FACTURA_PDF_PUBLICO` (env, default OFF): OFF = route returns the generic 404 and
  the QR keeps the old authenticated URL. The privacy notice (`/privacidad` v1.4 →
  v1.5) ships in the SAME PR as the route. Note: bumping the version sends every
  user of every tenant through the re-acceptance gate once. Notice discloses: public
  PDF, 30-day bearer link, client name + company RNC on B01, the data subject is the
  customer. Rollback = flag OFF (links die instantly; receipts already printed carry
  a dead link; the signature key is untouched).
- **S13 Implementation notes from round 2 (non-severe, binding for T3-T5).**
  (a) Reject non-canonical ids in the URL (leading zeros, `+`, whitespace) before the
  MAC check and test it. (b) "Client anonymized" = `telefono` and `direccion` both
  equal `ANONIMIZADO_CAMPO` (`cliente/domain/anonimizacion.ts:101`; also covers
  PARCIAL anonymization) — name it in T3 and test it. (c) Flag ON with a missing or
  short key env → generic 404 plus an alert, never a crash or an unsigned link.
  (d) The Vercel Firewall rate-limit rule on `/f/*` is a PRECONDITION to turn the
  flag on (confirm it exists on the current plan). (e) The `usuarioId` sentinel for
  the public ctx is verified in T4 against `ajustes_preferencias` policies.
- **S12 Tests.** Pure domain: MAC build/verify (tamper each field, wrong version,
  truncated, wrong length, constant-time path), expiry boundary at exactly 30 days
  (DB clock), client-visibility rule (B01+9 digits vs cédula vs B02), DTO whitelist.
  Integration + RLS: public ctx reads only its own invoice; cross-tenant swap of
  empresaId/sucursalId with a valid MAC for another invoice → 404; ANULADA,
  CANCELADA, anonymized client, `activa=false`, revoked row → 404; same body for
  every failure (no oracle). Route handler: headers, 404 uniformity, flag OFF = 404,
  malformed input costs zero DB calls (spy). PDF: extracted text (pdfkit
  `compress:false` in test) lacks excluded fields and contains the labels. Reprint:
  two builds of the same invoice give an identical URL. Public smoke (read-only per
  prod-smoke policy): uses one pre-seeded demo-lane invoice URL, asserts a
  `%PDF` response and headers. Journey E2E: print screen → scan URL → download.

## Tasks (strictly one PR at a time)

- **T1** Judgment Day re-judgment of this revision. No commit.
- **T2** Migration (own commit): `FACTURA_ENLACE_REVOCADO` + RLS + `rls:verify`. Risk 1.
- **T3** Pure domain: link MAC/URL/expiry/validity rules + public DTO + tests.
- **T4** Public ctx + use case + repository read (integration + RLS tests). Risk 2.
- **T5** PDF builder + route + proxy early-return + headers + flag + privacy v1.5 +
  public smoke entry. Risk 2, 3. Measure PDF cold start; Firewall rule documented.
- **T6** Receipt QR switch (server-minted URL, HTML + ESC/POS parity) behind the flag.
- **T7** Admin revoke action + journey E2E.

## Log

- **L1** (owner, 2026-12-23): "Is there a way to convert the QR into the invoice pdf
  that the user can download it? I think that way to use the QR its a good one,
  what do u think, BUT... Before do a check, recheck, audit and evaluate before
  implements, this step is very important. BTW, IM USING MY PHONE ..."
- **L2** (audit, 2026-12-23): no public tenant-read path, no token concept, no
  service role exist; `pdfkit` already used for caja close PDF.
- **L3** (owner, 2026-12-23): chose 30 days, JD first, and "Do the fix and then run
  the design doc" (fix shipped as v0.87.15, PR #481).
- **L4** (JD round 1, 2026-12-23): both judges flagged 5 CRITICAL themes — reprint of
  a hashed token, undecided/fragile privileged resolver, synthetic ctx identity,
  write-time-only revocation, no shared rate limit — plus warnings on client PII,
  DGII copy labelling, privacy sequencing, log leakage, tests and rollback.
- **L5** (owner, 2026-12-23, answers): signed link + per-invoice revoke flag; client
  data only on B01 with a 9-digit company RNC; privacy notice in the same PR.
- **L6** (JD round 2, 2026-12-23): `JUDGMENT: APPROVED` — judge A and judge B each
  resolved JD-A-001..005 and JD-B-001..005 as verified, zero regression rows. Small
  notes folded into S13.
- **L7** (2026-12-23, evidence — T2 SHIPPED): PR #484 squash-merged as 2efa006, v0.87.16. Migration `20261223150000_factura_enlace_revocado` (insert-only `FACTURA_ENLACE_REVOCADO`, RLS ENABLE+FORCE, SELECT/INSERT policies, append-only trigger `ENLACE_REVOCADO_INMUTABLE`, search_path pinned). The integration test caught a real bug: unqualified `"empresaId"`/`"sucursalId"` inside the INSERT policy's EXISTS bound to the subquery alias (tautology); fixed by qualifying row columns before merge. Evidence: 14 new integration tests, full integration 808/808, `rls:verify` OK, CI gate green. Owner applied it in production with the privileged launcher; verified read-only (migration finished, RLS forced, 2 policies, 1 trigger). Deploy READY (systemfact-8sngppuh3), prod smoke 12 passed / 0 skipped.
- **L8** (2026-12-23, evidence — T3 SHIPPED): PR #485 squash-merged as cd6dbd8, v0.87.17. Pure domain under `app/src/modules/venta/domain/`: `factura-enlace.ts` (HMAC build/verify, strict canonical ids, 120-char cap, pre-crypto format checks, `timingSafeEqual` on the canonical text, short key = not found on verify / typed error on build), `factura-enlace-validez.ts` (30-day constant, fail-closed validity, boundary at exactly 30 days), `factura-publica.ts` (client visibility B01 + 9 digits, whitelist DTO, 500-line cap, mandatory labels). 44 new unit tests, venta+cliente 746/746, tsc/eslint clean, CI gate green. No runtime change (unwired). Decisions: `FACTURA_DEMASIADAS_LINEAS` stays local (venta error catalog frozen by a census test of 32 codes); a clock earlier than emission counts as invalid. Security lens (`review-risk`) deferred to T5, when the verifier is wired to a public route. NEXT: T4 (public ctx + repository read, integration + RLS tests; verify the `usuarioId` sentinel against the `ajustes_preferencias` policies).
- **L9** (2026-12-23, evidence — T4 SHIPPED): PR #487 squash-merged as 1ee1076, v0.87.18. `contexto-publico.ts` (public ctx: `esAdmin=false`, roles undefined, `usuarioId=0` sentinel; only `PREFERENCIA_USUARIO` reads `app.current_usuario_id` and ids start at 1, so 0 matches no row and no FK/audit write is needed), `factura-publica-repository.ts` (explicit select whitelist by id+empresaId+sucursalId, no `include`, reads `now()` in the same tx, returns plain data so the tx closes before PDF), `obtener-factura-publica.ts` (MAC first → zero DB calls on forged/malformed links, then read, then `evaluarValidezEnlace`; ONE `{ ok: false }` for every failure). Evidence: 21 unit + 11 integration tests (cross-tenant swap, sucursal mismatch, ANULADA, CANCELADA, anonymized, empresa inactive, revoked, 29 vs 31 days, B01/B02 client rule, JSON has no cashier/phone/address/cédula/saldo), full integration 819/819, `rls:verify` OK, independent `gentle-ai-verify` (Risk: item 2) no merge-blocking findings, CI gate green. The `review-risk` lens was UNAVAILABLE (needs a review lineage; not retried). Process note: the worker wrote code before tests (RED only checked afterwards by moving files aside). Fix applied from the verifier: the four reads run sequentially (pg 8 + adapter-pg concurrent-query deprecation) and the revocation lookup also filters by sucursalId.
- **L10** (T5 carry-overs from the T4 verifier, binding): (a) the route MUST catch database errors/timeouts from `obtenerFacturaPublica` and return the SAME generic 404 (a 500 would be an oracle), with a test; (b) the route must NEVER pass `ahoraFallback` (S6 DB-clock rule); (c) consider `estado: "APLICADO"` on the COBRO pagos filter in the repository (voided payment could skew `metodoPago`); (d) T5 also owns: proxy early-return for `/f/*` before `createProxyClient`, the S9 headers, flag `FACTURA_PDF_PUBLICO`, privacy v1.5 in the same PR, Vercel Firewall rule as precondition, public smoke entry, and a `gentle-ai-verify` pass (Risk: item 2/3).
- **L11** (2026-12-23, evidence — T5a/T5b SHIPPED, flag OFF): T5a PR #489 (67f32b4, v0.87.19): `factura-publica-pdf.ts` pdfkit builder (A4, Helvetica, uncompressed stream, mandatory labels, Santo Domingo timestamp, money as strings), 7 tests, RED first. T5b PR #490 (bbcd32d, v0.87.20): route `GET /f/[segmento]` (nodejs, force-dynamic; flag `FACTURA_PDF_PUBLICO` default OFF; every failure = ONE byte-identical 404; success headers no-store/no-referrer/noindex/nosniff/attachment `factura.pdf`, no cookies), `src/lib/factura-enlace-config.ts` (keys `FACTURA_LINK_KEY_VERSION`, `FACTURA_LINK_KEY_<ID>`, optional `FACTURA_LINK_KEY_PREVIOUS_VERSION`), proxy early-return for `/f/` before any Supabase call, privacy 1.4 -> 1.5 (new section 9), public smoke checks of the safe 404. Independent `gentle-ai-verify` (Risk: items 2/3): no merge-blocking findings. CI gate green. Production: deploy READY (systemfact-fxnb73clr); first smoke 10 passed / 4 failed ONLY because the smoke user had not accepted privacy 1.5 (expected re-acceptance gate; the owner had accepted as DEMO-admin, the wrong account). Fixed with the documented SQL (prod-smoke.md deploy checklist) for `DEMO-prod-smoke` (user 6, empresa 5) and, with the owner's OK, `DEMO-demo-operador` (user 7): privacidad 1.5 only. Smoke re-run: 14 passed / 0 skipped (incl. both `/f/` 404 checks). Demo lane run 51440844330: 5 passed / 0 skipped; NCF counters B01 83->84, B02 190->191, B04 276->277 (exactly +1 each). `DEMO-e2e-automation` (user 5) has NOT accepted 1.5: do it by SQL before its next use.
- **L12** (2026-12-23, STATUS before enabling the flag): the feature is deployed but INERT (flag OFF, QR still points to the authenticated page). To turn it on: (1) generate `FACTURA_LINK_KEY_<ID>` (>= 32 random bytes, base64url) + `FACTURA_LINK_KEY_VERSION` in Vercel env; (2) owner creates the Vercel Firewall rate-limit rule on `/f/*` (suggested: 20 req / 60 s per IP, deny 429); (3) measure PDF cold start on the real plan; (4) T6 (receipt QR switch, server-minted URL, HTML + ESC/POS) and T7 (admin revoke action + journey E2E) must ship first; (5) then set `FACTURA_PDF_PUBLICO=true`. Open optional items: L10(c) `estado: "APLICADO"` filter on COBRO pagos; TCP adapter fixes (H1/M2/M5/M6) before wiring a printer; L3 DB CHECK; a11y.
- **L13** (2026-12-23, evidence — T6 and T7 SHIPPED, ALL CODE TASKS DONE, flag still OFF): T6 PR #493 (b29509e, v0.87.21): the receipt QR (HTML + ESC/POS) encodes the server-minted `<APP_PUBLIC_ORIGIN>/f/<segment>` ONLY when `FACTURA_PDF_PUBLICO=true` with valid keys and origin; any misconfiguration => the old QR (never an unsigned link); flag OFF receipts unchanged (pinned by tests). The link signs the INVOICE's own sucursalId through the new tenant-scoped read `leerSucursalDeFacturaEnTx` (the worker found that using the reprinting user's branch would give a dead link). Known edge (verifier WARNING): with the flag ON that branch read has no try/catch, so a DB error there fails the print action instead of falling back to the old QR. T7 PR #494 (9f56106, v0.87.22): admin-only server action `revocarEnlaceFacturaAction` (role checked from the DB via `tieneRolPermitidoEnTx(ROLES_ADMIN_ONLY)` inside the tx, before any read/write; `suscripcion: "omitir"` like sibling privacy actions), insert into `FACTURA_ENLACE_REVOCADO` with the invoice's own sucursalId, idempotent, ONE audit row (`ACTUALIZAR` / `FacturaEnlace`) only when newly created, button for admins with a confirm step (hidden for non-admins and in print). Evidence: integration 10 tests; full integration 829/829; `rls:verify` OK; independent `gentle-ai-verify` (Risk: item 2) no merge-blocking findings for T6 and T7; CI gate green INCLUDING the new journey `e2e/factura-revocar-enlace.spec.ts` in the E2E lane (no skips); unslop: no noticeable findings. Production: deploys READY (systemfact-2h6om6d7i for T6, systemfact-nmjwddnty for T7), prod smoke 14 passed / 0 skipped after each.
- **L14** (2026-12-23, REMAINING BEFORE ENABLING, owner/ops): (1) Vercel Firewall rate-limit rule on `/f/*` (suggested 20 req / 60 s per IP, deny 429) — owner; (2) env in Vercel: `FACTURA_LINK_KEY_VERSION`, `FACTURA_LINK_KEY_<ID>` (>= 32 random bytes, base64url), `APP_PUBLIC_ORIGIN` (https origin, no path); the agent cannot read or edit the example env file (it carries an unrelated owner change), so the owner documents them there; (3) measure PDF cold start on the real Vercel plan; (4) optional hardening: try/catch + fallback around `leerSucursalDeFacturaEnTx`, `estado: "APLICADO"` filter on COBRO pagos in the public read (L10c), a "by design" comment on `suscripcion: "omitir"` in `actions.enlace.ts`; (5) `DEMO-e2e-automation` (user 5) must accept privacy 1.5 by SQL before its next use; (6) then set `FACTURA_PDF_PUBLICO=true`, print one receipt, scan the QR with a phone, verify the PDF downloads, revoke it, verify the link now answers 404. Other open items from the 2026-12-23 audit: TCP adapter H1/M2/M5/M6 before wiring a printer; L3 DB CHECK `montoRecibido >= monto`; a11y items.
- **L15** (2026-12-24, evidence — FEATURE LIVE IN PRODUCTION, flag ON, phone-verified): enable-readiness audit (read-only explorer) found no code blocker; fixes/tests shipped first: PR #496 (c66dd12, v0.87.23) `estado: "APLICADO"` filter on COBRO pagos in the public read (L10c closed); PR #497 (b369530) full-chain integration test (real route + config loader + use case + DB + PDF: 200 + headers + `%PDF`; flag off / forged MAC / wrong sucursal / unknown version / revoked / 31 days / CANCELADA / ANULADA all the SAME byte-identical 404; 7/7); build check: Turbopack bundles pdfkit's Helvetica metrics into the route chunks, no tracing gap for `/f/`. The audit also corrected two assumptions: Pago DOES have `estado`, and a try/catch around `leerSucursalDeFacturaEnTx` would not help (a Postgres error aborts the whole transaction) so that hardening was dropped. Ops: Vercel Firewall rule `factura-pdf-rate-limit` (path starts with `/f/`, fixed window, 20 req / 60 s, key ip, 429) created by the owner; first saved with value "Type /f/" (my instruction wording), found by `vercel firewall rules inspect --json`, fixed by the owner, re-verified live (`/f/`, valid, no pending changes). Env set in Production only by the agent via CLI without printing the key: `FACTURA_LINK_KEY_V1`, `FACTURA_LINK_KEY_VERSION=v1`, `APP_PUBLIC_ORIGIN=https://systemfact.vercel.app`, then `FACTURA_PDF_PUBLICO=true`; redeploys READY; prod smoke 14 passed / 0 skipped each time. `DEMO-e2e-automation` (user 5) accepted privacy 1.5 by corrected SQL (privacidad only). First real phone test found two UX defects (not security): the on-screen QR was 96 px with no quiet zone for an ~87-char link (not scannable) and the revoke confirmation was a tiny grey line. PR #498 (b43e729, v0.87.24): public-link QR 176 px + 4-module quiet zone (HTML), module size 5 clamped to 576 dots (ESC/POS), visible green revoke notice; old link rendering/bytes unchanged; CI gate + E2E green. Final phone test (owner, second screen): QR scan opens the PDF; revoke with the button then the SAME link answers 404 (also verified by the agent with curl against production for revoked invoice 174: 404 no-store noindex, identical to a forged link). Demo invoices 174 and 175 are now revoked (permanent, demo data). Lesson: the pre-commit review can print a provisional FAILED line before its final PASSED; read the log before concluding.
- **L16** (2026-12-24, REMAINING, all optional): PDF cold start / duration on the real plan not formally measured (the phone download felt immediate); the owner should add `FACTURA_LINK_KEY_VERSION`, `FACTURA_LINK_KEY_<ID>` and `APP_PUBLIC_ORIGIN` names to the example env file (the agent cannot read or edit it); rate limit is per IP and per region: raise it if shared-network customers ever get 429; TCP printer adapter fixes (H1/M2/M5/M6) before wiring a real printer; DB CHECK `montoRecibido >= monto`; a11y items; key rotation procedure = add `FACTURA_LINK_KEY_<NEW>` + set `FACTURA_LINK_KEY_VERSION` to the new id + `FACTURA_LINK_KEY_PREVIOUS_VERSION` to the old one; removing the previous key kills links issued with it.
