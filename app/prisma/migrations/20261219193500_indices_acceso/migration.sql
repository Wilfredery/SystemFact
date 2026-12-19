-- B2 — cinco índices de acceso, solo aditivos
-- (odd/tasks/refactor-optimizacion.md, backlog medido 2026-12-19, B2; specs S2-S5).
--
-- Cada índice responde a una consulta con plan medido en la pasada 2 (EXPLAIN contra
-- Postgres 17.6, datos reales de la empresa):
--   * MOVIMIENTO_INVENTARIO (fecha, id)     listado cronológico con desempate por id (33x-281x)
--   * CLIENTE (empresaId, nombre, id)       búsqueda y orden de clientes por nombre (6x-91x)
--   * DETALLE_VENTA (productoId)            historial por producto (2.6x-4.4x)
--   * DETALLE_COMPRA (productoId)           historial por producto (2.9x-7.9x)
--   * PAGO (empresaId, facturaId)           historial de pagos por factura (hasta 23x;
--                                            NO acelera la consulta canónica de saldo)
-- D2 (NOTA_CREDITO/NOTA_DEBITO facturaOriginalId) quedó REFUTADO en la pasada 2: el planner
-- no usa ese índice y no se agrega.
--
-- RLS y grants: un índice no necesita ninguno; las policies y grants existentes quedan intactos.
--
-- El código es correcto sin los índices (solo más lento), así que el orden de migración y
-- despliegue no importa. Los nombres son los que Prisma genera por defecto, de modo que
-- `prisma migrate diff` contra schema.prisma no reporta drift. IF NOT EXISTS mantiene cada
-- sentencia segura de aplicar a mano en producción.
--
-- REVERSA:
--   DROP INDEX public."MOVIMIENTO_INVENTARIO_fecha_id_idx";
--   DROP INDEX public."CLIENTE_empresaId_nombre_id_idx";
--   DROP INDEX public."DETALLE_VENTA_productoId_idx";
--   DROP INDEX public."DETALLE_COMPRA_productoId_idx";
--   DROP INDEX public."PAGO_empresaId_facturaId_idx";

CREATE INDEX IF NOT EXISTS "MOVIMIENTO_INVENTARIO_fecha_id_idx" ON "MOVIMIENTO_INVENTARIO" ("fecha", "id");

CREATE INDEX IF NOT EXISTS "CLIENTE_empresaId_nombre_id_idx" ON "CLIENTE" ("empresaId", "nombre", "id");

CREATE INDEX IF NOT EXISTS "DETALLE_VENTA_productoId_idx" ON "DETALLE_VENTA" ("productoId");

CREATE INDEX IF NOT EXISTS "DETALLE_COMPRA_productoId_idx" ON "DETALLE_COMPRA" ("productoId");

CREATE INDEX IF NOT EXISTS "PAGO_empresaId_facturaId_idx" ON "PAGO" ("empresaId", "facturaId");
