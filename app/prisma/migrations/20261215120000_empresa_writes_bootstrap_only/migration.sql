-- ============================================================
-- Migration: empresa_writes_bootstrap_only
-- Date: 2026-12-15
-- run-5 primitive F-e0a8fe874f.
--
-- WHY:
--   `empresa_modify` (20260902120000_enable_rls) is FOR ALL with
--   USING/WITH CHECK = is_bootstrap OR app.current_empresa_id = id. It lets ANY
--   tenant session pinned to its empresa UPDATE (every non-activa column) and
--   DELETE its own EMPRESA row outside bootstrap; a DELETE cascades the tenant's
--   data per the FK design. The original migration's own header comment already
--   says "INSERT/UPDATE solo en modo bootstrap"; `empresa_activa_guard`
--   (20261121200000) closed only the `activa` column and `empresa_codigo_immutable`
--   only `codigo`. The app has zero tenant-session EMPRESA write paths today, so
--   this is the RLS backstop that must contain any future app-layer EMPRESA
--   write bug.
--
-- WHAT:
--   `empresa_modify` is dropped and replaced by per-command policies shaped like
--   the sibling `sucursal_writes_admin_only` / `configempresa_writes_admin_only`
--   migrations, but with bootstrap as the ONLY writer (EMPRESA has no admin write
--   feature):
--     - `empresa_insert`: INSERT WITH CHECK is_bootstrap = 'true' (seeds /
--       provision-empresa).
--     - `empresa_update`: UPDATE WITH CHECK is_bootstrap = 'true' only. Its USING
--       keeps the own-empresa branch ON PURPOSE: `SELECT ... FOR UPDATE` on
--       "EMPRESA" applies the UPDATE policy's USING clause (not WITH CHECK), and
--       the application's company-wide serialization helpers run exactly that
--       statement with a tenant session (recibo.repository.ts:37,
--       compra-repository.ts:454, devolucion-repository.ts:65,
--       venta-repository.ts:766). A bootstrap-only USING turned those row locks
--       into no-ops and reopened correlativo races (cobros-cobro,
--       compra-correlativo-cross-branch integration tests). WITH CHECK is what
--       refuses a tenant write: any tenant UPDATE of the own row raises
--       "new row violates row-level security policy" (verified against the real
--       DB), and UPDATE of another empresa's row matches zero rows via USING.
--   NO DELETE policy exists: DELETE is denied by default for every session under
--   RLS (house shape of the append-only billing tables). Nobody deletes an EMPRESA
--   row through the application, every new EMPRESA gets an append-only SUSCRIPCION
--   row (`empresa_crea_suscripcion` trigger) and every child FK is ON DELETE RESTRICT,
--   so a bootstrap DELETE would fail on the FK anyway.
--   `empresa_select` is NOT touched: a tenant still reads its own row and the
--   bootstrap escape stays.
--   No GRANT change (systemfact_app already has the privileges; RLS is the wall).
--   FORCE ROW LEVEL SECURITY stays as it is.
--
-- IDEMPOTENT: DROP POLICY IF EXISTS ... then CREATE ...
--
-- ROLLBACK (restores the previous FOR ALL policy):
--   DROP POLICY IF EXISTS empresa_insert ON "EMPRESA";
--   DROP POLICY IF EXISTS empresa_update ON "EMPRESA";
--   CREATE POLICY empresa_modify ON "EMPRESA"
--     FOR ALL
--     USING (
--       COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') = 'true'
--       OR COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = id
--     )
--     WITH CHECK (
--       COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') = 'true'
--       OR COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = id
--     );
-- ============================================================

DROP POLICY IF EXISTS empresa_modify ON "EMPRESA";
DROP POLICY IF EXISTS empresa_insert ON "EMPRESA";
DROP POLICY IF EXISTS empresa_update ON "EMPRESA";
-- A leftover DELETE policy from an earlier draft would re-open deletes: drop it
-- explicitly so the migrated database matches a fresh one (DELETE denied by default).
DROP POLICY IF EXISTS empresa_delete ON "EMPRESA";

CREATE POLICY empresa_insert ON "EMPRESA"
  FOR INSERT
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') = 'true'
  );

CREATE POLICY empresa_update ON "EMPRESA"
  FOR UPDATE
  USING (
    -- Own-empresa branch kept for `SELECT ... FOR UPDATE` row locking; it cannot
    -- write because WITH CHECK below admits bootstrap only.
    COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') = 'true'
    OR COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = id
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.is_bootstrap', true), ''), '') = 'true'
  );

-- No DELETE policy: denied by default (master entity with history, never deleted).
