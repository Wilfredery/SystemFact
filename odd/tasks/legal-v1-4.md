# legal-v1-4 — legal text 1.4: Paddle invoicing + VENCIDA retention (billing PR5)

Legal text version 1.3 → 1.4 per odd/tasks/billing-feature.md (A3/A4/D7), the boss's
round-3 answers (docs/legal-boss-answers.md; no-lawyer path accepted 2026-12-10) and the
Paddle rail decision. One version bump, one re-accept round. Ships BEFORE billing PR4's
(#336) production deploy: the purge job it enables is what this wording discloses.

## Specs

- S1: A3 wording (design, boss-approved rail): the NCF clause "por cada cobro se emite
  su comprobante fiscal (NCF)" changes to: "el cobro y la factura los emite Paddle como
  comerciante registrado; si tu empresa necesita un comprobante fiscal dominicano,
  escríbenos y lo coordinamos" (a MoR invoices; DGII guidance: foreign digital-service
  purchases are self-reported by the RD buyer).
- S2: D7 wording (VENCIDA retention, stricter for us, minimization): "tras cancelar"
  becomes "tras cancelar o vencer su acceso" in BOTH /terminos (section 6) and
  /privacidad (section 6).
- S3: One version bump: both documents 1.3 → 1.4, vigenteDesde 2026-12-11; users
  re-accept once (the aceptacion-legal mechanism derives the current version from
  LEGAL_DOCUMENTS).
- S4: App version bump MINOR (0.59.0) — the legal text changes the built artifact.

## Tasks

- T1: this task file. Route: inline.
- T2 (S1,S2): edit terminos/page.tsx section 6 (NCF→Paddle; "cancelar o vencer") and
  privacidad/page.tsx section 6 ("cancela ... o su acceso vence"); bump
  legal-documents.ts to 1.4/2026-12-11. Route: inline.
- T3: unit suite green (aceptacion-legal derives 1.4); lint + tsc. Route: inline.
- T4 (S4): version bump 0.59.0 (three files, final commit); PR; deploy with the PR4
  lane. Route: inline.

## Log

- L1: Owner's "Go" (2026-12-11) covers the chain; PR5 is the legal prerequisite the
  design and the chain order both demand before PR4's deploy.
