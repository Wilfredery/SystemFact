-- ============================================================
-- Migration: producto_margen_porcentaje
-- odd/tasks/pricing-margin.md T2 (S2, S8).
--
-- WHY:
--   A product may carry its own margin percentage used to SUGGEST a sale price
--   (average cost x (1 + margin)). NULL means "no own margin: use the global one".
--   The column is DECIMAL(5,2), never float (S8). The range is enforced in the
--   database too, not only in the app: 0 <= margin <= 999.99 (0 is a real margin).
--
-- INTERACTIONS CHECKED:
--   - No default and no backfill: every existing row keeps NULL, so no price or
--     behaviour changes. The sale price is never touched by this migration.
--   - systemfact_app needs no new GRANT: table-level grants on "PRODUCTO" already
--     cover a new column (no migration grants column-level privileges on it).
--   - RLS policies on "PRODUCTO" are untouched.
--
-- IDEMPOTENT: ADD COLUMN IF NOT EXISTS, DROP CONSTRAINT IF EXISTS before ADD.
-- Prisma shape: `margenPorcentaje Decimal? @db.Decimal(5, 2)` in schema.prisma.
-- NOT applied to production by the agent: the owner approves that separately.
--
-- ROLLBACK (manual; run as the table owner):
--   ALTER TABLE "PRODUCTO" DROP CONSTRAINT IF EXISTS "PRODUCTO_margenPorcentaje_rango_check";
--   ALTER TABLE "PRODUCTO" DROP COLUMN IF EXISTS "margenPorcentaje";
--   (also remove this row from "_prisma_migrations" if it was recorded)
-- ============================================================

ALTER TABLE "PRODUCTO" ADD COLUMN IF NOT EXISTS "margenPorcentaje" DECIMAL(5,2);

ALTER TABLE "PRODUCTO" DROP CONSTRAINT IF EXISTS "PRODUCTO_margenPorcentaje_rango_check";
ALTER TABLE "PRODUCTO"
  ADD CONSTRAINT "PRODUCTO_margenPorcentaje_rango_check"
  CHECK ("margenPorcentaje" IS NULL OR ("margenPorcentaje" >= 0 AND "margenPorcentaje" <= 999.99));
