-- Tendered cash amount on PAGO (venta-cambio-monto-recibido D1).
--
-- A CONTADO EFECTIVO confirm may record how much cash the customer handed over;
-- the change due is DERIVED at read time (monto_recibido - monto), never stored
-- (ADR-017 spirit). The column is NULLABLE by design: credit collections,
-- refunds and every legacy payment row keep NULL, so no backfill is needed.
--
-- Same shape as 20261118120000_pago_referencia (a single nullable column on
-- PAGO; no index, no constraint).

-- AlterTable
ALTER TABLE "PAGO" ADD COLUMN     "montoRecibido" DECIMAL(12,2);

-- REVERSA: ALTER TABLE "PAGO" DROP COLUMN "montoRecibido";
