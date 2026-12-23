/**
 * Runtime smoke test for RLS prerequisites.
 *
 * Verifies the Prisma connection role cannot bypass RLS and the pool is
 * configured for transaction-mode pooling. Run via `pnpm rls:verify`.
 */

import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { isProductionEnvironment, isTransactionModePooling } from "./verify-rls-policy";

type RoleRow = { current_user: string; rolbypassrls: boolean };
type OwnerRow = { tableowner: string };
type IndexRow = { indexname: string; indexdef: string };
type TriggerRow = { tgname: string };
type TableRlsRow = { relname: string; relrowsecurity: boolean; policies: number; permisivas: number };
type EmpresaPolicyRow = {
  polname: string;
  polpermissive: boolean;
  cmd: string;
  roles: string[] | null;
  qual: string;
  with_check: string;
};

/**
 * Tables the application never queries, so a restrictive-only posture is enough for them.
 * Anything NOT listed here must give the runtime role a PERMISSIVE policy, because
 * `systemfact_app` is NOSUPERUSER NOBYPASSRLS and does not own the tables — restrictive
 * policies are ANDed, so a restrictive-only table is invisible to the app while `rls:verify`
 * still reported it green. That false green is how `LOGIN_INTENTO` shipped inert.
 */
const TABLAS_SIN_ROL_APP = new Set(["_prisma_migrations"]);

async function main() {
  const [role] = await prisma.$queryRaw<RoleRow[]>`
    SELECT current_user::text AS current_user, rolbypassrls
    FROM pg_roles WHERE rolname = current_user`;

  if (role === undefined) throw new Error("could not resolve current_user");
  const { current_user: user, rolbypassrls } = role;

  if (["postgres", "supabase_admin"].includes(user)) {
    throw new Error(`role "${user}" is privileged and bypasses RLS`);
  }
  if (rolbypassrls) {
    throw new Error(`role "${user}" has BYPASSRLS=true`);
  }

  const [owner] = await prisma.$queryRaw<OwnerRow[]>`
    SELECT tableowner FROM pg_tables WHERE tablename = 'PRODUCTO' LIMIT 1`;
  if (owner !== undefined && owner.tableowner === user) {
    throw new Error(`role "${user}" owns PRODUCTO and bypasses RLS on it`);
  }

  await verifyV2r01IdentityControls();
  await verifyLoginFlowColumnGuard();
  await verifyEveryTableHasRls();
  await verifyEmpresaWritePoliciesAreBootstrapOnly();
  await verifySucursalWritePoliciesBindBranch();
  await verifyMovimientoInventarioAppendOnly();
  await verifyAuditSelectNullSucursalGate();
  await verifyPreferenciaUsuarioPoliciesAreSelfOnly();
  await verifyPersonalizacionEmpresaPoliciesAreAdminOnly();

  const url = process.env.DATABASE_URL ?? "";
  if (!isTransactionModePooling(url)) {
    if (isProductionEnvironment(process.env.NODE_ENV)) {
      throw new Error("DATABASE_URL must use transaction-mode pooling in production");
    }
    console.warn("WARN: local DATABASE_URL does not use transaction-mode pooling (expected for localhost:5433)");
  }

  console.log(`OK: role "${user}" has rolbypassrls=false and is not privileged`);
}

/**
 * Assert the two database objects that make the v2r-01 identity binding safe.
 *
 * Neither object is expressible in `schema.prisma`, so neither is visible to the
 * compiler, to a schema diff, or to any unit test. If one is dropped -- by a
 * regenerated migration, a schema push, or a reverted migration -- nothing in the
 * build fails and the failure is silent:
 *
 *   - Without `usuario_auth_user_id_uk`, `findFirst({ where: { authUserId } })`
 *     may match an arbitrary tenant's row, which turns session resolution into
 *     cross-tenant identity binding.
 *   - Without `trg_usuario_auth_user_id_no_null`, a full-field admin update can
 *     write an already-bound `authUserId` back to NULL, silently re-opening the
 *     same vulnerability class this binding closes.
 *
 * This runs against a real migrated database, which is the only place either
 * object can actually be observed. Predicates are asserted, not just names: a
 * rebuilt index that kept the name but widened its predicate would pass a
 * name-only check while removing the guarantee.
 */
async function verifyV2r01IdentityControls(): Promise<void> {
  // Query by the EXACT index name, never indexes[0] of an ILIKE scan: pg_indexes
  // returns rows in arbitrary order, so any other index on authUserId (a plain
  // secondary index) could win [0] and make this check abort with a false
  // negative -- or silently stand in for the real one (audit finding R3-001).
  const indexes = await prisma.$queryRaw<IndexRow[]>`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = current_schema()
      AND tablename = 'USUARIO'
      AND indexname = 'usuario_auth_user_id_uk'`;

  const bindingIndex = indexes[0];
  if (bindingIndex === undefined) {
    throw new Error(
      'missing the partial unique index on "USUARIO"."authUserId" ' +
        "(usuario_auth_user_id_uk): without it, session resolution by sub is not single-row",
    );
  }
  if (!/^CREATE UNIQUE INDEX/i.test(bindingIndex.indexdef)) {
    throw new Error(`index "${bindingIndex.indexname}" must be UNIQUE: a non-unique index permits duplicate authUserId values`);
  }
  if (!/IS NOT NULL/i.test(bindingIndex.indexdef)) {
    throw new Error(
      `index "${bindingIndex.indexname}" must stay partial with an "IS NOT NULL" predicate ` +
        "so that unbound rows (authUserId NULL) can coexist",
    );
  }

  const triggers = await prisma.$queryRaw<TriggerRow[]>`
    SELECT tgname FROM pg_trigger
    WHERE tgrelid = '"USUARIO"'::regclass
      AND NOT tgisinternal`;

  if (!triggers.some((t) => t.tgname === "trg_usuario_auth_user_id_no_null")) {
    throw new Error(
      'missing trigger trg_usuario_auth_user_id_no_null on "USUARIO": without it, a bound authUserId can be written back to NULL',
    );
  }

  console.log(`OK: v2r-01 controls present (index "${bindingIndex.indexname}", trigger trg_usuario_auth_user_id_no_null)`);
}

/**
 * The branch-anchored child tables must bind the branch on the WRITE side too
 * (hardening slice B1, spec S2 of odd/tasks/hardening-slices-bc.md).
 *
 * `20260902120000_enable_rls` created the four `*_isolation` policies FOR ALL
 * with a branch-aware USING but an EMPRESA-only WITH CHECK, so a session
 * pinned to branch A1 could INSERT an INVENTARIO / DETALLE_VENTA /
 * DETALLE_NOTA_CREDITO / DETALLE_COMPRA row belonging to a sibling branch of
 * its own empresa. Migration `20261223120000_rls_withcheck_sucursal` mirrors
 * the USING branch disjunct into WITH CHECK. Neither a table-existence check
 * nor `verifyEveryTableHasRls` can see WHICH columns a predicate binds, and
 * unit tests pass without the DB, so this reads `pg_policy` and asserts the
 * semantic tokens (never the rendered expression, which Postgres rewrites
 * with `::text` casts):
 *   - the policy exists, is PERMISSIVE and covers every command (`polcmd = '*'`);
 *   - its WITH CHECK still carries the empresa anchor
 *     (`app.current_empresa_id = <parent>."empresaId"` via the EXISTS join);
 *   - its WITH CHECK ALSO carries the branch disjunct: `app.current_sucursal_id`
 *     compared with the table's branch column (`s.id` for INVENTARIO via
 *     "SUCURSAL", `<alias>."sucursalId"` for the three detalle tables via
 *     their fiscal parent). A WITH CHECK that lost only the branch half is the
 *     exact regression this catches.
 * `MOVIMIENTO_INVENTARIO` is deliberately absent: slice B2 makes its policy
 * per-command and asserts it there.
 */
async function verifySucursalWritePoliciesBindBranch(): Promise<void> {
  type SucursalPolicyRow = {
    polname: string;
    tabla: string;
    polpermissive: boolean;
    cmd: string;
    with_check: string;
  };

  const esperadas = [
    { tabla: "INVENTARIO", polname: "inventario_isolation", sucursal: "s.id" },
    { tabla: "DETALLE_VENTA", polname: "detalleventa_isolation", sucursal: 'v."sucursalId"' },
    { tabla: "DETALLE_NOTA_CREDITO", polname: "detallemnc_isolation", sucursal: 'nc."sucursalId"' },
    { tabla: "DETALLE_COMPRA", polname: "detallecompra_isolation", sucursal: 'c."sucursalId"' },
  ] as const;

  const politicas = await prisma.$queryRaw<SucursalPolicyRow[]>`
    SELECT p.polname::text AS polname,
           c.relname::text AS tabla,
           p.polpermissive,
           p.polcmd::text AS cmd,
           COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS with_check
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = current_schema()
      AND p.polname IN ('inventario_isolation', 'detalleventa_isolation', 'detallemnc_isolation', 'detallecompra_isolation')
    ORDER BY p.polname`;

  const errores: string[] = [];
  // Escapes for the regex literals built from the branch-column tokens.
  const escapar = (token: string) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  for (const { tabla, polname, sucursal } of esperadas) {
    // Match by BOTH name and table: a same-named policy that migrated to
    // another table must fail here, not silently pass.
    const p = politicas.find((x) => x.polname === polname && x.tabla === tabla);
    if (p === undefined) {
      errores.push(
        `policy "${polname}" is missing on "${tabla}" — the table must carry the tenant isolation policy`,
      );
      continue;
    }
    if (!p.polpermissive) {
      errores.push(`policy "${polname}" on "${tabla}" is RESTRICTIVE; the tenant isolation policies are permissive`);
    }
    if (p.cmd !== "*") {
      errores.push(
        `policy "${polname}" on "${tabla}" covers command "${p.cmd}" instead of ALL (*); the tenant isolation must apply to every verb`,
      );
    }
    if (!/app\.current_empresa_id/.test(p.with_check)) {
      errores.push(
        `policy "${polname}" on "${tabla}" lost the app.current_empresa_id anchor in WITH CHECK: any empresa could write`,
      );
    }
    if (!/app\.current_sucursal_id/.test(p.with_check)) {
      errores.push(
        `policy "${polname}" on "${tabla}" has no app.current_sucursal_id token in WITH CHECK: a branch-pinned session could still write a sibling branch's row`,
      );
    }
    // Postgres renders the cast as `= (COALESCE(NULLIF(current_setting('app...
    // ::text, ...), ...))::integer`; the optional `(` keeps the token check
    // stable across rendering variants (semantic tokens, never the expression).
    const disjunctoSucursal = new RegExp(`${escapar(sucursal)}\\s*=\\s*\\(?\\s*COALESCE\\(NULLIF\\(current_setting\\('app\\.current_sucursal_id'`);
    if (!disjunctoSucursal.test(p.with_check)) {
      errores.push(
        `policy "${polname}" on "${tabla}" does not compare ${sucursal} with the app.current_sucursal_id GUC inside WITH CHECK: the branch disjunct must be mirrored from USING into WITH CHECK`,
      );
    }
  }

  if (errores.length > 0) {
    throw new Error(
      `Sucursal-bound WITH CHECK is incomplete — ${errores.join(" | ")}. ` +
        "Migration 20261223120000_rls_withcheck_sucursal must keep the empresa EXISTS plus the USING " +
        "branch disjunct (empty GUC = company-wide escape) in the WITH CHECK of inventario_isolation, " +
        "detalleventa_isolation, detallemnc_isolation and detallecompra_isolation.",
    );
  }

  console.log(
    `OK: ${esperadas.length} child-table isolation policies bind the branch in WITH CHECK (${esperadas
      .map((e) => e.polname)
      .join(", ")})`,
  );
}

/**
 * The login-flow column guard on "USUARIO" must exist (hardening slice B1,
 * spec S3 of odd/tasks/hardening-slices-bc.md — the assert, not the trigger).
 *
 * Migration `20261114130000_usuario_login_flow_column_guard` adds a BEFORE
 * UPDATE trigger that, under `app.is_login_flow = 'true'` (and neither
 * es_admin nor bootstrap), freezes every USUARIO column except `authUserId`
 * and `updatedAt`. RLS cannot restrict COLUMNS, so this trigger is the only
 * wall against a login-flow UPDATE rewriting `passwordHash`/`activo`/`sucursalId`
 * while it binds a sub. The object lives only in SQL — invisible to the
 * compiler, a schema diff and every unit test — so a dropped trigger fails
 * silently unless the runtime smoke reads pg_trigger (same reasoning as the
 * v2r-01 controls above).
 */
async function verifyLoginFlowColumnGuard(): Promise<void> {
  const triggers = await prisma.$queryRaw<TriggerRow[]>`
    SELECT tgname FROM pg_trigger
    WHERE tgrelid = '"USUARIO"'::regclass
      AND NOT tgisinternal`;

  if (!triggers.some((t) => t.tgname === "usuario_login_flow_column_guard")) {
    throw new Error(
      'missing trigger usuario_login_flow_column_guard on "USUARIO": without it, a login-flow UPDATE can change columns beyond authUserId (passwordHash, activo, sucursalId)',
    );
  }

  console.log("OK: login-flow column guard present (trigger usuario_login_flow_column_guard on USUARIO)");
}

/**
 * MOVIMIENTO_INVENTARIO must be append-only in the database, per command and
 * per trigger (hardening slice B2, specs S2/S3 of
 * odd/tasks/hardening-slices-bc.md — design D4).
 *
 * Migration `20261223130000_audit_select_and_movinventario_appendonly`
 * replaced the `FOR ALL` policy `movinventario_isolation` with
 * `movinventario_select` (SELECT) and `movinventario_insert` (INSERT, WITH
 * CHECK carrying the slice-B1 branch disjunct), so UPDATE/DELETE match no
 * policy and are denied by RLS; the statement-level trigger
 * `movimiento_inventario_appendonly` turns any mutation attempt into an
 * explicit MOVIMIENTO_INVENTARIO_INMUTABLE error even through a privileged
 * path. None of this is visible to the compiler, a schema diff or a unit
 * test, so the runtime smoke reads pg_trigger and pg_policy (same reasoning
 * as the guards above). Errors name the exact object that is missing.
 */
async function verifyMovimientoInventarioAppendOnly(): Promise<void> {
  const triggers = await prisma.$queryRaw<TriggerRow[]>`
    SELECT tgname FROM pg_trigger
    WHERE tgrelid = '"MOVIMIENTO_INVENTARIO"'::regclass
      AND NOT tgisinternal`;

  const errores: string[] = [];

  if (!triggers.some((t) => t.tgname === "movimiento_inventario_appendonly")) {
    errores.push(
      'missing trigger movimiento_inventario_appendonly on "MOVIMIENTO_INVENTARIO": without it, an UPDATE/DELETE that reaches the table mutates the immutable stock history silently instead of raising MOVIMIENTO_INVENTARIO_INMUTABLE',
    );
  }

  type MovInvPolicyRow = { polname: string; polpermissive: boolean; cmd: string; with_check: string };
  const politicas = await prisma.$queryRaw<MovInvPolicyRow[]>`
    SELECT p.polname::text AS polname,
           p.polpermissive,
           p.polcmd::text AS cmd,
           COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS with_check
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = current_schema()
      AND c.relname = 'MOVIMIENTO_INVENTARIO'
    ORDER BY p.polname`;

  // The FOR ALL policy must be gone: it is the exact shape that left
  // UPDATE/DELETE RLS-writable and the WITH CHECK empresa-only.
  const globales = politicas.filter((p) => p.cmd === "*");
  if (globales.length > 0) {
    errores.push(
      `a FOR ALL policy remains on "MOVIMIENTO_INVENTARIO": ${globales
        .map((p) => p.polname)
        .join(", ")} — the table must expose only movinventario_select (SELECT) and movinventario_insert (INSERT); UPDATE/DELETE stay denied by default`,
    );
  }

  const select = politicas.find((p) => p.polname === "movinventario_select");
  if (select === undefined || select.cmd !== "r" || !select.polpermissive) {
    errores.push(
      'policy "movinventario_select" is missing on "MOVIMIENTO_INVENTARIO" or is not a permissive SELECT policy: the movement history becomes unreadable or the per-command split regressed',
    );
  }

  const insert = politicas.find((p) => p.polname === "movinventario_insert");
  if (insert === undefined || insert.cmd !== "a" || !insert.polpermissive) {
    errores.push(
      'policy "movinventario_insert" is missing on "MOVIMIENTO_INVENTARIO" or is not a permissive INSERT policy: stock movements could stop being written or the per-command split regressed',
    );
  } else {
    if (!/app\.current_empresa_id/.test(insert.with_check)) {
      errores.push('policy "movinventario_insert" lost the app.current_empresa_id anchor in WITH CHECK');
    }
    // Semantic tokens, never the rendered expression (Postgres adds ::text
    // casts): the branch column s.id must be compared with the sucursal GUC
    // inside WITH CHECK, exactly as slice B1 asserts for the other children.
    if (!/app\.current_sucursal_id/.test(insert.with_check)) {
      errores.push(
        'policy "movinventario_insert" has no app.current_sucursal_id token in WITH CHECK: a branch-pinned session could insert a movement onto a sibling branch',
      );
    }
    if (!/\bs\.id\s*=\s*\(?\s*COALESCE\(NULLIF\(current_setting\('app\.current_sucursal_id'/.test(insert.with_check)) {
      errores.push(
        'policy "movinventario_insert" does not compare s.id with the app.current_sucursal_id GUC inside WITH CHECK: the branch disjunct must bind the movement to the session branch through INVENTARIO→SUCURSAL',
      );
    }
  }

  if (errores.length > 0) {
    throw new Error(
      `MOVIMIENTO_INVENTARIO append-only shape is unsafe — ${errores.join(" | ")}. `
        + "Migration 20261223130000_audit_select_and_movinventario_appendonly must keep the trigger "
        + "movimiento_inventario_appendonly, the permissive movinventario_select/movinventario_insert "
        + "policies, no FOR ALL policy, and the sucursal-bound WITH CHECK on the insert.",
    );
  }

  console.log(
    `OK: MOVIMIENTO_INVENTARIO is append-only (trigger movimiento_inventario_appendonly; policies ${politicas
      .map((p) => p.polname)
      .join(", ")})`,
  );
}

/**
 * `audit_select` must gate NULL-sucursal MOVIMIENTO_AUDITORIA rows behind the
 * admin GUC (hardening slice B2, spec S4 of odd/tasks/hardening-slices-bc.md
 * — design D3).
 *
 * Since 20260902120000 the policy admitted every "sucursalId" IS NULL row
 * (LOGIN/LOGOUT and company-level actions) to any session of the empresa, so
 * a branch-pinned non-admin read the whole company's login history. Migration
 * 20261223130000 keeps the empresa anchor and the empty-branch-GUC escape but
 * requires `app.current_es_admin = 'true'` for the NULL rows. A policy that
 * lost the anchor, the escape or the admin gate is invisible to every other
 * check here, so the rendered predicate is scanned for the semantic tokens.
 */
async function verifyAuditSelectNullSucursalGate(): Promise<void> {
  type AuditPolicyRow = { polname: string; polpermissive: boolean; cmd: string; qual: string };
  const politicas = await prisma.$queryRaw<AuditPolicyRow[]>`
    SELECT p.polname::text AS polname,
           p.polpermissive,
           p.polcmd::text AS cmd,
           COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS qual
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = current_schema()
      AND c.relname = 'MOVIMIENTO_AUDITORIA'
      AND p.polname = 'audit_select'`;

  const errores: string[] = [];
  const p = politicas.find((x) => x.polname === "audit_select");

  if (p === undefined || p.cmd !== "r" || !p.polpermissive) {
    errores.push(
      'policy "audit_select" is missing on "MOVIMIENTO_AUDITORIA" or is not a permissive SELECT policy: the audit page cannot read',
    );
  } else {
    if (!/app\.current_empresa_id/.test(p.qual)) {
      errores.push('policy "audit_select" lost the app.current_empresa_id anchor: cross-tenant audit reads are back');
    }
    // The regression this migration closes: NULL-sucursal rows admitted to any
    // empresa session. The admin GUC must appear bound to the NULL branch of
    // the predicate (current_setting('app.current_es_admin'...) next to
    // "sucursalId" IS NULL), not merely anywhere in the text.
    if (!/"sucursalId"\s+IS NULL[\s\S]{0,40}?current_setting\('app\.current_es_admin'/i.test(p.qual)) {
      errores.push(
        'policy "audit_select" does not gate the "sucursalId" IS NULL branch behind app.current_es_admin: a branch-pinned non-admin session can read company-level audit rows again',
      );
    }
  }

  if (errores.length > 0) {
    throw new Error(
      `audit_select shape is unsafe — ${errores.join(" | ")}. `
        + "Migration 20261223130000 must keep the empresa anchor, the empty-branch-GUC escape and the "
        + "app.current_es_admin gate on the NULL-sucursal branch of the MOVIMIENTO_AUDITORIA SELECT policy.",
    );
  }

  console.log("OK: audit_select gates NULL-sucursal audit rows behind app.current_es_admin");
}

/**
 * Every table in the app schema must have RLS ENABLED and at least one policy.
 *
 * Why this exists (`docs/22` T5): the rest of this script proves the ROLE cannot
 * bypass RLS, which is a different claim from "every table actually has
 * policies". A new context-aware table — or a migration that recreates one — can
 * ship with `relrowsecurity = false` and zero policies, and then:
 *   - the role is still NOBYPASSRLS, so the existing check stays green;
 *   - unit and integration tests still pass, because they authenticate;
 *   - every query that forgets `empresaId` returns another tenant's rows.
 * Multi-tenancy is this project's #1 risk (`AGENTS.md`), so the guard belongs in
 * CI where a merge is blocked, not in a review checklist.
 *
 * The failure names every offending table, in both directions, so the fix is
 * visible from the log: RLS off is one class, RLS on with zero policies is the
 * other (enabled but nobody wrote a rule = still wide open).
 */
async function verifyEveryTableHasRls(): Promise<void> {
  // The runtime role's own oid. "A permissive policy exists" is NOT the property we need —
  // "a permissive policy APPLIES TO THIS ROLE" is. A policy written `TO authenticated` (the
  // shape a Supabase habit produces, and the one that would silently disable the throttle
  // again) matches no app role while `permisivas > 0` still read green.
  // PUBLIC is the pseudo-role oid 0 inside `polroles` (`{0}`), NOT an empty array — treating it
  // as empty rejected the 25 tables whose policies are legitimately `TO PUBLIC`.
  const [rol] = await prisma.$queryRaw<{ oid: number; name: string }[]>`
    SELECT oid::int AS oid, rolname::text AS name FROM pg_roles WHERE rolname = current_user`;
  if (rol === undefined) throw new Error("could not resolve current_user oid");

  const tables = await prisma.$queryRaw<TableRlsRow[]>`
    SELECT c.relname,
           c.relrowsecurity,
           COALESCE(p.n, 0)::int AS policies,
           COALESCE(p.pn, 0)::int AS permisivas
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    LEFT JOIN (
      SELECT polrelid,
             COUNT(*) AS n,
             COUNT(*) FILTER (
               WHERE polpermissive
                 AND (0 = ANY (polroles) OR ${rol.oid}::oid = ANY (polroles))
             ) AS pn
      FROM pg_policy GROUP BY polrelid
    ) p ON p.polrelid = c.oid
    WHERE ns.nspname = current_schema()
      AND c.relkind = 'r'
    ORDER BY c.relname`;

  // An empty result must fail, never pass: it would mean the query looked in the
  // wrong schema and "verified" nothing.
  if (tables.length === 0) {
    throw new Error("RLS coverage found no tables in the current schema: the check verified nothing");
  }

  const sinRls = tables.filter((t) => !t.relrowsecurity).map((t) => t.relname);
  const sinPolitica = tables.filter((t) => t.policies === 0).map((t) => t.relname);
  const soloRestrictiva = tables
    .filter((t) => t.policies > 0 && t.permisivas === 0 && !TABLAS_SIN_ROL_APP.has(t.relname))
    .map((t) => t.relname);

  if (sinRls.length > 0 || sinPolitica.length > 0 || soloRestrictiva.length > 0) {
    const partes: string[] = [];
    if (sinRls.length > 0) partes.push(`RLS disabled on: ${sinRls.join(", ")}`);
    if (sinPolitica.length > 0) partes.push(`no policy at all on: ${sinPolitica.join(", ")}`);
    if (soloRestrictiva.length > 0) {
      partes.push(
        `no PERMISSIVE policy that applies to this role on: ${soloRestrictiva.join(", ")} — a ` +
          "restrictive-only table (or a policy naming some other role) leaves the app with no " +
          "permission at all, and a fail-open caller turns that into a silently disabled control",
      );
    }
    throw new Error(
      `RLS coverage incomplete — ${partes.join(" | ")}. ` +
        "Every table in the schema needs ENABLE ROW LEVEL SECURITY and at least one PERMISSIVE " +
        "policy for the runtime role; without them, any connection using the app role can read or " +
        "write another tenant's rows — or, with a restrictive-only table, cannot use it at all.",
    );
  }

  console.log(
    `OK: all ${tables.length} tables have RLS enabled and a permissive policy that applies to "${rol.name}"`,
  );
}

/**
 * The tenant root "EMPRESA" must deny every write outside bootstrap (run-5
 * primitive F-e0a8fe874f).
 *
 * `empresa_modify` was FOR ALL with `is_bootstrap OR current_empresa_id = id`,
 * so any tenant session pinned to its company could UPDATE (non-activa columns)
 * and DELETE its own EMPRESA row — a DELETE cascades the tenant's data per the
 * FK design — while `empresa_select` ALREADY had the bootstrap escape it needed.
 * Migration `20261215120000_empresa_writes_bootstrap_only` replaces it with
 * INSERT/UPDATE policies whose WITH CHECK is bootstrap-only, and creates NO DELETE
 * policy (DELETE is denied by default for every session, matching the append-only
 * billing tables and the FK RESTRICT / append-only SUSCRIPCION ledger that make an
 * EMPRESA delete impossible anyway).
 *
 * The UPDATE policy's USING keeps the own-empresa branch on purpose: PostgreSQL
 * applies the UPDATE USING clause to `SELECT ... FOR UPDATE`, and the app's
 * company-wide serialization helpers lock the "EMPRESA" row that way with a
 * tenant session (recibo, compra, devolucion, venta repositories). WITH CHECK is
 * what refuses every tenant write (an own-row tenant UPDATE raises an RLS
 * violation; another empresa's row matches zero rows in USING).
 *
 * A table-existence or policy-count check cannot see a predicate that re-grows a
 * tenant write branch, so this reads `pg_policy` directly and asserts the shape:
 *   - the legacy `empresa_modify` policy is gone (no FOR ALL left behind);
 *   - no DELETE (or ALL) policy exists on "EMPRESA": DELETE is deny-by-default;
 *   - INSERT and UPDATE policies exist, are permissive and apply to the runtime
 *     role (or PUBLIC);
 *   - every WITH CHECK predicate requires `app.is_bootstrap` and names NO tenant
 *     GUC (`app.current_empresa_id` / `app.current_sucursal_id` /
 *     `app.current_es_admin` / `app.is_login_flow`) — otherwise a tenant session
 *     could write again;
 *   - the UPDATE USING predicate requires `app.is_bootstrap` and tolerates no
 *     tenant GUC beyond the own-empresa lock branch (`current_empresa_id = id`);
 *   - SELECT keeps the own-empresa branch plus the bootstrap escape (reads
 *     unchanged).
 */
async function verifyEmpresaWritePoliciesAreBootstrapOnly(): Promise<void> {
  const [rol] = await prisma.$queryRaw<{ oid: number; name: string }[]>`
    SELECT oid::int AS oid, rolname::text AS name FROM pg_roles WHERE rolname = current_user`;
  if (rol === undefined) throw new Error("could not resolve current_user oid");

  const policies = await prisma.$queryRaw<EmpresaPolicyRow[]>`
    SELECT p.polname::text AS polname,
           p.polpermissive,
           p.polcmd::text AS cmd,
           ARRAY(SELECT r.rolname::text FROM pg_roles r WHERE r.oid = ANY (p.polroles)) AS roles,
           COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS qual,
           COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS with_check
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = current_schema()
      AND c.relname = 'EMPRESA'
    ORDER BY p.polname`;

  if (policies.length === 0) {
    throw new Error(
      '"EMPRESA" has no RLS policy at all: verify the table exists in the current schema and RLS is configured',
    );
  }

  const errores: string[] = [];

  if (policies.some((p) => p.polname === "empresa_modify")) {
    errores.push(
      'legacy policy "empresa_modify" is still present on "EMPRESA" ' +
        "(FOR ALL with an own-empresa branch: tenant sessions could UPDATE/DELETE their own company row)",
    );
  }

  const esEscritura = (cmd: string) => cmd !== "r";
  const aplicaAlRol = (p: EmpresaPolicyRow) =>
    (p.roles ?? []).length === 0 || (p.roles ?? []).includes(rol.name);
  const requiereBootstrap = (predicado: string) => /app\.is_bootstrap/.test(predicado);

  /**
   * Tenant GUCs a write predicate must never carry. `allowOwnEmpresaLock` admits
   * only the own-empresa lock branch (`current_empresa_id = id`) in an UPDATE USING
   * clause; WITH CHECK never allows any tenant GUC.
   */
  const gucDeTenantNoPermitido = (predicado: string, allowOwnEmpresaLock: boolean): boolean => {
    if (/app\.(current_sucursal_id|current_es_admin|is_login_flow)/.test(predicado)) return true;
    if (/app\.current_empresa_id/.test(predicado)) {
      if (!allowOwnEmpresaLock) return true;
      return !/=\s*id\b/.test(predicado);
    }
    return false;
  };

  const borradoOGlobal = policies.filter((p) => p.cmd === "d" || p.cmd === "*");
  if (borradoOGlobal.length > 0) {
    errores.push(
      `DELETE must be denied by default on "EMPRESA" but found: ` +
        borradoOGlobal.map((p) => `${p.polname} (cmd ${p.cmd})`).join(", "),
    );
  }

  const escritura = policies.filter((x) => esEscritura(x.cmd));
  for (const p of escritura) {
    const nombre = `policy "${p.polname}" (cmd ${p.cmd})`;

    if (!p.polpermissive) {
      errores.push(`${nombre} is RESTRICTIVE; EMPRESA writes must be governed by the permissive bootstrap policies`);
    }
    if (!aplicaAlRol(p)) {
      errores.push(`${nombre} does not apply to "${rol.name}" or PUBLIC: bootstrap could not write`);
    }

    const predicados: Array<{ clausula: string; valor: string; exigido: boolean; permiteLockPropio: boolean }> = [
      { clausula: "USING", valor: p.qual, exigido: p.cmd === "w", permiteLockPropio: true },
      { clausula: "WITH CHECK", valor: p.with_check, exigido: p.cmd === "a" || p.cmd === "w", permiteLockPropio: false },
    ];

    for (const { clausula, valor, exigido, permiteLockPropio } of predicados) {
      if (valor === "") {
        if (exigido) errores.push(`${nombre} is missing its ${clausula} predicate`);
        continue;
      }
      if (gucDeTenantNoPermitido(valor, permiteLockPropio)) {
        errores.push(
          `${nombre} ${clausula} references a tenant GUC outside the allowed lock branch (${valor}): ` +
            "a tenant session must not be able to INSERT/UPDATE an EMPRESA row outside bootstrap",
        );
      }
      if (!requiereBootstrap(valor)) {
        errores.push(
          `${nombre} ${clausula} does not require app.is_bootstrap: ${valor}`,
        );
      }
    }
  }

  for (const [cmd, etiqueta] of [
    ["a", "INSERT"],
    ["w", "UPDATE"],
  ] as const) {
    const hay = escritura.some((p) => p.cmd === cmd && p.polpermissive && aplicaAlRol(p));
    if (!hay) {
      errores.push(`"EMPRESA" has no permissive ${etiqueta} policy for the runtime role: bootstrap could not write`);
    }
  }

  const select = policies.filter((p) => p.cmd === "r" && p.polpermissive && aplicaAlRol(p));
  if (select.length === 0) {
    errores.push('"EMPRESA" has no permissive SELECT policy for the runtime role (tenant reads broken)');
  }
  for (const p of select) {
    if (!/app\.current_empresa_id/.test(p.qual)) {
      errores.push(`SELECT policy "${p.polname}" lost the own-empresa read branch`);
    }
    if (!requiereBootstrap(p.qual)) {
      errores.push(`SELECT policy "${p.polname}" lost the app.is_bootstrap escape`);
    }
  }

  if (errores.length > 0) {
    throw new Error(
      `EMPRESA write-policy shape is unsafe — ${errores.join(" | ")}. ` +
        "INSERT/UPDATE on the tenant root must require app.is_bootstrap = 'true' in WITH CHECK (no " +
        "tenant GUC), UPDATE USING may keep only the own-empresa lock branch (current_empresa_id = id) " +
        "needed by SELECT ... FOR UPDATE, and NO policy may grant DELETE (deny by default); SELECT must " +
        "keep the own-empresa branch and the bootstrap escape.",
    );
  }

  console.log(
    `OK: EMPRESA write policies are bootstrap-only (${policies
      .filter((p) => esEscritura(p.cmd))
      .map((p) => p.polname)
      .join(", ")})`,
  );
}

/**
 * "PREFERENCIA_USUARIO" (Ajustes S2) must be a SELF-WRITE table: per-user theme
 * preference. USUARIO writes are admin-only since 20261114120000, so the theme has
 * its own table and the database is the second wall behind the app-layer check.
 *
 * Migration `20261215230000_ajustes_preferencias` creates SELECT/INSERT/UPDATE
 * policies scoped `TO systemfact_app` whose predicate is exactly the self match
 * `app.current_usuario_id = "usuarioId"`, and NO DELETE policy (deny by default).
 * A policy that regrew an admin/bootstrap/empresa branch (or an OR without the
 * self predicate) would let a session read or write another usuario's preference
 * while a table-existence check stayed green, so this reads pg_policy directly
 * and asserts the shape:
 *   - SELECT, INSERT and UPDATE policies exist, are permissive and apply to the
 *     runtime role (or PUBLIC);
 *   - no DELETE (or ALL) policy exists: DELETE is deny-by-default;
 *   - every predicate is non-empty and compares app.current_usuario_id with
 *     "usuarioId", with no OR branch and no admin/empresa/bootstrap/login GUC.
 */
async function verifyPreferenciaUsuarioPoliciesAreSelfOnly(): Promise<void> {
  const [rol] = await prisma.$queryRaw<{ oid: number; name: string }[]>`
    SELECT oid::int AS oid, rolname::text AS name FROM pg_roles WHERE rolname = current_user`;
  if (rol === undefined) throw new Error("could not resolve current_user oid");

  const policies = await prisma.$queryRaw<EmpresaPolicyRow[]>`
    SELECT p.polname::text AS polname,
           p.polpermissive,
           p.polcmd::text AS cmd,
           ARRAY(SELECT r.rolname::text FROM pg_roles r WHERE r.oid = ANY (p.polroles)) AS roles,
           COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS qual,
           COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS with_check
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = current_schema()
      AND c.relname = 'PREFERENCIA_USUARIO'
    ORDER BY p.polname`;

  if (policies.length === 0) {
    throw new Error(
      '"PREFERENCIA_USUARIO" has no RLS policy at all: verify the table exists in the current schema and RLS is configured',
    );
  }

  const errores: string[] = [];
  const aplicaAlRol = (p: EmpresaPolicyRow) =>
    (p.roles ?? []).length === 0 || (p.roles ?? []).includes(rol.name);
  const gucAjeno = /app\.(current_es_admin|current_empresa_id|current_sucursal_id|is_bootstrap|is_login_flow)/;
  const autoMatch = (predicado: string) =>
    /app\.current_usuario_id/.test(predicado) && /=\s*"?usuarioId"?/.test(predicado);

  if (policies.some((p) => p.cmd === "d" || p.cmd === "*")) {
    errores.push(
      'DELETE must be denied by default on "PREFERENCIA_USUARIO" but found: ' +
        policies
          .filter((p) => p.cmd === "d" || p.cmd === "*")
          .map((p) => `${p.polname} (cmd ${p.cmd})`)
          .join(", "),
    );
  }

  const clausulas: Array<{ cmd: string; etiqueta: string; campo: "qual" | "with_check" }> = [
    { cmd: "r", etiqueta: "SELECT", campo: "qual" },
    { cmd: "a", etiqueta: "INSERT", campo: "with_check" },
    { cmd: "w", etiqueta: "UPDATE USING", campo: "qual" },
    { cmd: "w", etiqueta: "UPDATE WITH CHECK", campo: "with_check" },
  ];

  for (const { cmd, etiqueta, campo } of clausulas) {
    const candidatas = policies.filter((p) => p.cmd === cmd && p.polpermissive && aplicaAlRol(p));
    if (candidatas.length === 0) {
      errores.push(`"PREFERENCIA_USUARIO" has no permissive ${etiqueta} policy for the runtime role`);
      continue;
    }
    for (const p of candidatas) {
      const nombre = `policy "${p.polname}" (cmd ${p.cmd})`;
      const valor = p[campo];
      if (valor === "") {
        errores.push(`${nombre} is missing its ${campo === "qual" ? "USING" : "WITH CHECK"} predicate`);
        continue;
      }
      if (!autoMatch(valor)) {
        errores.push(
          `${nombre} ${campo} does not compare app.current_usuario_id with "usuarioId" (${valor}): ` +
            "a session must only read/write its own preference row",
        );
      }
      if (gucAjeno.test(valor)) {
        errores.push(`${nombre} ${campo} references a GUC other than app.current_usuario_id (${valor})`);
      }
      if (/\bOR\b/i.test(valor)) {
        errores.push(`${nombre} ${campo} has an OR branch; self-write must be a single self-match predicate (${valor})`);
      }
    }
  }

  for (const p of policies) {
    if (!p.polpermissive) {
      errores.push(`policy "${p.polname}" is RESTRICTIVE; PREFERENCIA_USUARIO uses permissive self-write policies`);
    }
    if (!aplicaAlRol(p)) {
      errores.push(`policy "${p.polname}" does not apply to "${rol.name}" or PUBLIC`);
    }
  }

  if (errores.length > 0) {
    throw new Error(
      `PREFERENCIA_USUARIO policy shape is unsafe — ${errores.join(" | ")}. ` +
        "The table must allow only the session's own row via app.current_usuario_id = usuarioId " +
        "(SELECT/INSERT/UPDATE, no admin/empresa/bootstrap branch) and no DELETE.",
    );
  }

  console.log(
    `OK: PREFERENCIA_USUARIO policies are self-write only (${policies.map((p) => p.polname).join(", ")})`,
  );
}

/**
 * "PERSONALIZACION_EMPRESA" (Ajustes S3) must be tenant-readable and
 * ADMIN-ONLY writable. EMPRESA writes are bootstrap-only since
 * 20261215120000, so the per-empresa color lives in its own table.
 *
 * Migration `20261215230000_ajustes_preferencias` creates SELECT/INSERT/UPDATE
 * policies scoped `TO systemfact_app`, with NO DELETE policy and no bootstrap
 * escape. Every write predicate must require BOTH app.current_es_admin = 'true'
 * AND the session empresa match; a policy that dropped either condition (or added
 * an OR branch) would let a non-admin tenant session or another company write
 * the row while the table-existence check stayed green.
 */
async function verifyPersonalizacionEmpresaPoliciesAreAdminOnly(): Promise<void> {
  const [rol] = await prisma.$queryRaw<{ oid: number; name: string }[]>`
    SELECT oid::int AS oid, rolname::text AS name FROM pg_roles WHERE rolname = current_user`;
  if (rol === undefined) throw new Error("could not resolve current_user oid");

  const policies = await prisma.$queryRaw<EmpresaPolicyRow[]>`
    SELECT p.polname::text AS polname,
           p.polpermissive,
           p.polcmd::text AS cmd,
           ARRAY(SELECT r.rolname::text FROM pg_roles r WHERE r.oid = ANY (p.polroles)) AS roles,
           COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS qual,
           COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS with_check
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = current_schema()
      AND c.relname = 'PERSONALIZACION_EMPRESA'
    ORDER BY p.polname`;

  if (policies.length === 0) {
    throw new Error(
      '"PERSONALIZACION_EMPRESA" has no RLS policy at all: verify the table exists in the current schema and RLS is configured',
    );
  }

  const errores: string[] = [];
  const aplicaAlRol = (p: EmpresaPolicyRow) =>
    (p.roles ?? []).length === 0 || (p.roles ?? []).includes(rol.name);
  const gucAjenoAEscritura = /app\.(current_usuario_id|current_sucursal_id|is_bootstrap|is_login_flow)/;
  const requiereAdminYEmpresa = (predicado: string) =>
    /app\.current_es_admin/.test(predicado) &&
    /=\s*'true'/.test(predicado) &&
    /app\.current_empresa_id/.test(predicado) &&
    /=\s*"?empresaId"?/.test(predicado);

  if (policies.some((p) => p.cmd === "d" || p.cmd === "*")) {
    errores.push(
      'DELETE must be denied by default on "PERSONALIZACION_EMPRESA" but found: ' +
        policies
          .filter((p) => p.cmd === "d" || p.cmd === "*")
          .map((p) => `${p.polname} (cmd ${p.cmd})`)
          .join(", "),
    );
  }

  const clausulas: Array<{ cmd: string; etiqueta: string; campo: "qual" | "with_check" }> = [
    { cmd: "w", etiqueta: "UPDATE USING", campo: "qual" },
    { cmd: "a", etiqueta: "INSERT WITH CHECK", campo: "with_check" },
    { cmd: "w", etiqueta: "UPDATE WITH CHECK", campo: "with_check" },
  ];

  for (const { cmd, etiqueta, campo } of clausulas) {
    const candidatas = policies.filter((p) => p.cmd === cmd && p.polpermissive && aplicaAlRol(p));
    if (candidatas.length === 0) {
      errores.push(`"PERSONALIZACION_EMPRESA" has no permissive ${etiqueta} policy for the runtime role`);
      continue;
    }
    for (const p of candidatas) {
      const nombre = `policy "${p.polname}" (cmd ${p.cmd})`;
      const valor = p[campo];
      if (valor === "") {
        errores.push(`${nombre} is missing its ${campo === "qual" ? "USING" : "WITH CHECK"} predicate`);
        continue;
      }
      if (!requiereAdminYEmpresa(valor)) {
        errores.push(
          `${nombre} ${campo} must require app.current_es_admin = 'true' AND current_empresa_id = "empresaId" (${valor}): ` +
            "only an admin of the row's own empresa may write it",
        );
      }
      if (gucAjenoAEscritura.test(valor)) {
        errores.push(`${nombre} ${campo} references a GUC outside the admin/empresa contract (${valor})`);
      }
      if (/\bOR\b/i.test(valor)) {
        errores.push(`${nombre} ${campo} has an OR branch; writes must be admin AND own-empresa only (${valor})`);
      }
    }
  }

  const select = policies.filter((p) => p.cmd === "r" && p.polpermissive && aplicaAlRol(p));
  if (select.length === 0) {
    errores.push('"PERSONALIZACION_EMPRESA" has no permissive SELECT policy for the runtime role (tenant reads broken)');
  }
  for (const p of select) {
    if (
      !/app\.current_empresa_id/.test(p.qual) ||
      !/=\s*"?empresaId"?/.test(p.qual)
    ) {
      errores.push(`SELECT policy "${p.polname}" lost the own-empresa read match (${p.qual})`);
    }
    if (/app\.(current_es_admin|is_bootstrap)/.test(p.qual)) {
      errores.push(`SELECT policy "${p.polname}" must stay tenant-readable without admin/bootstrap conditions`);
    }
  }

  for (const p of policies) {
    if (!p.polpermissive) {
      errores.push(`policy "${p.polname}" is RESTRICTIVE; PERSONALIZACION_EMPRESA uses permissive policies`);
    }
    if (!aplicaAlRol(p)) {
      errores.push(`policy "${p.polname}" does not apply to "${rol.name}" or PUBLIC`);
    }
  }

  if (errores.length > 0) {
    throw new Error(
      `PERSONALIZACION_EMPRESA policy shape is unsafe — ${errores.join(" | ")}. ` +
        "SELECT must be scoped to the session empresa, INSERT/UPDATE must require " +
        "app.current_es_admin = 'true' AND current_empresa_id = empresaId (no OR/bootstrap branch), " +
        "and no policy may grant DELETE.",
    );
  }

  console.log(
    `OK: PERSONALIZACION_EMPRESA policies are tenant-read/admin-write only (${policies.map((p) => p.polname).join(", ")})`,
  );
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
