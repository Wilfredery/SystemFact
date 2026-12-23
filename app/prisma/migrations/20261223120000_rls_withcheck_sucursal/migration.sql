-- ============================================================
-- Migration: rls_withcheck_sucursal
-- Date: 2026-12-23
-- Hardening slice B1 (odd/tasks/hardening-slices-bc.md T3, specs S2;
-- design D1 of odd/tasks/hardening-slices-bc-design.md).
--
-- WHY:
--   The four tenant policies below are FOR ALL with a branch-aware USING
--   but an EMPRESA-only WITH CHECK (20260902120000_enable_rls.sql :473,
--   :502, :527, :552). RLS applies WITH CHECK to the NEW row of every
--   INSERT/UPDATE: a session pinned to branch A1 could INSERT an
--   INVENTARIO / DETALLE_VENTA / DETALLE_NOTA_CREDITO / DETALLE_COMPRA
--   row belonging to a sibling branch A2 of its own empresa (and UPDATE a
--   visible row's parent pointer onto it), because only the empresa anchor
--   was checked on the write side. The app layer always writes under a
--   pinned ctx.sucursalId, but the database is the second wall (AGENTS.md
--   security): a future app bug must not be able to write across branches.
--   Source: 2026-12-13 security audit, item S2.
--
-- WHAT:
--   Recreate each policy with USING copied VERBATIM from
--   20260902120000_enable_rls (unchanged) and WITH CHECK = the existing
--   empresa EXISTS plus the SAME branch disjunct the USING already
--   carries. The empty-branch-GUC escape stays on purpose: provisioning
--   writes with app.current_sucursal_id empty (company-wide context,
--   provision-empresa.ts), and a pinned GUC keeps the write bound to the
--   session branch. Policy names, FOR ALL and quoting style stay exactly
--   as today. With the branch GUC pinned, an INSERT/UPDATE touching
--   another branch's row now raises 42501 (row-level security violation).
--     - inventario_isolation    ON "INVENTARIO"            (branch: s.id)
--     - detalleventa_isolation  ON "DETALLE_VENTA"         (branch: v."sucursalId")
--     - detallemnc_isolation    ON "DETALLE_NOTA_CREDITO"  (branch: nc."sucursalId")
--     - detallecompra_isolation ON "DETALLE_COMPRA"        (branch: c."sucursalId")
--   MOVIMIENTO_INVENTARIO is deliberately NOT touched here: its policy
--   also becomes per-command (SELECT/INSERT) in slice B2 (design D4), so
--   the same policy is not churned across two PRs.
--
-- IDEMPOTENT: DROP POLICY IF EXISTS ... then CREATE ...
--
-- ROLLBACK (restores the empresa-only WITH CHECK of 20260902120000):
--   DROP POLICY IF EXISTS inventario_isolation ON "INVENTARIO";
--   CREATE POLICY inventario_isolation ON "INVENTARIO"
--     FOR ALL
--     USING (
--       EXISTS (
--         SELECT 1 FROM "SUCURSAL" s
--         WHERE s.id = "INVENTARIO"."sucursalId"
--         AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = s."empresaId"
--         AND (
--           COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
--           OR s.id = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
--         )
--       )
--     )
--     WITH CHECK (
--       EXISTS (
--         SELECT 1 FROM "SUCURSAL" s
--         WHERE s.id = "INVENTARIO"."sucursalId"
--         AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = s."empresaId"
--       )
--     );
--   (and the same empresa-only WITH CHECK restored for
--    detalleventa_isolation, detallemnc_isolation and
--    detallecompra_isolation, each with its own EXISTS from
--    20260902120000_enable_rls.)
-- ============================================================

-- ─── INVENTARIO ────────────────────────────────────────────────────────
-- Tenant via JOIN a SUCURSAL. WITH CHECK now mirrors the USING branch
-- disjunct: a pinned session writes only its own branch's rows.

DROP POLICY IF EXISTS inventario_isolation ON "INVENTARIO";
CREATE POLICY inventario_isolation ON "INVENTARIO"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "SUCURSAL" s
      WHERE s.id = "INVENTARIO"."sucursalId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = s."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR s.id = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "SUCURSAL" s
      WHERE s.id = "INVENTARIO"."sucursalId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = s."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR s.id = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  );

-- ─── DETALLE_VENTA ─────────────────────────────────────────────────────

DROP POLICY IF EXISTS detalleventa_isolation ON "DETALLE_VENTA";
CREATE POLICY detalleventa_isolation ON "DETALLE_VENTA"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "VENTA" v
      WHERE v.id = "DETALLE_VENTA"."ventaId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = v."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR v."sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "VENTA" v
      WHERE v.id = "DETALLE_VENTA"."ventaId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = v."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR v."sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  );

-- ─── DETALLE_NOTA_CREDITO ──────────────────────────────────────────────

DROP POLICY IF EXISTS detallemnc_isolation ON "DETALLE_NOTA_CREDITO";
CREATE POLICY detallemnc_isolation ON "DETALLE_NOTA_CREDITO"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "NOTA_CREDITO" nc
      WHERE nc.id = "DETALLE_NOTA_CREDITO"."notaCreditoId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = nc."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR nc."sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "NOTA_CREDITO" nc
      WHERE nc.id = "DETALLE_NOTA_CREDITO"."notaCreditoId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = nc."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR nc."sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  );

-- ─── DETALLE_COMPRA ────────────────────────────────────────────────────

DROP POLICY IF EXISTS detallecompra_isolation ON "DETALLE_COMPRA";
CREATE POLICY detallecompra_isolation ON "DETALLE_COMPRA"
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM "COMPRA" c
      WHERE c.id = "DETALLE_COMPRA"."compraId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = c."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR c."sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "COMPRA" c
      WHERE c.id = "DETALLE_COMPRA"."compraId"
      AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = c."empresaId"
      AND (
        COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
        OR c."sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
      )
    )
  );
