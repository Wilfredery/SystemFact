-- ============================================================
-- Migration: ajustes_preferencias
-- Date: 2026-12-15
-- PR-1 of the Ajustes pilot (odd/tasks/ui-identity-arc.md S2/S3, Log L9).
-- ADDITIVE ONLY: two new tables, no change to existing tables or data.
--
-- WHY TWO DEDICATED TABLES:
--   S2 — per-user theme (CLARO/OSCURO): USUARIO writes are admin-only since
--   20261114120000_usuario_writes_admin_only (or bootstrap or the narrow
--   first-login bind branch), so an Operador/Despachador could never persist
--   their own theme on USUARIO. PREFERENCIA_USUARIO gives the preference its
--   own RLS-guarded write path: a session may read/write ONLY its own row via
--   app.current_usuario_id (set by withTenantTransaction), with no admin
--   branch and no cross-user path. No DELETE policy (deny by default).
--
--   S3 — per-empresa brand color + optional zone overrides: EMPRESA writes are
--   bootstrap-only since 20261215120000_empresa_writes_bootstrap_only, so the
--   company color cannot be a tenant-writable EMPRESA column.
--   PERSONALIZACION_EMPRESA stores the typed columns (accentHex, accentFgHex,
--   accentOscuroHex, zonaHeaderHex, zonaBodyHex, zonaHeaderHexOscuro,
--   zonaBodyHexOscuro) plus `version` for optimistic locking (one row per
--   empresa). RLS: every tenant session may SELECT its own empresa row;
--   INSERT/UPDATE require app.current_es_admin = 'true' AND the session empresa
--   match (the DB is the second wall behind the app-layer admin check); no
--   bootstrap branch (the app creates/edits this row as the tenant admin) and
--   NO DELETE policy (deny by default).
--
-- GRANTS:
--   Default privileges (20260902150000_create_app_role) grant everything on new
--   tables to systemfact_app, so each table is narrowed explicitly: SELECT,
--   INSERT, UPDATE only (DELETE is not granted and has no policy). `anon` (and
--   `authenticated`) are revoked when those Supabase roles exist; the REVOKE is
--   guarded by a pg_roles existence check because the plain local/CI Postgres
--   used by `prisma migrate deploy` only has systemfact_app. Policies are
--   TO systemfact_app, so no other role matches them.
--
--   FORCE ROW LEVEL SECURITY matches the house shape (20260902130000_force_rls
--   and the newer tables in 20261210230000_suscripcion): the table owner is
--   subject to the same policies too.
--
-- IDEMPOTENT POLICY REPAIR: DROP POLICY IF EXISTS ... then CREATE.
--
-- REVERSA: DROP TABLE public."PERSONALIZACION_EMPRESA";
--          DROP TABLE public."PREFERENCIA_USUARIO";
--   Loses saved per-user themes and per-empresa brand colors; both rebuild
--   from defaults (CLARO / ratified accent) with no fiscal effect.
-- ============================================================

CREATE TABLE "PREFERENCIA_USUARIO" (
    "usuarioId" INTEGER NOT NULL,
    "tema" TEXT NOT NULL DEFAULT 'CLARO',
    "actualizadoEn" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PREFERENCIA_USUARIO_pkey" PRIMARY KEY ("usuarioId"),
    CONSTRAINT "PREFERENCIA_USUARIO_tema_check" CHECK ("tema" IN ('CLARO', 'OSCURO'))
);

ALTER TABLE "PREFERENCIA_USUARIO" ADD CONSTRAINT "PREFERENCIA_USUARIO_usuarioId_fkey"
    FOREIGN KEY ("usuarioId") REFERENCES "USUARIO"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PERSONALIZACION_EMPRESA" (
    "empresaId" INTEGER NOT NULL,
    "accentHex" TEXT NOT NULL,
    "accentFgHex" TEXT NOT NULL,
    "accentOscuroHex" TEXT,
    "zonaHeaderHex" TEXT,
    "zonaBodyHex" TEXT,
    "zonaHeaderHexOscuro" TEXT,
    "zonaBodyHexOscuro" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "PERSONALIZACION_EMPRESA_pkey" PRIMARY KEY ("empresaId")
);

ALTER TABLE "PERSONALIZACION_EMPRESA" ADD CONSTRAINT "PERSONALIZACION_EMPRESA_empresaId_fkey"
    FOREIGN KEY ("empresaId") REFERENCES "EMPRESA"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===== RLS: PREFERENCIA_USUARIO (self-only, read/insert/update; no delete) =====

ALTER TABLE "PREFERENCIA_USUARIO" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PREFERENCIA_USUARIO" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS preferencia_usuario_select ON "PREFERENCIA_USUARIO";
DROP POLICY IF EXISTS preferencia_usuario_insert ON "PREFERENCIA_USUARIO";
DROP POLICY IF EXISTS preferencia_usuario_update ON "PREFERENCIA_USUARIO";
DROP POLICY IF EXISTS preferencia_usuario_write ON "PREFERENCIA_USUARIO";
DROP POLICY IF EXISTS preferencia_usuario_delete ON "PREFERENCIA_USUARIO";

CREATE POLICY preferencia_usuario_select ON "PREFERENCIA_USUARIO"
  FOR SELECT
  TO systemfact_app
  USING (
    COALESCE(NULLIF(current_setting('app.current_usuario_id', true), ''), '0')::int = "usuarioId"
  );

CREATE POLICY preferencia_usuario_insert ON "PREFERENCIA_USUARIO"
  FOR INSERT
  TO systemfact_app
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.current_usuario_id', true), ''), '0')::int = "usuarioId"
  );

-- UPDATE: the row must already belong to the session user (USING) AND stay
-- owned by it after the write (WITH CHECK) — a session cannot move a
-- preference row to another usuario.
CREATE POLICY preferencia_usuario_update ON "PREFERENCIA_USUARIO"
  FOR UPDATE
  TO systemfact_app
  USING (
    COALESCE(NULLIF(current_setting('app.current_usuario_id', true), ''), '0')::int = "usuarioId"
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.current_usuario_id', true), ''), '0')::int = "usuarioId"
  );

-- No DELETE policy on purpose: denied by default under RLS for every role.

REVOKE ALL ON "PREFERENCIA_USUARIO" FROM systemfact_app;
GRANT SELECT, INSERT, UPDATE ON "PREFERENCIA_USUARIO" TO systemfact_app;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "PREFERENCIA_USUARIO" FROM anon;
  END IF;
END $$;

-- ===== RLS: PERSONALIZACION_EMPRESA (tenant read, admin-only write; no delete) =====

ALTER TABLE "PERSONALIZACION_EMPRESA" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PERSONALIZACION_EMPRESA" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS personalizacion_empresa_select ON "PERSONALIZACION_EMPRESA";
DROP POLICY IF EXISTS personalizacion_empresa_insert ON "PERSONALIZACION_EMPRESA";
DROP POLICY IF EXISTS personalizacion_empresa_update ON "PERSONALIZACION_EMPRESA";
DROP POLICY IF EXISTS personalizacion_empresa_write ON "PERSONALIZACION_EMPRESA";
DROP POLICY IF EXISTS personalizacion_empresa_delete ON "PERSONALIZACION_EMPRESA";

CREATE POLICY personalizacion_empresa_select ON "PERSONALIZACION_EMPRESA"
  FOR SELECT
  TO systemfact_app
  USING (
    COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
  );

CREATE POLICY personalizacion_empresa_insert ON "PERSONALIZACION_EMPRESA"
  FOR INSERT
  TO systemfact_app
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.current_es_admin', true), ''), '') = 'true'
    AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
  );

CREATE POLICY personalizacion_empresa_update ON "PERSONALIZACION_EMPRESA"
  FOR UPDATE
  TO systemfact_app
  USING (
    COALESCE(NULLIF(current_setting('app.current_es_admin', true), ''), '') = 'true'
    AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.current_es_admin', true), ''), '') = 'true'
    AND COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
  );

-- No DELETE policy on purpose: denied by default under RLS for every role.

REVOKE ALL ON "PERSONALIZACION_EMPRESA" FROM systemfact_app;
GRANT SELECT, INSERT, UPDATE ON "PERSONALIZACION_EMPRESA" TO systemfact_app;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "PERSONALIZACION_EMPRESA" FROM anon;
  END IF;
END $$;
