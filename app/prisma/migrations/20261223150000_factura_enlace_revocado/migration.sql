-- ============================================================
-- Migration: factura_enlace_revocado
-- Date: 2026-12-23
-- odd/tasks/factura-pdf-qr.md T2 (S7), Judgment Day APPROVED 2026-12-23.
--
-- WHAT: one new table recording that an admin revoked the PUBLIC PDF link of an invoice.
-- The link is a stateless HMAC, so nothing is stored per link; this is only the kill
-- list. ADDITIVE ONLY: no change to existing tables or data.
--
-- TENANT TABLE: "empresaId" + "sucursalId", same isolation shape as FACTURA
-- (20260902120000_enable_rls): ENABLE + FORCE; SELECT and INSERT policies compare
-- app.current_empresa_id and the branch disjunct (empty branch GUC = company-wide).
-- INSERT also requires the invoice to exist in that same empresa + sucursal, so a
-- revocation row can never point at another tenant's invoice.
--
-- INSERT-ONLY: no UPDATE/DELETE policy (denied by default under RLS), UPDATE/DELETE
-- revoked from the app role, and a statement-level trigger turns any attempt into an
-- explicit error (template 20261122120000_usuario_aceptacion). PK "facturaId" makes a
-- repeated revoke idempotent (ON CONFLICT DO NOTHING in the repository).
--
-- ROLLBACK: DROP TABLE public."FACTURA_ENLACE_REVOCADO";
--           DROP FUNCTION public.systemfact_enlace_revocado_readonly();
--   Loses the revocations: revoked links become valid again until expiry. Only
--   acceptable before the public route is enabled (flag FACTURA_PDF_PUBLICO off).
-- ============================================================

CREATE TABLE "FACTURA_ENLACE_REVOCADO" (
    "facturaId" INTEGER NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "sucursalId" INTEGER NOT NULL,
    "revocadoPorUsuarioId" INTEGER NOT NULL,
    "revocadoEn" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FACTURA_ENLACE_REVOCADO_pkey" PRIMARY KEY ("facturaId")
);

-- AddForeignKey
ALTER TABLE "FACTURA_ENLACE_REVOCADO" ADD CONSTRAINT "FACTURA_ENLACE_REVOCADO_facturaId_fkey" FOREIGN KEY ("facturaId") REFERENCES "FACTURA"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FACTURA_ENLACE_REVOCADO" ADD CONSTRAINT "FACTURA_ENLACE_REVOCADO_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "EMPRESA"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FACTURA_ENLACE_REVOCADO" ADD CONSTRAINT "FACTURA_ENLACE_REVOCADO_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "SUCURSAL"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FACTURA_ENLACE_REVOCADO" ADD CONSTRAINT "FACTURA_ENLACE_REVOCADO_revocadoPorUsuarioId_fkey" FOREIGN KEY ("revocadoPorUsuarioId") REFERENCES "USUARIO"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FACTURA_ENLACE_REVOCADO" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FACTURA_ENLACE_REVOCADO" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS factura_enlace_revocado_select ON "FACTURA_ENLACE_REVOCADO";
CREATE POLICY factura_enlace_revocado_select ON "FACTURA_ENLACE_REVOCADO"
  FOR SELECT
  USING (
    COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
    AND (
      COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
      OR "sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
    )
  );

DROP POLICY IF EXISTS factura_enlace_revocado_insert ON "FACTURA_ENLACE_REVOCADO";
CREATE POLICY factura_enlace_revocado_insert ON "FACTURA_ENLACE_REVOCADO"
  FOR INSERT
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.current_empresa_id', true), ''), '0')::int = "empresaId"
    AND (
      COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '') = ''
      OR "sucursalId" = COALESCE(NULLIF(current_setting('app.current_sucursal_id', true), ''), '0')::int
    )
    AND EXISTS (
      SELECT 1 FROM "FACTURA" f
       WHERE f."id" = "FACTURA_ENLACE_REVOCADO"."facturaId"
         AND f."empresaId" = "FACTURA_ENLACE_REVOCADO"."empresaId"
         AND f."sucursalId" = "FACTURA_ENLACE_REVOCADO"."sucursalId"
    )
  );

-- Default privileges grant everything on new tables; narrow it explicitly.
REVOKE ALL ON "FACTURA_ENLACE_REVOCADO" FROM systemfact_app;
GRANT SELECT, INSERT ON "FACTURA_ENLACE_REVOCADO" TO systemfact_app;

CREATE OR REPLACE FUNCTION systemfact_enlace_revocado_readonly()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'ENLACE_REVOCADO_INMUTABLE: FACTURA_ENLACE_REVOCADO is insert-only (op=%)', TG_OP
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS factura_enlace_revocado_appendonly ON "FACTURA_ENLACE_REVOCADO";

CREATE TRIGGER factura_enlace_revocado_appendonly
  BEFORE UPDATE OR DELETE ON "FACTURA_ENLACE_REVOCADO"
  FOR EACH STATEMENT
  EXECUTE FUNCTION systemfact_enlace_revocado_readonly();
