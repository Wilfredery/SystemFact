-- Tres índices de facturación que schema.prisma ya declara y ninguna migración crea
-- (odd/tasks/refactor-optimizacion.md, Judgment Day 2026-12-19: dos jueces ciegos, SEGURO).
--
-- La migración 20261210230000_suscripcion creó solo los dos únicos parciales (filas abiertas);
-- los @@index() del mismo modelo quedaron sin migrar, y no hay CI de drift que lo detectara:
--   * SUSCRIPCION (empresaId, closedAt)                    lectura del historial por empresa
--   * SOLICITUD_CANCELACION (empresaId)                    sin ningún índice; Postgres no indexa FKs
--   * CONFIGURACION_PLATAFORMA (clave, vigenciaHasta)      resolución de la vigencia por clave
--
-- Las tres tablas son pequeñas (libro de facturación, bajo volumen): la ventana de bloqueo del
-- CREATE INDEX es despreciable. RLS y grants: un índice no necesita ninguno. Los nombres son los
-- que Prisma genera por defecto, así `prisma migrate diff` deja de reportar estos tres. IF NOT
-- EXISTS mantiene cada sentencia segura de aplicar a mano en producción. El código es correcto sin
-- los índices (solo más lento), así que el orden de migración y despliegue no importa.
--
-- REVERSA:
--   DROP INDEX public."SUSCRIPCION_empresaId_closedAt_idx";
--   DROP INDEX public."SOLICITUD_CANCELACION_empresaId_idx";
--   DROP INDEX public."CONFIGURACION_PLATAFORMA_clave_vigenciaHasta_idx";

CREATE INDEX IF NOT EXISTS "SUSCRIPCION_empresaId_closedAt_idx" ON "SUSCRIPCION" ("empresaId", "closedAt");
CREATE INDEX IF NOT EXISTS "SOLICITUD_CANCELACION_empresaId_idx" ON "SOLICITUD_CANCELACION" ("empresaId");
CREATE INDEX IF NOT EXISTS "CONFIGURACION_PLATAFORMA_clave_vigenciaHasta_idx" ON "CONFIGURACION_PLATAFORMA" ("clave", "vigenciaHasta");
