-- SUSCRIPCION: allow the BOOTSTRAP context to CLOSE an open row (set closedAt) —
-- odd/tasks/billing-feature.md v4 D2: a state change INSERTs a new row AND closes the
-- previous one. PR1's append-only trigger refused every UPDATE, which made closing
-- impossible. This migration amends it (date 2026-12-11, ADDITIVE: CREATE OR REPLACE +
-- policy + trigger re-creation).
--
-- RULES (two triggers — statement-level triggers have no OLD/NEW, which is exactly how
-- the first attempt broke):
--   DELETE: refused unconditionally (statement trigger).
--   UPDATE by a tenant session: refused (statement trigger; the REVOKE is the other wall).
--   UPDATE by the operator/bootstrap context: allowed ONLY when the ONLY changed column
--     is "closedAt" (null -> a value) — enforced ROW-level (cierre_row).
--   Plus the narrow bootstrap UPDATE policy (PR1 shipped SELECT/INSERT only, so UPDATE
--   was default-deny even for bootstrap).
--
-- REVERSA: recreate the PR1 trigger body (refuse all UPDATE/DELETE) and drop the
-- suscripcion_update policy and the row trigger.

DROP POLICY IF EXISTS suscripcion_update ON "SUSCRIPCION";
CREATE POLICY suscripcion_update ON "SUSCRIPCION"
  FOR UPDATE
  TO systemfact_app
  USING (
    COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') = 'true'
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') = 'true'
  );

-- PR1 granted only SELECT/INSERT; the closing operation needs the table-level UPDATE
-- privilege (RLS policy AND grant are both required).
GRANT UPDATE ON "SUSCRIPCION" TO systemfact_app;

-- The PR1 cierre_check assumed every closed row had fin; a closed TRIAL row closes with
-- only trialFin set (it was never paid). Widening the constraint accordingly.
ALTER TABLE "SUSCRIPCION" DROP CONSTRAINT "SUSCRIPCION_cierre_check";
ALTER TABLE "SUSCRIPCION" ADD CONSTRAINT "SUSCRIPCION_cierre_check" CHECK (
  ("closedAt" IS NULL)
  OR ("fin" IS NOT NULL AND "estado" <> 'PRUEBA')
  OR "estado" = 'PRUEBA'
);

CREATE OR REPLACE FUNCTION systemfact_suscripcion_appendonly()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  -- STATEMENT-level: no OLD/NEW access here. DELETE is never allowed; an UPDATE by a
  -- non-operator context is refused (the row-level close check lives in its own trigger).
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'SUSCRIPCION_INMUTABLE: a ledger row is never deleted (op=%)', TG_OP
      USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') <> 'true'
     AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = CURRENT_USER AND (rolbypassrls OR rolsuper)
     ) THEN
    RAISE EXCEPTION 'SUSCRIPCION_SOLO_BOOTSTRAP: the ledger changes only via the bootstrap context (op=%)', TG_OP
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION systemfact_suscripcion_cierre_row()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_cambiado TEXT;
BEGIN
  -- ROW-level: OLD/NEW are available here. The ONLY allowed update is closing the row
  -- (closedAt null -> a value) with every other column byte-identical.
  IF OLD."closedAt" IS DISTINCT FROM NEW."closedAt" THEN
    IF NEW."closedAt" IS NULL
       OR NEW."estado" IS DISTINCT FROM OLD."estado"
       OR NEW."plan" IS DISTINCT FROM OLD."plan"
       OR NEW."inicio" IS DISTINCT FROM OLD."inicio"
       OR NEW."trialFin" IS DISTINCT FROM OLD."trialFin"
       OR NEW."fin" IS DISTINCT FROM OLD."fin" THEN
      RAISE EXCEPTION 'SUSCRIPCION_INMUTABLE: only "closedAt" may be set when closing a row (op=%)', TG_OP
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  v_cambiado := CASE
    WHEN NEW."empresaId" IS DISTINCT FROM OLD."empresaId" THEN 'empresaId'
    WHEN NEW."estado" IS DISTINCT FROM OLD."estado" THEN 'estado'
    WHEN NEW."plan" IS DISTINCT FROM OLD."plan" THEN 'plan'
    WHEN NEW."inicio" IS DISTINCT FROM OLD."inicio" THEN 'inicio'
    WHEN NEW."trialFin" IS DISTINCT FROM OLD."trialFin" THEN 'trialFin'
    WHEN NEW."fin" IS DISTINCT FROM OLD."fin" THEN 'fin'
    ELSE 'unknown'
  END;
  RAISE EXCEPTION 'SUSCRIPCION_INMUTABLE: a state change is a NEW row; % changed in place (op=%)', v_cambiado, TG_OP
    USING ERRCODE = 'P0001';
END;
$fn$;

DROP TRIGGER IF EXISTS suscripcion_appendonly ON "SUSCRIPCION";
CREATE TRIGGER suscripcion_appendonly
  BEFORE UPDATE OR DELETE ON "SUSCRIPCION"
  FOR EACH STATEMENT
  EXECUTE FUNCTION systemfact_suscripcion_appendonly();

DROP TRIGGER IF EXISTS suscripcion_cierre_row ON "SUSCRIPCION";
CREATE TRIGGER suscripcion_cierre_row
  BEFORE UPDATE ON "SUSCRIPCION"
  FOR EACH ROW
  EXECUTE FUNCTION systemfact_suscripcion_cierre_row();
