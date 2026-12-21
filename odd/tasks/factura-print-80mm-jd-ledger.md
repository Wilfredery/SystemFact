# Judgment Day ledger — factura-print-80mm (FROZEN, round 1)

- target: `odd/tasks/factura-print-80mm.md` (immutable target at judgment time)
- round: 1
- judges: jd-judge-a (task mxxnz2sb-1-fc78), jd-judge-b (task mxxnz2sh-2-ikix), launched blind and in parallel, identical scope
- skill resolution: paths-injected (security-audit SKILL.md passed to both)
- ID map: merged findings numbered JD-A-001..JD-A-007; JD-A-001..JD-A-003 = confirmed severe (both judges), JD-A-004..JD-A-007 = confirmed warnings (both judges), JD8/JD9/JD10/JD11 of the raw judge outputs = suspect/info rows (not actionable per JD contract)

## Confirmed severe (both judges) — authorized for round-1 correction

- **JD-A-001** [CRITICAL, fixed] Spec mandates e-CF-only fiscal elements (`AUTORIZADO POR DGII`, `e-NCF E32…`, `Código de Seguridad`, `Fecha de Firma Digital`, DGII verification QR) on receipts for a system issuing classic 254-06 NCFs (B01/B02); `schema.prisma` stores no e-CF fields; the printed receipt would misrepresent a fiscal document or leave S3 unsatisfiable. [A:33-55/75-80, B:36-55/76-81]
- **JD-A-002** [CRITICAL, fixed] Phase 1 transport contradiction: ESC/POS byte output with native `GS (k` QR has no consumer when printing goes through the browser print dialog → Windows driver; QR and cut never reach paper; the S4 QR scan check needs a rendered QR that the no-JS-QR-library claim excludes; the HTML rendering path is undefined. [A:99-104, B:99-110]
- **JD-A-003** [CRITICAL, fixed] Shared DTO `FacturaParaImpresionVista` cannot supply required receipt fields: payment method, amount tendered, `CAMBIO` (not derivable; MetodoPago EFECTIVO-only, Pago has no tendered amount), item codigo/codigoBarras, barcode payload, customer phone/address; widening the shared read risks the non-regression constraint. Severity contested (judge-a WARNING, judge-b CRITICAL); defect confirmed by both. [A:43-46/78-79/102-104, B:30-86]

## Confirmed warnings (both judges) — parent-authorized corrections (owner: fix all)

- **JD-A-004** [WARNING, fixed] Missing NCF expiry date and CANCELADA/ANULADA state banners required by the approved lane; B01 receipt underspecified.
- **JD-A-005** [WARNING, fixed] Fixed rate-marker letter table violates the parameters-from-DB rule; behavior for unexpected rates undefined.
- **JD-A-006** [WARNING, fixed] Task plan under-covers S2/S5: adapter fallback tests deferred, VirtualPreviewAdapter named with no interface, verSaldo role degradation undefined, reprint no-NCF-mint untested.
- **JD-A-007** [WARNING, fixed] Phase 2 SSRF guard list too thin: no DNS pinning, no loopback/link-local/metadata block, no port allowlist, no timeouts/payload caps, no tenant scoping or audit logging; `127.0.0.1:9100` example conflicts with LAN-only.

## Suspect (one judge only — recorded, not auto-fixed)

- **S1** (judge-a only) `@page { margin: 12mm }` in FacturaPrintScreen's inline print CSS would clash with an 80mm preview `@page` if the preview is a modal on the same document; recommend a separate route with its own `@page`.

## Info / suggestions (not actionable)

- **I1** 32/42 columns is 58mm Font A; 80mm ≈ 48 cols Font A (64 Font B). Width should be a printer setting.
- **I2** `docs/FacturaPrint.md` duplicate can drift; keep as read-only snapshot.
- **I3** No `.env.example` key names; formatter module location not pinned.

## Status

- Round-1 correction AUTHORIZED by owner (2026-12-21): fix all confirmed findings (JD-A-001..JD-A-007). Severe dispatch = JD-A-001..JD-A-003; warnings ride as parent-authorized corrections.
- Owner also requested a design canvas to review the paper receipt visually before implementation.
- Round-1 corrections applied 2026-12-21 (docs-only; spec `odd/tasks/factura-print-80mm.md`, Log L5): JD-A-001..JD-A-007 marked `fixed`. S1 and I1–I3 untouched (out of scope).
- Scoped re-judgment round 1 (2026-12-21): jd-judge-a (mxxoonwb-4-tqyz) and jd-judge-b (mxxoonwh-5-fams), blind and parallel, over the 3 frozen rows + fix delta → ALL `verified`, no regressions: {"resolutions":[{"id":"JD-A-001","outcome":"verified"},{"id":"JD-A-002","outcome":"verified"},{"id":"JD-A-003","outcome":"verified"}]}.
- Final verification (docs-only): ledger rows JD-A-001..JD-A-007 all `fixed`; spec section order intact (Context → Paper format → Scope and data decisions → Specs → Implementation decision → Tasks → Constraints → Log), Log L5 present, temp dispatch files removed.

JUDGMENT: APPROVED ✅ (round 1, no severe rows survive, both judges corroborate)

Remaining before implementation: owner design-canvas review of the 80mm receipt (owner request, Log L5); QR optional decision on the canvas.
