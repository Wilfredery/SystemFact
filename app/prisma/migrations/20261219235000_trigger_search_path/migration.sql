-- Fija el search_path de las cuatro funciones de guarda (trigger) que el linter de Supabase
-- marca como `function_search_path_mutable` (odd/tasks/refactor-optimizacion-r2.md, R2-5).
--
-- Las cuatro son plpgsql, SECURITY INVOKER (no DEFINER: corren con los privilegios de quien
-- escribe) y solo usan funciones de pg_catalog (current_setting, left, length, substr),
-- columnas NEW/OLD y una tabla ya calificada (`public."EMPRESA"`). Fijar `public, pg_temp`
-- no cambia ninguna resolución de nombres: solo impide que un search_path de sesión
-- manipulado las redirija. pg_catalog siempre se busca primero.
--
--   * usuario_login_flow_column_guard   (20261114130000)
--   * empresa_activa_guard              (20261121200000)
--   * empresa_codigo_immutable          (20261122100000)
--   * usuario_nombre_prefijo_guard      (20261122100000)
--
-- Idempotente: ALTER FUNCTION ... SET es seguro de repetir. Sin cambios de comportamiento,
-- RLS, grants ni datos; el cuerpo de cada función no se toca.
--
-- REVERSA:
--   ALTER FUNCTION public.usuario_login_flow_column_guard() RESET search_path;
--   ALTER FUNCTION public.empresa_activa_guard() RESET search_path;
--   ALTER FUNCTION public.empresa_codigo_immutable() RESET search_path;
--   ALTER FUNCTION public.usuario_nombre_prefijo_guard() RESET search_path;

ALTER FUNCTION public.usuario_login_flow_column_guard() SET search_path = public, pg_temp;
ALTER FUNCTION public.empresa_activa_guard() SET search_path = public, pg_temp;
ALTER FUNCTION public.empresa_codigo_immutable() SET search_path = public, pg_temp;
ALTER FUNCTION public.usuario_nombre_prefijo_guard() SET search_path = public, pg_temp;
