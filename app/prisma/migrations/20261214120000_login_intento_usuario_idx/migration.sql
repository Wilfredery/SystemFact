-- LOGIN_INTENTO — index for the username-only login ceiling
-- (odd/tasks/login-throttle-username-ceiling.md, audit PR-6, R2; owner approved 2026-12-14).
--
-- The ceiling counts the failures of ONE normalized username across every IP inside the
-- window, newest first. The existing compound index leads with `ip`, so it cannot serve a
-- query that does not constrain `ip`.
--
-- RLS and grants: an index needs none. The permissive policy `login_intento_app_role` and the
-- table grants from 20261105120000_login_intento_throttle are untouched.
--
-- The code is correct without the index (only slower), so migration and deploy order do not
-- matter. IF NOT EXISTS keeps the statement safe to apply by hand in production.
--
-- REVERSA: DROP INDEX public."LOGIN_INTENTO_nombreUsuarioNormalizado_creadoEn_idx";

CREATE INDEX IF NOT EXISTS "LOGIN_INTENTO_nombreUsuarioNormalizado_creadoEn_idx" ON "LOGIN_INTENTO" ("nombreUsuarioNormalizado", "creadoEn");
