-- ============================================================
-- Migration: ajustes_zona_sidebar
-- Date: 2026-12-16
-- Ajustes color-picker feature (odd/tasks/ajustes-color-picker.md S3/S7).
-- ADDITIVE ONLY: two nullable columns on PERSONALIZACION_EMPRESA, no change to
-- existing rows or tables.
--
-- WHY: the owner approved a third company-color zone ("Zona del sidebar") that
-- paints the sidebar background, selected from the same "Color de la empresa"
-- panel (design/color-picker-ajustes/03-zonas-first.html). It follows the
-- existing header/body zone contract: nullable light hex + server-derived dark
-- counterpart, validated/canonicalized in the pure domain module
-- (modules/ajustes/domain/personalizacion.ts) before reaching this table.
-- Sidebar contrast floors mirror "cuerpo" (>=4.5:1 vs ink only): the sidebar
-- hosts nav labels, not muted header text.
--
-- RLS is table-level (20261215230000_ajustes_preferencias): the new columns
-- inherit the existing tenant-read / admin-write policies; no policy change.
--
-- REVERSA: ALTER TABLE public."PERSONALIZACION_EMPRESA"
--          DROP COLUMN "zonaSidebarHex",
--          DROP COLUMN "zonaSidebarHexOscuro";
--   Loses only the optional sidebar zone tint; header/body zones and the brand
--   accent are untouched, with no fiscal effect.
-- ============================================================

ALTER TABLE "PERSONALIZACION_EMPRESA" ADD COLUMN "zonaSidebarHex" TEXT;
ALTER TABLE "PERSONALIZACION_EMPRESA" ADD COLUMN "zonaSidebarHexOscuro" TEXT;
