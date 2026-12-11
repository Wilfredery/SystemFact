-- Withdrawal rows for the cancellation ledger (billing PR4, odd/tasks/
-- billing-pr4-cancellation.md D-1; billing-feature.md D5): a withdrawal is a NEW
-- ledger row, never an edit — the table's append-only trigger refuses UPDATE/DELETE.
-- `tipo` distinguishes a cancellation request from its withdrawal; the repository
-- reads the LATEST row per company, so a RETIRO row nullifies the pending request.
-- Existing rows are requests, hence the default.
ALTER TABLE "SOLICITUD_CANCELACION" ADD COLUMN "tipo" VARCHAR(12) NOT NULL DEFAULT 'SOLICITUD';
ALTER TABLE "SOLICITUD_CANCELACION"
  ADD CONSTRAINT solicitud_cancelacion_tipo_valida CHECK (tipo IN ('SOLICITUD', 'RETIRO'));
