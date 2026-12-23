# Factura PDF via QR — customer downloads the invoice on their phone

> **Status:** DESIGN ONLY, 2026-12-23. NO CODE until Judgment Day APPROVED + owner
> green light. High-risk (public, login-less read of personal data; schema; new
> privileged read path) → AGENTS.md "Judgment Day any design BEFORE building".
> Run the JD in its OWN single-topic session.

## Specs

- **S1** (owner, 2026-12-23, verbatim): "Is there a way to convert the QR into the
  invoice pdf that the user can download it? I think that way to use the QR its a
  good one ... Before do a check, recheck, audit and evaluate before implements,
  this step is very important."
- **S2** (owner decisions, 2026-12-23): link lifetime **30 days**; the public PDF
  shows the **client name only if the invoice has an RNC** (otherwise
  "Consumidor final"); **Judgment Day on the design first**.
- **S3** The QR on the 80mm receipt points to a public, login-less URL that
  returns the invoice as a PDF download. The existing authenticated
  `/venta/factura/[id]` page stays for logged-in users.
- **S4** Capability URL: random 256-bit token, stored HASHED (SHA-256), with
  `expiraEn` (emission + 30 days) and `revocadoEn`. The raw token only ever
  exists in the QR/URL.
- **S5** Narrow privileged read: ONE resolver token-hash → invoice id + empresaId,
  then the normal `withTenantTransaction` read with that ctx. NO service role,
  NO reuse of `app.is_bootstrap` (audit: it would widen a privileged switch).
  Must pass `pnpm rls:verify`; the runtime role stays NOBYPASSRLS.
- **S6** PDF content (customer-safe): company legal name/RNC/address, branch,
  NCF + type, emission date, lines, ITBIS per rate, totals, payment method.
  EXCLUDED: `saldo`, `descuentoAutorizadoPor`, costs, `nombreUsuario`, cashier
  name, client phone/address. Labelled as a copy/representation, NOT an e-CF.
- **S7** Revocation: link dies on `ANULADA`/`CANCELADA` invoice, on client
  anonymization/erasure, and by an admin action. Expired/revoked/unknown token →
  one identical generic 404 (no oracle).
- **S8** Abuse and leakage controls: per-IP and per-token rate limit; `Cache-Control:
  no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`; token never
  logged (hash only); no cookies (ADR-022).
- **S9** Privacy: `/privacidad` text and version (v1.4 → v1.5) updated in the SAME
  PR as the public route (AGENTS.md ADR-022 rule).
- **S10** Tests: domain (token/expiry), integration + RLS (no cross-tenant read,
  revoked/expired/anonymized), route handler (404 uniformity, headers), public
  smoke entry (`e2e-prod/public-smoke.spec.ts`), journey E2E (scan → download).

## Tasks (proposed PR sequence, strictly one at a time)

- **T1** Judgment Day on this design (fresh session). Commit: none.
- **T2** Migration (own commit): token hash, `expiraEn`, `revocadoEn` + RLS. Risk item 1.
- **T3** Domain + resolver + use case + route + proxy early-return. Risk items 2, 3.
- **T4** PDF builder (`pdfkit`, built-in Helvetica, pattern of `cierre-pdf.ts`).
- **T5** Privacy v1.5, public smoke entry, journey E2E.
- **T6** Point the receipt QR to the public route; ESC/POS parity.

## Open points for the JD

1. Resolver design for S5 without BYPASSRLS (SECURITY DEFINER function vs a
   dedicated non-tenant lookup table vs signed token embedding empresaId).
2. Is a printed link on paper acceptable under DGII for a "representation" copy
   (no in-repo rule found; owner decided no lawyer, 2026-12-10)?
3. Rate-limit store (per-instance only today; no Upstash/KV).
4. Vercel plan (free now) limits for PDF generation time/memory.

## Log

- **L1** (owner, 2026-12-23): "Is there a way to convert the QR into the invoice pdf
  that the user can download it? I think that way to use the QR its a good one,
  what do u think, BUT... Before do a check, recheck, audit and evaluate before
  implements, this step is very important. BTW, IM USING MY PHONE ..."
- **L2** (audit, 2026-12-23): no public tenant-read path, no token concept, no
  service role exists; `pdfkit` already used for caja close PDF; Option B
  (hashed per-invoice token) recommended over HMAC link and short code.
- **L3** (owner, 2026-12-23): chose 30 days, name-only-with-RNC, JD first, and
  "Do the fix and then run the design doc" (fix shipped as v0.87.15, PR #481).
