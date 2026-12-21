# Factura print 80mm — thermal receipt printing (ESC/POS + virtual preview)

> **Status:** ODD feature spec. Judgment Day round-1 corrections applied 2026-12-21 (JD-A-001..JD-A-007, see Log L5). Design canvas pending owner review before implementation.
> Authoritative copy: this file. Read-only reference copy in
> `docs/FacturaPrint.md`. Keep SEPARATE from `odd/tasks/factura-print.md`,
> which owns the existing browser-print invoice view. Two print lanes, two
> docs, no shared edits. Specs below; read all sections until `## Log`.

## Context — what already exists and must not regress (added 2026-12-21)

- **Browser-print lane (works; owner-approved format):**
  `app/src/modules/venta/ui/FacturaPrintScreen.tsx` (spec
  `odd/tasks/factura-print.md`, T2) renders the fiscal invoice per DGII 254-06
  Art. 7/11 — denomination per type, NCF + expiry date, emisor/receptor
  identity, frozen lines, ITBIS desglosado, descuento before ITBIS (ADR-018),
  forma de pago — with `@media print` isolation so only the document prints.
  Owner, 2026-12-21: the exported PDF from this lane "looks pretty good".
- **Cash-close PDF lane:** `app/src/app/api/caja/cierre-pdf/` exports the
  daily close as PDF.
- **Non-regression constraint:** the 80mm thermal lane is ADDITIVE. It must
  not change the invoice screen's layout, fiscal text, or print CSS. Receipt
  data (totals, ITBIS, NCF, emisor identity, payment state) must come from the
  same domain sources the invoice uses — never duplicate fiscal math in the
  receipt formatter (project rule: parameters from DB/domain, no hardcoded
  constants).

## Paper format observed (reference receipts, added 2026-12-21)

Photos of real Dominican 80mm thermal e-CF consumption invoices in `Factura/`
(factura1part1/2 = MERCA JUMBO, factura2 = GBC Farmacias, factura3 = Aprezio,
factura4 = OLE). Shared anatomy, top to bottom — **LAYOUT REFERENCE ONLY, not a fiscal spec** (JD-A-001: e-CF-only elements in items 1, 2, 7 and 9 are out of scope, see Scope). Target look for
the thermal lane:

1. **Header:** logo/business name (large), branch name, address, phone, `RNC:
   ...`, `AUTORIZADO POR DGII`.
2. **Issue data:** date/time (`dd/mm/yy hh:mm:ss`), then `e-NCF Numero:
   E320xxxxxxxx` (OLE prints `e-CF:`; some add `Factura No.: B0200000001`).
3. **Title:** `FACTURA DE CONSUMO ELECTRONICA` centered between dashed rules.
4. **Columns:** `DESCRIPCION | ITBIS | VALOR` under a dashed rule. Each item:
   qty `x` unit price on its own line, description next line, item code/EAN on
   a following line, and a **per-line rate marker letter** at the right edge
   (letters seen in the photos; the mapping is data-driven, see Scope > Rate markers) that the footer summary maps back.
5. **Totals:** bold `TOTAL A PAGAR` (with ITBIS total beside it), payment
   method + amount (`Efectivo`, `TARJETA CREDITO CARDNET EN LINEA`), `CAMBIO`.
   GBC adds `SUBTOTAL` and optional `DATOS DEL CLIENTE` block (name, phone,
   address) for identified customers.
6. **Tax breakdown:** `Items con D grabados con 18.00% ITBIS` / `ITBIS
   18.00%` / `TOTAL ITBIS`, plus the note `LA COLUMNA VALOR INCLUYE ITBIS`.
7. **Barcode:** Code128-style barcode with its digits printed beneath, often
   followed by the transaction timestamp.
8. **Footer texts:** returns/exchange policy, `Le Atendió: <name>`,
   `GRACIAS POR SU COMPRA`, marketing lines.
9. **Fiscal close between dashed rules (e-CF only, OUT OF SCOPE, JD-A-001):** QR code, `Código de Seguridad:
   <code>`, `Fecha de Firma Digital: dd-mm-yyyy hh:mm:ss`.
10. **Cut.** Paper is monospace, ~32–42 chars/line, no color.

Note: all five samples are **B02 consumption invoices**; the app must also
render **B01** (crédito fiscal) on paper — title, client RNC block and legal
phrasing differ per DGII, so the formatter takes the denomination from the
document type, not a hardcoded string.

## Scope and data decisions (JD round 1, 2026-12-21)

Authoritative for Phase 1. Where this section conflicts with the Specs, the paper-format reference or the Implementation decision, this section wins. Owner briefs in the Specs stay verbatim (see L1); amendments are noted beside them.

### Out of scope: e-CF-only artifacts (JD-A-001)

SystemFact issues classic DGII 254-06 NCFs (B01 / B02) and stores no e-CF fields (`schema.prisma`). Phase 1 MUST NOT print:

- `AUTORIZADO POR DGII`
- e-NCF `E32…` numbering (any e-CF series)
- `Código de Seguridad`
- `Fecha de Firma Digital`
- DGII verification QR

The photos are LAYOUT reference only, not a fiscal spec.

### Classic 80mm receipt content (Phase 1)

Printed top to bottom:

1. Business name, RNC, branch name, branch address, branch phone (emisor identity from the same source `FacturaPrintScreen` uses).
2. Date and time, `dd/mm/yy hh:mm:ss`, presented in `America/Santo_Domingo`.
3. `NCF: <serie>` and `Vence: <vigenciaFin>` (NCF expiry from the NCF sequence).
4. Denomination exactly as the `FacturaPrintScreen` map: B01 "Factura de Credito Fiscal", B02 "Factura de Consumo". Read from that map; never copied into the formatter.
5. Client block, B01 only: nombre + RNC, both mandatory. The pure layout builder returns a typed business error when either is missing; no B01 receipt renders. B02: client block omitted in Phase 1.
6. Fiscal state banner when not VIGENTE (see State banners).
7. Item columns `DESCRIPCION | ITBIS | VALOR` and rate markers (see Rate markers).
8. Totals, ITBIS summary and payment line (see Data decisions).
9. Cut: driver cut in the HTML lane; ESC/POS cut command in the byte renderer.

### State banners (JD-A-004)

Same semantics as `BannerEstadoFiscal`:

- `VIGENTE`: no banner.
- `CANCELADA`: banner "CANCELADA". No fiscal effect; not reported in 607.
- `ANULADA`: banner "ANULADA". Fiscal effect; reported in 608.

Banners print on reprint too.

### Rate markers (JD-A-005)

- Marker letters are DATA-DRIVEN. Each distinct rate in `desgloseItbis` takes the next letter from a presentation sequence, in first-appearance order.
- No hardcoded rate-to-letter table. The photo letters (`D`, `I2`, `C`, `E`) are not a mapping.
- The footer summary maps each letter back to its actual rate (e.g. `Items B grabados con 18.00% ITBIS`).
- An unexpected rate still renders: it gets the next letter and its own footer line. It never fails the print.
- Exento / 0% follows the same rule.

### Layout model and renderers (JD-A-002)

- `Recibo80Layout`: pure TypeScript data structure in `modules/venta/domain/`. No I/O, no React, no Prisma. Built from the read DTO. Holds header, columns, banners, rate markers and totals.
- Renderer interface seam (defined in T1): `Layout -> HTML` and `Layout -> ESC/POS bytes`. Both consume the same layout; neither re-derives fiscal math.
- HTML renderer: in-app preview route and browser print dialog to the Windows thermal driver. This is the Phase 1 user-facing transport.
- ESC/POS byte renderer: feeds the virtual emulator capture script (Phase 1 T2, verifiable without hardware) and the future TCP lane (Phase 2). Native `GS (k` QR exists only in this renderer.
- S4 QR scan check applies only if a QR is approved. With QR off, the check is "no QR element present".

### Barcode and QR (JD-A-001)

- Barcode: NOT in Phase 1. No DGII-mandated payload is defined for classic paper NCF.
- QR: OPTIONAL, pending the owner's canvas decision on a NON-FISCAL QR (for example, a link to the app's invoice view). It carries no fiscal claim. No QR prints until the owner decides.

### Data decisions (JD-A-003)

- `consultarFacturaParaImpresionAction` gets an ADDITIVE read of already-persisted fields only: `Producto.codigo`, `Producto.codigoBarras`, and the payment method from persisted `Pago` rows. No schema migration in this feature.
- `FacturaPrintScreen` does not consume the new fields; its output must stay identical (non-regression).
- `codigoBarras` is read but not printed in Phase 1 (no barcode).
- CAMBIO: OMITTED in Phase 1. Not derivable: `Pago` stores no tendered amount and `MetodoPago` is EFECTIVO-only today. Future work, pending a tendered-amount schema change in its own migration commit.
- Payment line prints only what is persisted (today: `Efectivo`).
- Customer phone and address: not added in Phase 1. The B01 client block prints nombre + RNC only.
- Role degradation: when `saldo` is null (Despachador role), the payment section prints the persisted payment method only. No saldo line.

## Specs

- **S1** (owner, 2026-12-21, verbatim): "I have the export .pdf which the
  format looks pretty good, but we need to ad that context in the .md that I
  gave u so the use can print it too" — i.e. the thermal receipt lane must
  reuse the already-approved invoice data/format so the user can also print on
  the 80mm printer.
- **S2** (brief, verbatim): "Decouple receipt generation from transport using
  a printer adapter interface: `EscPosTcpAdapter` (sends raw ESC/POS bytes to
  a host/port: printer target from admin settings, host+port) and
  `VirtualPreviewAdapter` (dry-run / emulator mode that renders the receipt
  locally without hardware). Keep existing browser/PDF printing working if
  present."
- **S2 amendment** (JD-A-007, 2026-12-21): the `127.0.0.1:9100` example is replaced by "printer target from admin settings, host+port". `127.0.0.1` is kept ONLY as the local emulator capture endpoint (dev/QA, clearly not a printer target). The original brief stays verbatim in L1.
- **S3** (brief, verbatim): "Support 80mm receipt formatting matching
  Dominican e-CF / e-NCF consumption invoices: Header (business name, RNC,
  branch, address, phone, date/time, `e-NCF`, `FACTURA DE CONSUMO
  ELECTRONICA`); Columns (`DESCRIPCION`, `ITBIS`, `VALOR`) with fixed-width
  alignment and safe wrapping; Tax breakdown (ITBIS summary, totals, payment
  method, change); Footer (security code, digital signature date, QR code,
  barcode, cut command)."
- **S4** (brief, verbatim): "Add a virtual verification workflow for local
  dev/QA: an in-app receipt preview modal/route (80mm width,
  monochrome/high-contrast toggle, QR scan check); optional local TCP/ESC-POS
  emulator support (or test script that captures raw ESC/POS output and
  renders it)."
- **S5** (brief, verbatim): "Add unit/integration tests covering column
  alignment, tax math/formatting, QR payload presence, and adapter
  fallback/error handling."

## Implementation decision (2026-12-21, agent recommendation to owner)

**Audit finding (decisive):** the app runs on Vercel (serverless); a
`EscPosTcpAdapter` opening a TCP socket to a LAN printer (`192.168.x.x:9100`)
would never reach hardware from the cloud. The TCP lane only becomes real with
self-hosting or a local print-agent.

**Phased plan (recommended):**
- **Phase 1 (build now):** `Recibo80Layout` pure domain model (see Scope > Layout
  model and renderers) with two renderers: HTML for the preview route and browser
  print, and ESC/POS bytes for the emulator capture and the future TCP lane.
  Consumes the SAME read DTO as `FacturaPrintScreen` (`consultarFacturaParaImpresionAction`,
  additive read only, see Scope > Data decisions): one source of truth, no
  duplicated fiscal math; reprint never mints an NCF. Printing goes through the
  browser print dialog to the Windows-installed thermal driver. Preview is a
  separate route with its own 80mm `@page`.
- **Phase 2 (deferred until a network printer exists):** `EscPosTcpAdapter`
  with the SSRF guard list below (JD-A-007). The printer target is a per-sucursal
  DB setting (host + port), writable only by an admin role and scoped by
  `empresaId` + `sucursalId`.
  - **Pin the IP:** resolve the host via DNS, validate every resolved address,
    then connect to the pinned IP (anti-rebinding).
  - **Block** loopback, link-local, metadata (`169.254.0.0/16`, including
    `169.254.169.254`), unspecified and multicast ranges, IPv4 and IPv6. Allow
    RFC 1918 private ranges only (LAN-only).
  - **Port allowlist:** 9100 by default; any other port needs a reviewed change.
  - **Timeouts and caps:** connect and write timeouts; payload size cap.
  - **Audit:** an audit-log entry on every printer-target change (append-only).
  - **No error echo:** no raw socket or Prisma errors reach the client.
  - **`127.0.0.1` is never a printer target.** It appears only as the local
    emulator capture endpoint (dev/QA, Phase 1 T2).
- **Phase 3 (deferred):** tiny local print-agent on the POS machine if silent
  one-click printing is ever needed.

Preview route stays auth-gated with the tenant filter (`empresaId`), reusing
the existing read action's authorization.

## Tasks (Phase 1 unless noted)

| ID | S# | Route |
|----|----|-------|
| T1 ✅ | S3, S2 (seam) | DONE (commit: domain slice): `Recibo80Layout` pure domain model in `modules/venta/domain/recibo80.ts` (19 tests) + `recibo80-escpos.ts` byte renderer (18 tests), data-driven rate markers, state banners, B01 client block, NCF expiry; QR payload in scope per L7. |
| T2 ✅ | S2, S4 | DONE (commits: route slice + escpos slice): preview ROUTE `/venta/recibo80/[facturaId]` with its own scoped print CSS and `@page` 80mm (invoice lane untouched, asserted by test); HTML renderer island + non-fiscal QR (`qrcode.react`); ESC/POS byte renderer + `tools/recibo80-emulador.ts` capture/render (verifiable without hardware). Auth-gated via the existing read action, `empresaId`-filtered. |
| T3 ✅ | S5 | DONE across slices (owner accepted partial S5: adapter fallback/error tests deferred to T4, L5): column alignment/wrapping at parametrized width (domain tests at 48/32), markers derived from `desgloseItbis`, NCF expiry present, state banners on reprint (layout renders them regardless of print count), QR payload presence (byte + DOM level), reprint-does-not-mint-NCF covered by the read-only action + integration suite (5/5 green incl. foreign-tenant fail-closed and role degradation); preview auth gate inherited from the action (integration S5 case). |
| T4 🔄 | S2 | REOPENED (Phase 2, owner decision L9 2026-12-21): `EscPosTcpAdapter` transport with the hardened SSRF guard list, tested against the local emulator capture endpoint (127.0.0.1, the ONE permitted loopback target). SLICE 1 = adapter + guards + tests. The per-sucursal settings storage/admin UI/audit-log slice stays EXPLICIT until the owner owns a network printer (no speculative settings surface). Adapter fallback/error tests (S5) land with slice 1. |

## Constraints

- Do not hardcode printer IPs or secrets (env/settings only; `.env.example`
  gains keys, never secrets).
- Follow SystemFact's existing conventions: modular monolith (ADR-013), pure
  `domain/`, strict TypeScript, Decimal for money, Conventional Commits.
- Keep the existing browser/PDF lanes untouched (see Context).
- Before implementing: read `odd/tasks/factura-print.md` and
  `docs/05-modulosFact.md`, write the plan + expected checks, then one PR.

## Log

- **L12** (2026-12-21) Journey E2E for the receipt lane landed per the verify-loop rule (L11 owner acceptance in production): `app/e2e/recibo80-print.spec.ts` mirrors the invoice-print journey (real-DB B02 invoice of the E2E user's company, receipt text assertions, non-fiscal QR + caption, `Le Atendió`, fiscal-truthfulness, `@page` 80mm print isolation, sentinel negative `/venta/recibo80/999999999`, plus a data-dependent CANCELADA banner case). Local run evidence: the DB precondition query passes, but all 3 tests SKIP because `E2E_PASSWORD` is unset in this environment (same `test.skip` guard as the sibling); the browser journey was NOT executed locally, PR CI (local Supabase stack, assert-no-skips) is the first real run. tsc and eslint clean; unit suite 9/9.
- **L11** (owner, 2026-12-21): owner checked the receipt IN PRODUCTION (demo invoice /venta/recibo80/167): "I checked the invoice. That was talking about" — ACCEPTED. Per the verify-loop rule, the journey E2E for the receipt screen is now DUE before the next feature ships. Owner asked for the next recommendation.
- **L10** (2026-12-21, Phase 2 slice 1 shipped): PR #450 merged (25c0d7d, CI 9/9 incl. bump guard), version `0.85.0 → 0.86.0` (feat → MINOR, bump in the PR's final patch commit), prod deploy `systemfact-errd2akre` verified fresh via `vercel ls`, prod-smoke 12 passed, prod-demo green, tag `v0.86.0` + GitHub Release. TCP adapter reliability hardened post-review: addresses tried in resolution order (AAAA-first vs IPv4-only printer) and success = completed WRITE (ESC/POS printers close right after receiving the job). T4 remains OPEN: the settings-storage/admin/audit slice waits for the owner's real network printer. Local `vercel ls` check after every deploy is now a standing step (the first Phase 1 deploy silently did not land).
- **L9** (owner, 2026-12-21): release chain completed — PR #448 merged (d5624a2), PR #449 (smoke expectation) merged, prod deploy `systemfact-4fmh109q5` verified live, prod-smoke 12 passed/0 skipped, tag `v0.85.0` + GitHub Release published, prod-demo lane 5/5 with the CSP walk visiting `/venta/recibo80/165` in production. Owner checked nothing yet in production (will self-check with guidance). Owner then ordered: "When u finish with everything, process with the phase 2" — T4 reopened: build the transport + SSRF guards + tests now (verified against the local emulator endpoint); the settings storage/admin slice waits for real hardware, no speculative surface.
- **L8** (2026-12-21, implementation): Phase 1 implemented on `feature/venta-factura-print-80mm`. U1 domain layout+markers+wrapping (19 tests) by worker mxxqc69p-6-13b2 + parent census fixes; U2 additive read (`Producto.codigo`, `metodoPago` = single distinct persisted method, Pago↔Venta via `Pago.facturaId` schema:643) by worker mxxql1ku-7-k0hd, integration suite 5/5 green on real Postgres (incl. foreign-tenant fail-closed, CANCELADA read, role degradation, no-pagos → null); U3 preview route + island + QR `qrcode.react` 4.2.0 (9 tests) by worker mxxqtul8-8-lale; U4 ESC/POS byte renderer + `interpretarEscpos` + `tools/recibo80-emulador.ts` (18 tests) by worker mxxr1hyg-9-0h0i (worker corrected the QR module-size function to `0x43` per Epson GS ( k — parent-reviewed and accepted). Unit suites green (factura-print 16, recibo80-print 9, domain 111), `tsc` clean. NOT done in Phase 1: Phase 2 TCP transport; E2E journey for the new screen (runs with the owner's first manual check per the verify-loop rule); on-hardware ESC/POS/QR validation (Phase 2 device tuning). Version bump 0.85.0 in this PR.
- **L7** (owner, 2026-12-21): owner chose artboard `02-b02-con-qr-no-fiscal.html` on the design canvas — the NON-FISCAL QR (app invoice-view link) is APPROVED; T1/T3 reopened to include the QR payload. Canvas handoff received: implement in the real stack, tokens from `design/system.md`, no artboard HTML copied verbatim. No receipt QR claims fiscal validity: the payload is the app URL of the invoice page, labeled as such.
- **L1** (original brief, received 2026-12-21, verbatim): "Implement 80mm
  thermal receipt printing (ESC/POS + virtual preview mode) for SistemaFact
  without requiring a physical printer. Requirements & architecture: 1.
  Decouple receipt generation from transport using a printer adapter
  interface: `EscPosTcpAdapter` (sends raw ESC/POS bytes to a host/port, e.g.
  `127.0.0.1:9100`, configurable via env/settings); `VirtualPreviewAdapter`
  (dry-run / emulator mode that renders the receipt locally without hardware).
  Keep existing browser/PDF printing working if present. 2. Support 80mm
  receipt formatting matching Dominican e-CF / e-NCF consumption invoices:
  Header (business name, RNC, branch, address, phone, date/time, `e-NCF`,
  `FACTURA DE CONSUMO ELECTRONICA`); Columns (`DESCRIPCION`, `ITBIS`,
  `VALOR`) with fixed-width alignment and safe wrapping; Tax breakdown (ITBIS
  summary, totals, payment method, change); Footer (security code, digital
  signature date, QR code, barcode, cut command). 3. Add a virtual
  verification workflow for local dev/QA: An in-app receipt preview
  modal/route (80mm width, monochrome/high-contrast toggle, QR scan check);
  Optional local TCP/ESC-POS emulator support (or test script that captures
  raw ESC/POS output and renders it). 4. Add unit/integration tests covering
  column alignment, tax math/formatting, QR payload presence, and adapter
  fallback/error handling. Constraints: Do not hardcode printer IPs or
  secrets. Follow SistemaFact's existing project conventions, TypeScript
  types, and spec/architecture docs. Inspect the repo first and propose a
  brief plan before modifying files."
- **L2** (owner, 2026-12-21): "…I have the export .pdf which the format looks
  pretty good, but we need to ad that context in the .md that I gave u so the
  use can print it too" — added the Context section naming the existing lanes
  and the non-regression constraint; renamed `FacturaPrint.md.txt` →
  `FacturaPrint.md`; restructured as Specs/Tasks/Log for ODD promotion.
- **L3** (owner, 2026-12-21): owner pointed to real receipt photos in
  `Factura/` as the paper-format reference; added "Paper format observed"
  section (anatomy of the 5 photos, incl. per-line rate markers, DATOS DEL
  CLIENTE variant, B01-vs-B02 note).
- **L4** (owner, 2026-12-21): asked to record the implementation
  recommendation/decision in this doc. Added "Implementation decision" section
  (Vercel-vs-LAN finding, phased plan, SSRF guard requirement) and re-cut the
  task table: formatter + preview first, TCP adapter deferred to Phase 2.
- **L6** (2026-12-21) Owner requested a design canvas before implementation. Created `design/factura-print-80mm/` with three artboards: `01-b02-clasica-sin-qr.html` (classic-NCF baseline, no QR), `02-b02-con-qr-no-fiscal.html` (optional non-fiscal QR to the invoice view), `03-b01-credito-fiscal.html` (B01 client block + CANCELADA banner variant). Owner decides the QR on this canvas; JD verdict: APPROVED (round 1).
- **L5** (2026-12-21) Judgment Day round-1 corrections applied (ledger JD-A-001..JD-A-007): e-CF artifacts declared out of scope (classic 254-06 NCF receipt), layout-model + two-renderer transport defined, DTO data decisions recorded (no CAMBIO, no schema changes, graceful role degradation), NCF expiry + state banners + B01 fields added, data-driven rate markers, separate preview route with own `@page`, hardened Phase 2 SSRF list; owner authorized fixing all confirmed findings and requested a design canvas to review the receipt visually before implementation. Acceptance recorded: owner accepted partial S5 coverage in Phase 1; adapter fallback/error tests stay deferred to T4.
