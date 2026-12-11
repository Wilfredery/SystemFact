-- EVENTO_PADDLE becomes tenant-readable for the per-company data export (billing PR3b,
-- odd/tasks/billing-pr3b-export.md; Judgment Day round-1 SEVERE): the company's own
-- billing events are part of "the company's own data" that the always-allowed export
-- must ship (billing-feature.md D4 + Paddle amendment A3). The bootstrap-only select
-- policy made the tenant read return [] silently under enforced RLS.
--
-- Bootstrap keeps full visibility (the webhook handler writes and reads events);
-- tenant sessions see only their own rows (empresaId equality; NULL-empresa rows stay
-- bootstrap-only — they are not attributable to a tenant yet).
DROP POLICY IF EXISTS evento_paddle_select ON "EVENTO_PADDLE";
CREATE POLICY evento_paddle_select ON "EVENTO_PADDLE"
  FOR SELECT
  TO systemfact_app
  USING (
    COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') = 'true'
    OR (
      COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
      AND "empresaId" IS NOT NULL
    )
  );
