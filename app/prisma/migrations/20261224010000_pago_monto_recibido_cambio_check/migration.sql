-- ============================================================
-- Migration: pago_monto_recibido_cambio_check
-- odd/tasks/pago-monto-recibido-check.md T2 (S2, S3).
--
-- WHY:
--   "PAGO"."montoRecibido" (cash tendered, added by 20261222120000_pago_monto_recibido)
--   is validated only by the application (confirmar-venta, registrar-cobro). This CHECK
--   is a SECOND WALL in the database: a row may carry a tendered amount only when it is
--   a COBRO, the amount is > 0 and it covers "monto". NULL is always accepted (credit
--   collections, refunds, every row created before the CAMBIO feature). It is scoped to
--   "tipo" (not to "metodoPago") on purpose: refund rows keep NULL by schema invariant.
--
-- INTERACTIONS CHECKED:
--   - Production evidence (read-only, 2026-12-24): 226 PAGO rows, 0 with "montoRecibido",
--     0 violating, so the plain ADD CONSTRAINT validates trivially.
--   - Only writer: crearPagoEnTx (registrarCobro / registrarReembolso); refunds never
--     pass "montoRecibido". "monto" is immutable after insert.
--   - Plain ADD (no NOT VALID / VALIDATE): prisma migrate deploy runs this file in ONE
--     transaction, so the ACCESS EXCLUSIVE lock is held to commit either way. lock_timeout
--     makes the ALTER fail fast instead of queueing every PAGO read behind it.
--   - No grants, RLS policies or columns change. schema.prisma is untouched: Prisma cannot
--     express CHECKs, and the schema drift gate cannot see them.
--
-- IDEMPOTENT: DROP CONSTRAINT IF EXISTS before ADD.
-- NOT applied to production by the agent: the owner runs the privileged launcher.
--
-- ROLLBACK (manual; run as the table owner):
--   ALTER TABLE "PAGO" DROP CONSTRAINT IF EXISTS "PAGO_montoRecibido_cambio_check";
--   PLUS a follow-up migration (or fix the "_prisma_migrations" registry row): the drift
--   gate cannot see CHECKs, so a bare DROP leaves the registry claiming the guard exists.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE "PAGO" DROP CONSTRAINT IF EXISTS "PAGO_montoRecibido_cambio_check";
ALTER TABLE "PAGO" ADD CONSTRAINT "PAGO_montoRecibido_cambio_check"
  CHECK ("montoRecibido" IS NULL OR ("tipo" = 'COBRO' AND "montoRecibido" > 0 AND "montoRecibido" >= "monto"));
