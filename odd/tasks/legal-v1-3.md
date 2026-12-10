# legal-v1-3 — pricing, trial, refunds, cancellation and business-day deadlines

Branch: `feature/legal-v1-3` from fresh `master` (after #321/#322). Boss round-3 answers +
owner clarifications of 2026-12-10 (`docs/legal-boss-answers.md`).

## Specs

- S1: B6 (owner-confirmed): US$ 10.00 monthly / US$ 100.00 yearly per company.
- S2: B7 ("Si" to both): we issue an NCF for the service; the published price ALREADY INCLUDES
  the applicable taxes, incl. ITBIS (18%).
- S3: B8: every account starts with a 7-day FREE trial; once a period is charged there is NO
  refund; cancellation needs at least 15 days of notice (owner confirmed 15 days for the YEARLY
  plan too). Cancelling stops future charges at the end of the paid period.
- S4: B9 (owner-confirmed): after cancellation the data stays downloadable for 30 BUSINESS DAYS,
  then personal data with no fiscal obligation is deleted or anonymized; fiscal documents follow
  their own retention rule.
- S5: A3 ("Dias habiles"): the Ley 172-13 rights-request deadline is 30 BUSINESS DAYS (1.1 said
  just "30 días").
- S6: Both documents bump to version 1.3, vigenteDesde 2026-12-10; users re-accept once.
- S7: Version bump MINOR (0.53.0) in the last commit, no BOM.

## Tasks

- [x] T1 (S2-S4) Terms: new section "6. Precio, prueba, cobros y cancelación" after Disponibilidad;
  old sections 6-9 renumbered 7-10. Commit: pending
- [x] T2 (S4, S5) Privacy: section 6 states the 30-business-day post-cancellation rule; section 7
  deadline becomes "30 días hábiles". Commit: pending
- [x] T3 (S6) versions 1.3 / 2026-12-10 in `legal-documents.ts`; tests updated (version, heading
  renumber, deadline wording, new billing-section assertions). Commit: pending
- [x] T4 (S7) version bump 0.53.0 + CHANGELOG. Commit: pending
- [x] T5 owner approved ("Go") → merged (df2aa58) → deployed dpl_74PbTeUhdF7YMi2f6GV1Uu4D2QMf → smoke user accepted 1.3 by SQL (verified) → prod smoke 12 passed / 0 failed / 0 skipped (run 48652850777) → demo lane run 48653409736 green (NCF B01 49, B02 155, B04 242) → tag + release v0.53.0.

## Log

- L1 (2026-12-10): boss answered the 5 pending questions; owner clarified currency (US$), yearly
  notice (15 days) and the post-cancellation data rule (30 business days to export, then delete).
  This completes every input needed for the refund/cancellation + tax-inclusive wording, the last
  pending-before-selling legal item besides the RNC and the Vercel paid plan.
