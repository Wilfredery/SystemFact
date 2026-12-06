-- USUARIO_ACEPTACION: which legal document version each user accepted, and when
-- (odd/tasks/data-lifecycle.md S4, Ley 172-13).
--
-- Date: 2026-11-22. ADDITIVE ONLY: one new table, no change to existing tables or data.
--
-- WHAT IT STORES: per user, the document key ('privacidad' | 'terminos'), the document
-- version string (LEGAL_DOCUMENTS in modules/legal/domain/legal-documents.ts) and the UTC
-- instant of acceptance. NO IP address and NO user agent: data minimization (S4).
--
-- TENANT TABLE: carries "empresaId" and uses the same isolation shape as the other tenant
-- tables (20260902120000_enable_rls + 20260902130000_force_rls): ENABLE + FORCE, policies
-- compare app.current_empresa_id with "empresaId".
--
-- APPEND-ONLY: it is a record of consent. Only SELECT and INSERT policies exist (UPDATE and
-- DELETE are denied by default under RLS), UPDATE/DELETE are revoked from the app role, and a
-- statement-level trigger turns any attempt into an explicit error (same device as
-- 20260918_define_audit_appendonly). A new version of a document is a NEW row.
--
-- "documento" is constrained text, not a Postgres enum: adding a document later is a CHECK
-- change, not an ALTER TYPE. The accepted values mirror the keys of LEGAL_DOCUMENTS.
--
-- REVERSA: DROP TABLE public."USUARIO_ACEPTACION"; DROP FUNCTION systemfact_aceptacion_readonly();
--   Loses the consent log: only acceptable before it holds rows the lawyer relies on.

CREATE TABLE "USUARIO_ACEPTACION" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "documento" VARCHAR(32) NOT NULL,
    "version" VARCHAR(32) NOT NULL,
    "aceptadoEn" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "USUARIO_ACEPTACION_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "USUARIO_ACEPTACION_documento_check" CHECK ("documento" IN ('privacidad', 'terminos'))
);

-- One acceptance per user, document and version (idempotent recording). Its leading columns
-- also serve the only read shape: "everything this user accepted in this company".
CREATE UNIQUE INDEX "USUARIO_ACEPTACION_empresaId_usuarioId_documento_version_key"
    ON "USUARIO_ACEPTACION"("empresaId", "usuarioId", "documento", "version");

-- AddForeignKey
ALTER TABLE "USUARIO_ACEPTACION" ADD CONSTRAINT "USUARIO_ACEPTACION_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "EMPRESA"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "USUARIO_ACEPTACION" ADD CONSTRAINT "USUARIO_ACEPTACION_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "USUARIO"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "USUARIO_ACEPTACION" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "USUARIO_ACEPTACION" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS usuario_aceptacion_select ON "USUARIO_ACEPTACION";
CREATE POLICY usuario_aceptacion_select ON "USUARIO_ACEPTACION"
  FOR SELECT
  USING (
    COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
  );

DROP POLICY IF EXISTS usuario_aceptacion_insert ON "USUARIO_ACEPTACION";
CREATE POLICY usuario_aceptacion_insert ON "USUARIO_ACEPTACION"
  FOR INSERT
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
  );

-- Default privileges (20260902150000) grant everything on new tables; narrow it explicitly.
REVOKE ALL ON "USUARIO_ACEPTACION" FROM systemfact_app;
GRANT SELECT, INSERT ON "USUARIO_ACEPTACION" TO systemfact_app;
GRANT USAGE, SELECT ON SEQUENCE "USUARIO_ACEPTACION_id_seq" TO systemfact_app;

CREATE OR REPLACE FUNCTION systemfact_aceptacion_readonly()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'ACEPTACION_INMUTABLE: USUARIO_ACEPTACION is append-only (op=%)', TG_OP
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS usuarioaceptacion_appendonly ON "USUARIO_ACEPTACION";

CREATE TRIGGER usuarioaceptacion_appendonly
  BEFORE UPDATE OR DELETE ON "USUARIO_ACEPTACION"
  FOR EACH STATEMENT
  EXECUTE FUNCTION systemfact_aceptacion_readonly();
