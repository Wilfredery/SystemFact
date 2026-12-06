# legal-lawyer-review — what a Dominican lawyer must check

The app text (`/privacidad`, `/terminos`, v1.1 since 2026-12-06) was drafted by the engineering side, not by a lawyer. This is the list to hand over when a lawyer is available. "Verified" means checked against the code or the provider documents; everything else is a legal judgement call.

## Verified by engineering (do not re-litigate unless the code changes)

- Only strictly necessary Supabase auth cookies (`sb-*`) are set; no analytics, pixels, session recorders or third-party scripts; fonts are self-hosted at build time (`next/font`).
- No runtime AI, no user uploads, no marketing email, no subscriptions, no minors targeted.
- Login attempts store the typed username and the IP address (disclosed in the privacy notice).
- Fiscal documents are never deleted (`CANCELADA`/`ANULADA`); master data is deactivated (`activo=false`). No anonymization code exists yet (slice C).
- Supabase: its Terms of Service v3 (effective 2026-08-01) incorporate the DPA by reference; no separate signature (source: supabase/supabase PR #48525 and supabase.com/legal/customer-resources/data-processing-addendum).
- Vercel: its DPA applies to Pro and Enterprise plans only (vercel.com/legal/dpa). The plan in use must be confirmed (see slice B).

## Boss answers (2026-12-05) and what is left for the lawyer

The boss (not a lawyer) answered the 13 questions; the full record is `docs/legal-boss-answers.md`. Text 1.1 applies them.

- **Answered by the boss, applied or confirmed, no lawyer needed unless noted:** Q1 (roles confirmed, no written processor agreement), Q2 (name AND cedula/RNC shown, required in 1.1), Q4 (30 days, written in 1.1; calendar vs business days, a written procedure and a request register are still unanswered), Q6 (anonymize what has no fiscal need, keep fiscal documents), Q9 (cap enforceable; city named as Santo Domingo, Distrito Nacional, owner default), Q10 (fiscal disclaimer fits), Q11 (no cookie banner), Q12 (acceptance log is live).
- **Lawyer only (the boss answer is ambiguous or incomplete):** Q3 (consent), Q5 (retention: owner decided to keep everything forever, including login-attempt IPs; 1.1 says so plainly; confirm it is acceptable), Q7 (what to tell or obtain for foreign hosting), Q8 (incident deadline and authority), Q9 (confirm the cap and the chosen city), Q13 (refund/cancellation terms, tax-inclusive prices).
- **Still placeholders until before the first sale:** legal name, cedula/RNC and contact email in `legal-documents.ts` (`pnpm check:legal-entity` stays red until then).

## Questions for the lawyer

1. **Roles.** Is the split right: each company = data controller of its clients' data; SystemFact = processor for that data and controller of its users' account data? Is a written processor agreement between SystemFact and each company needed, and should it be part of the terms?
2. **Identity of the controller.** Ley 172-13: what must the notice show (name, tax id, address)? Today only name and contact email are required; tax id and address are optional until the service is charged. Is that enough for the free/demo stage?
3. **Legal basis and consent.** Is contract performance plus legal obligation enough for client PII entered by companies, or is a consent/notice duty for the companies' own customers needed (and who gives it)?
4. **Rights procedure.** Response deadlines for access, rectification, update, suppression and objection; whether a written procedure and a register of requests are required.
5. **Retention.** Exact period fiscal documents (NCF, 607/608 support) must be kept; the notice deliberately says only "el plazo que exige la normativa fiscal". Also retention of login-attempt rows (IP) and audit rows.
6. **Erasure vs fiscal retention.** Confirm the design for slice C: anonymize personal data with no fiscal need, keep fiscal documents intact.
7. **Cross-border transfers.** Verified 2026-11-22: the Supabase database is in `us-east-2` (United States, free plan); the owner confirmed on 2026-11-22 that BOTH Supabase and Vercel are on free plans (Vercel Hobby: its DPA covers Pro and Enterprise only, and Hobby is meant for non-commercial use). Before selling the service: move Vercel to Pro; consider a paid Supabase plan for backups and no inactivity pause. The Vercel region is still unread (the connector needs team re-authorization). The privacy notice already says data is stored in the United States. Does Ley 172-13 restrict or condition the transfer, and does the notice have to say so?
8. **Breach notification.** Any Dominican duty to notify the authority or the data subjects, and the deadline. (The checklist's 72 hours is a GDPR figure.)
9. **Liability cap and jurisdiction.** Is a cap of the amount paid in the last 12 months enforceable in the Dominican Republic? The carve-outs for fraud, gross negligence and non-waivable rights are already in; is anything missing? Is "tribunales competentes de la República Dominicana" enough, or must a city/court be named?
10. **Fiscal disclaimer.** Terms section 4 puts correctness of NCF, 607 and 608 on the company's data. Check against DGII rules for invoicing software (including electronic invoicing, e-CF, if it applies).
11. **Cookies stance.** Confirm that strictly necessary cookies need no consent banner under Dominican law, and that disclosure in the privacy notice is enough.
12. **Acceptance evidence.** Is a logged acceptance of the terms at first login (version + UTC timestamp, slice C) needed or advisable for a B2B tool with operator-created accounts?
13. **Pricing and consumer rules.** Before charging: refund and cancellation terms, tax-inclusive price display, and whether consumer-protection law applies to a B2B service.

## Files the lawyer should read

- `app/src/app/(legal)/privacidad/page.tsx`, `app/src/app/(legal)/terminos/page.tsx`
- `app/src/modules/legal/domain/legal-documents.ts` (versions, publisher identity)
- `odd/tasks/legal-compliance-pages.md` (what was built and why)
