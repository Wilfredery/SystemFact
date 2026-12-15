/**
 * Shared E2E DB probes (design D8, task 5.3).
 *
 * Superuser read for ASSERTIONS ONLY (RLS would tenant-filter the probe);
 * queries never mutate. The connection string falls back to the app URL when
 * DIRECT_URL is absent, identical to every spec's previous post-connection.
 */

import { Pool } from "pg";
import { supabaseDatabaseSsl } from "../../src/lib/supabase-ssl";

export function openDb(): Pool {
  const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  const ssl = supabaseDatabaseSsl(connectionString ?? "");
  return new Pool({
    connectionString,
    ...(ssl ? { ssl } : {}),
  });
}

export type UsuarioPrecond = {
  usuarioId: number;
  empresaId: number;
  sucursalId: number;
  rol: string;
};

/**
 * The superset user+rol precondition shared by the POS specs: the acting user
 * must exist, be active, and hold an Administrador/Operador role. Moved from
 * `confirm-venta.spec.ts`/`devolucion.spec.ts`; the cobros variant (a strict
 * subset — no sucursalId) folds into this one.
 */
export async function usuarioPrecond(
  pool: Pool,
  user: string,
): Promise<UsuarioPrecond> {
  const res = await pool.query(
    `select u.id as "usuarioId", u."empresaId", u."sucursalId", r.nombre as rol
       from "USUARIO" u
       left join "USUARIO_ROL" ur on ur."usuarioId" = u.id
       left join "ROL" r on r.id = ur."rolId"
      where u."nombreUsuario" = $1 and u.activo = true`,
    [user],
  );
  if (res.rowCount === 0) {
    throw new Error(
      `E2E_USER "${user}" not found in the precondition DB (DIRECT_URL/DATABASE_URL). ` +
        `Create the user row there, then run pnpm seed:venta && pnpm seed:ncf && pnpm seed:cliente.`,
    );
  }
  // The join emits one row per role: a multi-role user (e.g. Cobrador AND
  // Administrador) must not flake on join order. Prefer Administrador, then
  // Operador, deterministically.
  const rows = res.rows as UsuarioPrecond[];
  const row =
    rows.find((r) => r.rol === "Administrador") ??
    rows.find((r) => r.rol === "Operador");
  if (!row) {
    const held = [...new Set(rows.map((r) => r.rol))].sort().join(", ");
    throw new Error(
      `E2E_USER "${user}" has rol(es) "${held}"; this flow requires Administrador/Operador.`,
    );
  }
  return {
    usuarioId: row.usuarioId,
    empresaId: row.empresaId,
    sucursalId: row.sucursalId,
    rol: row.rol,
  };
}

/** Active role names held by a nombreUsuario (assertions only; sorted). */
export async function rolesDelUsuario(
  pool: Pool,
  nombreUsuario: string,
): Promise<string[]> {
  const res = await pool.query(
    `select r.nombre as rol
       from "USUARIO" u
       join "USUARIO_ROL" ur on ur."usuarioId" = u.id
       join "ROL" r on r.id = ur."rolId"
      where u."nombreUsuario" = $1 and u.activo = true
      order by r.nombre`,
    [nombreUsuario],
  );
  return res.rows.map((row: { rol: string }) => row.rol);
}
