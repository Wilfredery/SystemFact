-- ============================================================
-- Migration: audit_select_and_movinventario_appendonly
-- Date: 2026-12-23
-- Hardening slice B2 (odd/tasks/hardening-slices-bc.md T4, specs S2, S3, S4;
-- design D3 + D4 and the MOVIMIENTO_INVENTARIO part of D1 of
-- odd/tasks/hardening-slices-bc-design.md).
--
-- WHY:
--   Three open items of the 2026-12-13 security audit are closed here:
--   1) (S4) `audit_select` (20260902120000_enable_rls :433) admitted every
--      "sucursalId" IS NULL MOVIMIENTO_AUDITORIA row (LOGIN/LOGOUT and other
--      company-level actions) to ANY tenant session of the empresa, even one
--      pinned to a single branch and holding no admin role: a branch cashier
--      could read the login history of the whole company.
--   2) (S2, D1 remainder) `movinventario_isolation` is FOR ALL with an
--      EMPRESA-only WITH CHECK: a session pinned to branch A1 could INSERT a
--      MOVIMIENTO_INVENTARIO row onto a sibling branch's INVENTARIO (the
--      slice B1 migration deliberately left this table out so the policy is
--      not churned across two PRs).
--   3) (S3) MOVIMIENTO_INVENTARIO had no database append-only guard: any
--      session could UPDATE/DELETE past movement rows, silently rewriting
--      the stock history the fiscal audit trail depends on. No application
--      code mutates the table today (only the manual dev probe deletes as
--      superuser), so the wall belongs in SQL.
--
-- WHAT:
--   a) `audit_select` recreated with the design D3 predicate: the empresa
--      anchor stays; the branch half becomes an explicit three-way disjunct
--      (empty branch GUC = company-wide context sees everything; NULL
--      "sucursalId" rows require app.current_es_admin = 'true'; otherwise
--      the row's branch must equal the pinned GUC). Consequence recorded by
--      the design: LOGIN/LOGOUT rows become admin-or-company-wide only; the
--      audit reader page and the export route read under a widened
--      (empty-branch) context or as admin, so no reader loses access.
--   b) `movinventario_isolation` (FOR ALL) replaced by the two per-command
--      policies `movinventario_select` (FOR SELECT, USING copied VERBATIM
--      from 20260902120000 :565) and `movinventario_insert` (FOR INSERT,
--      WITH CHECK = the existing empresa EXISTS plus the same branch
--      disjunct slice B1 mirrored into the other child tables). UPDATE and
--      DELETE now match NO policy: RLS denies them by default (house shape
--      of the append-only tables).
--   c) Statement-level BEFORE UPDATE OR DELETE trigger
--      `movimiento_inventario_appendonly` (template 20260918 audit trigger)
--      turning any mutation attempt into an explicit
--      MOVIMIENTO_INVENTARIO_INMUTABLE error even if a future policy or a
--      privileged path reopens the statement. The function is hardened with
--      SET search_path = '' and schema-qualified names (20261219235000
--      style). The trigger does NOT fire on TRUNCATE (documented gap): the
--      runtime role cannot TRUNCATE; superuser tooling and the integration
--      harness truncate, and the dev probe's targeted DELETE wraps the
--      trigger in the same transaction (scripts/stock-shape.probe.ts).
--   No GRANT change (systemfact_app already has SELECT/INSERT; RLS plus the
--   trigger are the walls). FORCE ROW LEVEL SECURITY stays as it is.
--   Policy `TO` clause stays exactly as today (none = TO PUBLIC).
--
-- IDEMPOTENT: DROP POLICY / DROP TRIGGER IF EXISTS then CREATE;
--            CREATE OR REPLACE FUNCTION.
--
-- ROLLBACK (restores the 20260902120000_enable_rls shapes):
--   DROP TRIGGER IF EXISTS movimiento_inventario_appendonly ON "MOVIMIENTO_INVENTARIO";
--   DROP FUNCTION IF EXISTS public.systemfact_movimiento_inventario_readonly();
--   DROP POLICY IF EXISTS movinventario_select ON "MOVIMIENTO_INVENTARIO";
--   DROP POLICY IF EXISTS movinventario_insert ON "MOVIMIENTO_INVENTARIO";
--   CREATE POLICY movinventario_isolation ON "MOVIMIENTO_INVENTARIO"
--     FOR ALL
--     USING (
--       EXISTS (
--         SELECT 1 FROM "INVENTARIO" i
--         JOIN "SUCURSAL" s ON s.id = i."sucursalId"
--         WHERE i.id = "MOVIMIENTO_INVENTARIO"."inventarioId"
--         AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = s."empresaId"
--         AND (
--           COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
--           OR s.id = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
--         )
--       )
--     )
--     WITH CHECK (
--       EXISTS (
--         SELECT 1 FROM "INVENTARIO" i
--         JOIN "SUCURSAL" s ON s.id = i."sucursalId"
--         WHERE i.id = "MOVIMIENTO_INVENTARIO"."inventarioId"
--         AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = s."empresaId"
--       )
--     );
--   DROP POLICY IF EXISTS audit_select ON "MOVIMIENTO_AUDITORIA";
--   CREATE POLICY audit_select ON "MOVIMIENTO_AUDITORIA"
--     FOR SELECT
--     USING (
--       COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
--       AND (
--         COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
--         OR "sucursalId" IS NULL
--         OR "sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
--       )
--     );
-- ============================================================

-- ─── MOVIMIENTO_AUDITORIA: audit_select NULL-sucursal gate (design D3) ──
-- Company-wide context (empty branch GUC) still sees every row of the
-- empresa; a pinned session sees its own branch's rows, and the NULL
-- (company-level) rows only when app.current_es_admin = 'true'.

DROP POLICY IF EXISTS audit_select ON "MOVIMIENTO_AUDITORIA";
CREATE POLICY audit_select ON "MOVIMIENTO_AUDITORIA"
  FOR SELECT
  USING (
    COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
    AND (
      COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
      OR ("sucursalId" IS NOT NULL AND "sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int)
      OR ("sucursalId" IS NULL AND current_setting('app.current_es_admin', true) = 'true')
    )
  );

-- ─── MOVIMIENTO_INVENTARIO: per-command policies (design D1 + D4) ───────
-- SELECT keeps today's USING verbatim; INSERT mirrors the branch disjunct
-- into WITH CHECK (slice B1 semantics). No UPDATE/DELETE policy exists:
-- both are denied by default under RLS, and the trigger below turns the
-- denial into an explicit error instead of a silent zero-row no-op.

DROP POLICY IF EXISTS movinventario_isolation ON "MOVIMIENTO_INVENTARIO";

DROP POLICY IF EXISTS movinventario_select ON "MOVIMIENTO_INVENTARIO";
CREATE POLICY movinventario_select ON "MOVIMIENTO_INVENTARIO"
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM "INVENTARIO" i
      JOIN "SUCURSAL" s ON s.id = i."sucursalId"
      WHERE i.id = "MOVIMIENTO_INVENTARIO"."inventarioId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = s."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR s.id = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  );

DROP POLICY IF EXISTS movinventario_insert ON "MOVIMIENTO_INVENTARIO";
CREATE POLICY movinventario_insert ON "MOVIMIENTO_INVENTARIO"
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "INVENTARIO" i
      JOIN "SUCURSAL" s ON s.id = i."sucursalId"
      WHERE i.id = "MOVIMIENTO_INVENTARIO"."inventarioId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = s."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR s.id = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  );

-- ─── MOVIMIENTO_INVENTARIO: append-only trigger (design D4) ─────────────
-- Statement-level (fires even when the statement matches zero rows, and
-- before any row-level RLS processing turns a mutation into a silent
-- no-op). Body hardened per 20261219235000_trigger_search_path: empty
-- search_path at execution; plpgsql and RAISE need no catalog resolution
-- through the user path. Names schema-qualified at definition and call.

CREATE OR REPLACE FUNCTION public.systemfact_movimiento_inventario_readonly()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'MOVIMIENTO_INVENTARIO_INMUTABLE: MOVIMIENTO_INVENTARIO is append-only (op=%)', TG_OP
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS movimiento_inventario_appendonly ON "MOVIMIENTO_INVENTARIO";

CREATE TRIGGER movimiento_inventario_appendonly
  BEFORE UPDATE OR DELETE ON "MOVIMIENTO_INVENTARIO"
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.systemfact_movimiento_inventario_readonly();
