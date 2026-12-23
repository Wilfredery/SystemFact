-- ============================================================
-- Migration: suscripcion_bootstrap_scope
-- Date: 2026-12-23
-- Hardening slice B3 — odd/tasks/hardening-slices-bc.md S5,
-- design D5 (round 3; both JD judges confirmed "D5 restore-previous").
--
-- WHY:
--   `systemfact_suscripcion_empresa_insert()` (created by
--   20261210230000_suscripcion:299-319, the AFTER INSERT ON "EMPRESA" trigger
--   `empresa_crea_suscripcion`) runs
--   `PERFORM set_config('app.is_bootstrap', 'true', true)` and never restores
--   it, so EVERY statement later in the inserting transaction runs as
--   bootstrap: a privileged-but-not-bypass session (seed/operator/migration
--   tooling) that inserts an EMPRESA silently keeps the bootstrap escape on
--   every tenant table for the rest of the transaction, and the audit trail of
--   who chose bootstrap is lost.
--
-- WHAT:
--   Function body only (the trigger definition is NOT touched: same name
--   `empresa_crea_suscripcion`, same AFTER INSERT ON "EMPRESA"):
--     - capture the caller's previous value first:
--       `v_prev := current_setting('app.is_bootstrap', true)`;
--     - set 'true' only around the SUSCRIPCION insert (unchanged behaviour:
--       the ledger row is a bootstrap write by definition);
--     - restore the previous value afterwards:
--       `set_config('app.is_bootstrap', COALESCE(v_prev, ''), true)`.
--   '' is equivalent to unset for every `= 'true'` GUC policy check, so a
--   caller that never set the flag reverts to non-bootstrap immediately, while
--   the provisioning path (tools/scripts/provision-empresa.ts sets the flag
--   itself before the EMPRESA insert) keeps its own 'true' afterwards.
--   `SET search_path = ''` and the schema-qualified `public."SUSCRIPCION"`
--   stay exactly as in the current body.
--   Precedent for the capture/restore shape: 20261122100000_empresa_codigo
--   (bootstrap set, backfill, restored to '').
--
-- IDEMPOTENT: CREATE OR REPLACE FUNCTION ... (re-run is a no-op).
--
-- ROLLBACK (restores the previous unscoped body):
--   CREATE OR REPLACE FUNCTION public.systemfact_suscripcion_empresa_insert()
--   RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
--   BEGIN
--     PERFORM set_config('app.is_bootstrap', 'true', true);
--     INSERT INTO public."SUSCRIPCION" ("empresaId", "estado", "inicio")
--       VALUES (NEW."id", 'PRUEBA', CURRENT_TIMESTAMP);
--     RETURN NEW;
--   END;
--   $$;
-- ============================================================

CREATE OR REPLACE FUNCTION public.systemfact_suscripcion_empresa_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_prev TEXT;
BEGIN
  -- The EMPRESA insert may run in a tenant context (provisioning pins the GUCs); the
  -- subscription row is a bootstrap write by definition, so set it locally for this
  -- insert ONLY. Capture the caller's value first: leaving 'true' behind would run
  -- every later statement of the inserting transaction as bootstrap (S5).
  v_prev := current_setting('app.is_bootstrap', true);
  PERFORM set_config('app.is_bootstrap', 'true', true);
  -- search_path is hardened to '' in these functions: qualify the schema explicitly.
  INSERT INTO public."SUSCRIPCION" ("empresaId", "estado", "inicio")
    VALUES (NEW."id", 'PRUEBA', CURRENT_TIMESTAMP);
  -- Restore the caller's value ('' when it never set one; '' is equivalent to
  -- unset for the `= 'true'` GUC checks). Provisioning keeps its own 'true'.
  PERFORM set_config('app.is_bootstrap', COALESCE(v_prev, ''), true);
  RETURN NEW;
END;
$$;
