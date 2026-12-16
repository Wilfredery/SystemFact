/**
 * Auth use cases: sign in, sign out, and resolve the current session's context.
 *
 * This module owns THREE decisions that matter for security, and each is
 * documented at its own definition because the reasoning is the contract:
 *
 *   1. WHICH ROW A SESSION RESOLVES TO — identity comes from the immutable Auth
 *      `sub` (ADR-014), never from the synthetic email, which an Auth admin can
 *      rewrite. Resolution itself lives in `./auth-identity`; this module orders
 *      the calls.
 *   2. WHAT THE CALLER SEES ON FAILURE — the error codes are deliberately NOT
 *      uniform. See the enumeration analysis on `loginWithCredenciales`.
 *   3. WHETHER AN ATTEMPT IS AUDITED — a completed session transition writes
 *      exactly one row to `MOVIMIENTO_AUDITORIA` (REQ-AUTH-AUD-001); a rejected
 *      attempt writes none, because there is no attributable actor.
 *
 * Data access is MOSTLY delegated to `./auth-identity`; this file orchestrates.
 * The one exception is the session-transition audit write (`registrarAuditoriaSesion`),
 * which necessarily opens its OWN `prisma.$transaction` because no `TenantCtx` exists
 * yet on the login/logout path — `withTenantTransaction` is unavailable there. See its
 * docblock for why the audit write cannot simply move down a layer.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
// Leaf module on purpose, not the `tenant-runtime` barrel: `tenant-runtime`
// imports `auth-identity`, which imports this file's collaborators. Importing
// the leaf at every call site makes the cycle-avoidance explicit where the
// dependency actually is instead of relying on the re-export.
import { setLoginFlow } from "@/modules/tenant/infrastructure/login-flow";
import {
  abrirSavepoint,
  liberarSavepoint,
  revertarSavepoint,
} from "@/modules/tenant/infrastructure/savepoint";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { normalizarTema, type Tema } from "@/modules/ajustes/domain/tema";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";
import { aceptacionesDeUsuarioEnTx } from "@/modules/auth/infrastructure/aceptacion-repository";
import {
  calcularPendientes,
  type DocumentoAceptable,
} from "@/modules/auth/domain/aceptacion-legal";
import {
  AUTH_AUTENTICACION_NO_DISPONIBLE,
  AUTH_CREDENCIAL_NO_CONFIRMADA,
  AUTH_CREDENCIALES_INVALIDAS,
  AUTH_EMPRESA_INACTIVA,
  AUTH_PASSWORD_POLICY,
  AUTH_USUARIO_INACTIVO,
  messageFor,
  type AuthErrorCode,
} from "@/modules/auth/domain/errors";
import { buildSyntheticEmail } from "@/modules/auth/domain/synthetic-email";
import { normalizarAuthSub } from "@/modules/auth/domain/auth-sub";
import {
  buscarUsuarioPorAuthSub,
  buscarUsuarioPorNombreUsuario,
  empresaEstaActiva,
  enlazarAuthSub,
  resolverAuthSubDeSesion,
} from "@/modules/auth/infrastructure/auth-identity";

export type AuthResult =
  | {
      ok: true;
      /**
       * Ratified by design D2 (auth-tenant-selector): role of the authenticated
       * account, derived from the REAL `USUARIO` roles (same verdict
       * `buildTenantContext` uses). Non-admin fast path stays `/dashboard`
       * regardless of the count.
       */
      esAdmin: boolean;
      /**
       * Active SUCURSAL count of the account's empresa under RLS-safe GUCs
       * (same transaction as the session audit row). Branching input:
       * `esAdmin && activeBranchCount > 1` → `/selector-empresa-sucursal`.
       */
      activeBranchCount: number;
      /**
       * Legal documents the account still owes at their CURRENT version, read in
       * the login bootstrap window (same RLS shape as the audit row: the empresa GUC
       * is pinned to exactly this company) so the login Server Action can land
       * DIRECTLY on /aceptar-terminos when documents are owed.
       *
       * Why the action must own this redirect: the `(app)` layout gate redirects
       * during the FIRST protected render after the login transition, and that
       * action-redirect → layout-redirect chain raced the Next.js client router
       * into an empty hydrated root (black screen on /aceptar-terminos) — direct
       * navigations were never affected. One redirect from the action is the
       * race-free path; the layout gate stays as defense-in-depth for direct URLs
       * and stale sessions, where document redirects are safe.
       *
       * `null` = the read failed (login bootstrap must never block login):
       * the caller keeps the plain landing and the layout gate still enforces.
       */
      pendientes: readonly DocumentoAceptable[] | null;
      /**
       * PR-C (odd/tasks/ui-identity-arc.md follow-up + the documented gap in
       * ajustes/domain/tema.ts): the account's persisted theme preference read
       * inside the SAME login transaction that records the LOGIN audit row
       * (no extra round trip), used by the login Server Action to seed the
       * sf-tema cookie pre-paint. `null` means no PREFERENCIA_USUARIO row (or a
       * failed read, logged and ignored) so NO cookie is seeded and the
       * browser's prefers-color-scheme stays in charge until the first save.
       */
      temaPreferido: Tema | null;
    }
  | { ok: false; code: AuthErrorCode; message: string; cuentaComoIntento: boolean };

/**
 * Appends a LOGIN or LOGOUT audit row on the STANDALONE (pre-`TenantCtx`) path
 * (REQ-AUTH-AUD-001, design.md "Login/logout context").
 *
 * `withTenantTransaction` cannot run before a `TenantCtx` exists, so this opens
 * its OWN direct `prisma.$transaction`: activate the `app.is_login_flow`
 * exception, pin `app.current_empresa_id` to the SINGLE resolved company of the
 * authenticating user, then append the row through the auditoria write port with
 * `sucursalId` null (a company-wide session action). The empresa GUC is pinned to
 * exactly this one company and never widened, so the login-flow RLS exception is
 * not exploited to reach other tenants (the `audit_insert` policy's
 * `WITH CHECK empresa GUC = empresaId` is the DB-level backstop).
 *
 * PIGGYBACK (design D2, auth-tenant-selector): `sucursalesActivasDeEmpresa`
 * makes this SAME transaction return the caller-empresa's active SUCURSAL
 * count — one cheap `sucursal.count` executed inside the login bootstrap
 * window (post-enlace), WITHOUT a second transaction and WITHOUT widening any
 * GUC (the count filters `empresaId` explicitly AND rides the pinned GUC).
 * Nothing else about the row changes: the count is read-only.
 *
 * PR-C: `leerTemaPreferido` makes this SAME transaction read the account's
 * PREFERENCIA_USUARIO theme (self-read RLS via `app.current_usuario_id`, pinned
 * to the anchor). The read is savepoint-isolated: a failure is logged and
 * returns null so the audit row and the login result are never broken.
 *
 * A failure propagates (design.md: "failure propagates rather than silently
 * losing security evidence") — the caller surfaces it; we never swallow it.
 *
 * Exported so the real-DB integration harness can exercise the exact standalone
 * mechanism the login/logout paths use (the Supabase credential round-trip itself
 * is remote and cannot run in an integration test).
 */
/**
 * Reads the legal documents the authenticating account still owes, inside the login
 * bootstrap window (same RLS shape as `registrarAuditoriaSesion`: activate the
 * `app.is_login_flow` exception and pin `app.current_empresa_id` to the resolved
 * company — never widened, so the exception reaches exactly this tenant's rows).
 *
 * A failure returns `null`, NEVER a throw: login must not fail because the
 * acceptance read did — the `(app)` layout gate still enforces the documents on the
 * first protected render, so `null` degrades to the historical behavior, not to a
 * bypass. (The gate's own read is a different, strictly stronger enforcement point.)
 */
export async function leerPendientesLogin(
  anchor: { readonly empresaId: number; readonly usuarioId: number },
): Promise<readonly DocumentoAceptable[] | null> {
  try {
    return await prisma.$transaction(async (tx) => {
      await setLoginFlow(tx);
      await tx.$executeRaw`SELECT set_config('app.current_empresa_id', ${String(
        anchor.empresaId,
      )}, true)`;
      const aceptadas = await aceptacionesDeUsuarioEnTx(
        tx,
        anchor.empresaId,
        anchor.usuarioId,
      );
      return calcularPendientes(aceptadas);
    });
  } catch (error) {
    console.error(
      "[auth.login] acceptance read unavailable; the layout gate will enforce",
      error instanceof Error ? error.name : "unknown",
    );
    return null;
  }
}

/**
 * PR-C — reads the account's PREFERENCIA_USUARIO theme inside the login audit
 * transaction so seeding the sf-tema cookie adds no extra DB round trip.
 *
 * RLS: PREFERENCIA_USUARIO is self-only via `app.current_usuario_id`, so the
 * caller pins that GUC to the authenticating row's usuarioId before the read
 * (migration 20261215230000).
 *
 * NEVER BREAKS LOGIN: the seed is a pre-paint convenience over the durable row,
 * so a read failure is isolated with a savepoint (keeping the enclosing
 * transaction usable), logged, and returned as null — the login verdict and the
 * LOGIN audit row stand. No row -> null -> the action seeds no cookie.
 */
async function leerTemaPreferidoLoginEnTx(
  tx: Prisma.TransactionClient,
  usuarioId: number,
): Promise<Tema | null> {
  const SAVEPOINT = "sf_login_tema_leer";
  const prismaTx = tx as unknown as PrismaTx;
  const guarda = await abrirSavepoint(prismaTx, SAVEPOINT);
  try {
    await tx.$executeRaw`SELECT set_config('app.current_usuario_id', ${String(
      usuarioId,
    )}, true)`;
    const fila = await tx.preferenciaUsuario.findUnique({
      where: { usuarioId },
      select: { tema: true },
    });
    if (guarda) await liberarSavepoint(prismaTx, SAVEPOINT);
    if (fila === null) return null;
    return normalizarTema(fila.tema);
  } catch (error) {
    if (guarda) {
      try {
        await revertarSavepoint(prismaTx, SAVEPOINT);
      } catch (rollbackError) {
        console.error(
          "[auth.login] theme preference savepoint rollback failed",
          rollbackError instanceof Error ? rollbackError.name : "unknown",
        );
      }
    }
    console.error(
      "[auth.login] theme preference read unavailable; skipping sf-tema seed",
      error instanceof Error ? error.name : "unknown",
    );
    return null;
  }
}

export interface ResultadoAuditoriaSesion {
  readonly sucursalesActivas: number | null;
  readonly temaPreferido: Tema | null;
}

export async function registrarAuditoriaSesion(
  accion: "LOGIN" | "LOGOUT",
  anchor: { readonly empresaId: number; readonly usuarioId: number },
  options: {
    readonly sucursalesActivasDeEmpresa?: boolean;
    readonly leerTemaPreferido?: boolean;
  } = {},
): Promise<ResultadoAuditoriaSesion> {
  return prisma.$transaction(async (tx) => {
    await setLoginFlow(tx);
    await tx.$executeRaw`SELECT set_config('app.current_empresa_id', ${String(
      anchor.empresaId,
    )}, true)`;
    const sucursalesActivas =
      options.sucursalesActivasDeEmpresa === true
        ? await tx.sucursal.count({
            where: { empresaId: anchor.empresaId, activa: true },
          })
        : null;
    await registrarEventoAuditoriaEnTx(tx, anchor, {
      accion,
      entidad: "Sesion",
      idEntidad: String(anchor.usuarioId),
      sucursalId: null,
    });
    // PR-C: piggyback the preference read on this SAME login transaction.
    const temaPreferido =
      options.leerTemaPreferido === true
        ? await leerTemaPreferidoLoginEnTx(tx, anchor.usuarioId)
        : null;
    return { sucursalesActivas, temaPreferido };
  });
}

/**
 * Resolves the `{ id, empresaId }` of the USUARIO behind the current Supabase
 * session. Returns null when there is no valid session or no active mapped user
 * — so an unattributable logout writes NO audit row.
 *
 * Resolved by the immutable Auth `sub` (`USUARIO.authUserId`), NOT by decoding
 * the synthetic email (audit finding v2r-01): the email is a mutable Auth
 * attribute and therefore not a safe identity anchor. See `auth-identity.ts`.
 */
async function resolverUsuarioDeSesion(
  supabase: SupabaseClient,
): Promise<{ readonly id: number; readonly empresaId: number } | null> {
  const authSub = await resolverAuthSubDeSesion(supabase);
  if (authSub === null) return null;

  const usuario = await buscarUsuarioPorAuthSub(authSub, {
    id: true,
    empresaId: true,
    activo: true,
  });
  if (usuario === null || !usuario.activo) return null;
  return { id: usuario.id, empresaId: usuario.empresaId };
}

/**
 * Authenticates a user with `nombreUsuario` + password.
 *
 * Implements ADR-014: internally authenticates against Supabase Auth using the
 * synthetic email `<nombreUsuario>@users.systemfact.internal`.
 *
 * ON ENUMERATION — the accurate posture (do not "simplify" this into a blanket
 * claim of generic messages; the codes below are NOT uniform):
 *   - Step 1 (`signInWithPassword`) is the ONLY step reachable by a stranger, and
 *     its failure is uniform: one code, `AUTH_CREDENCIALES_INVALIDAS`, whether
 *     the account does not exist or the password is wrong. Supabase itself does
 *     not distinguish those two, so nothing here does either. Nothing is read
 *     from the DB on that path.
 *   - The two remaining codes (`AUTH_USUARIO_INACTIVO`, and the `AUTH_ENLACE_*`
 *     family) are reachable ONLY after Auth has already returned a valid session,
 *     which requires the correct password for an existing `nombreUsuario`. The
 *     caller therefore already knows WHICH account they hold credentials for, so
 *     distinguishing these outcomes discloses nothing they did not already have.
 *     They are actionable support signals ("your account is disabled", "your
 *     access was recreated", "we could not locate your user in this company"),
 *     and collapsing them into the generic code would only strand a legitimate
 *     user with no next step.
 *
 * Deliberately framework agnostic: receives the session-aware Supabase client
 * (carrying the request cookies) from the http layer.
 */
/**
 * Maps an Auth provider rejection onto the app's catalog.
 *
 * The provider is the only layer that knows WHY it refused; the client never sees its
 * words or its status. Order matters: "nothing was evaluated" outranks every content-based
 * reason below it.
 *
 * - `429` / `over_request_rate_limit` / `5xx` / transport failure → auth unavailable.
 *   Project-wide by construction here (the bucket is keyed on the server's IP) or a
 *   genuine outage, so it must not read as "your password is wrong".
 * - `weak_password` → the stored password no longer meets the current policy (docs/22 T7).
 * - everything else → the uniform credential rejection, which is what keeps the stranger
 *   reachable path free of enumeration oracles.
 */
/**
 * Classifies an Auth provider rejection.
 *
 * Two facts travel together and must not be conflated: the CODE is a message choice for the user,
 * while `cuentaComoIntento` answers "was this a guess at the password?". Deriving the second from
 * the first is exactly what let an unconfirmed account and an unusable identity be throttled
 * (review findings R3-catchall and F3), because several distinct refusals share the uniform
 * `AUTH_CREDENCIALES_INVALIDAS` message on purpose.
 *
 * Only the default branch counts: the password was evaluated and refused. Everything else means
 * nothing was evaluated (unavailable) or the password was accepted (policy, unconfirmed, banned).
 */
function clasificarRechazoDeAuth(
  error: { code?: string | null; name?: string | null; status?: number | null } | null,
): { codigo: AuthErrorCode; cuentaComoIntento: boolean } {
  if (
    error?.status === 429 ||
    error?.status === 0 ||
    (typeof error?.status === "number" && error.status >= 500) ||
    error?.code === "over_request_rate_limit" ||
    error?.name === "AuthRetryableFetchError"
  ) {
    return { codigo: AUTH_AUTENTICACION_NO_DISPONIBLE, cuentaComoIntento: false };
  }
  if (error?.code === "weak_password") {
    return { codigo: AUTH_PASSWORD_POLICY, cuentaComoIntento: false };
  }
  if (error?.code === "email_not_confirmed") {
    return { codigo: AUTH_CREDENCIAL_NO_CONFIRMADA, cuentaComoIntento: false };
  }
  if (error?.code === "user_banned") {
    // Deliberately NOT a distinct message: a "banned" answer before authentication would tell an
    // unauthenticated caller that the account exists and its state (review finding F4).
    return { codigo: AUTH_CREDENCIALES_INVALIDAS, cuentaComoIntento: false };
  }
  return { codigo: AUTH_CREDENCIALES_INVALIDAS, cuentaComoIntento: true };
}

export async function loginWithCredenciales(
  supabase: SupabaseClient,
  nombreUsuario: string,
  password: string,
): Promise<AuthResult> {
  // 1. Attempt the Supabase Auth login with the synthetic email FIRST,
  //    so the failure path is uniform regardless of whether the email
  //    exists (no user enumeration).
  const {
    data: { session, user },
    error,
  } = await supabase.auth.signInWithPassword({
    email: buildSyntheticEmail(nombreUsuario),
    password,
  });

  if (error !== null || session === null) {
    // A password that no longer satisfies the CURRENT policy is NOT a credential
    // failure: GoTrue refuses the sign-in with error code `weak_password` before the
    // user gets anywhere (docs/22 T7 raised the minimum length to 12, so every
    // account still holding a shorter one lands here on its next login). Reporting
    // "Credenciales inválidas" would be false and would strand a legitimate user.
    //
    // Matched on the STABLE error code only. The provider message is prose about the
    // policy ("Password should be at least 12 characters.") and changes whenever the
    // dashboard setting does, so matching it would turn this lookup into a guess.
    // The provider text is never returned: the catalog owns the user-facing copy, and
    // echoing it would publish policy configuration to an unauthenticated caller.
    //
    // No tenant read or write happens on this branch — same posture as the generic
    // rejection below.
    //
    // A 429 gets its own outcome too (docs/22 T3, S4): Supabase's password bucket is
    // keyed on the SERVER's IP because this runs in a Server Action, so a 429 is an
    // app-wide condition that says nothing about the person typing. Reporting it as
    // invalid credentials would be false for every user at once.
    const { codigo, cuentaComoIntento } = clasificarRechazoDeAuth(error);
    return {
      ok: false,
      code: codigo,
      message: messageFor(codigo),
      cuentaComoIntento,
    };
  }

  // 2. Authorize the mapped USUARIO row: must exist and be active.
  //    Reached ONLY with verified credentials, so `AUTH_USUARIO_INACTIVO` here is
  //    not an enumeration oracle — see the docblock. It is a distinct code from
  //    the credential failure on purpose: it tells a known holder of valid
  //    credentials why their account is refused, and the session is signed out
  //    immediately so a disabled user cannot stay logged in.
  //
  //    This IS the login-flow bootstrap, and the ONLY place the row is found by
  //    `nombreUsuario`: the credentials are already verified above, and nothing
  //    on the per-request path reads the email (audit finding v2r-01).
  //
  //    NOTA (ADR-019 / R1.B): cuando RLS está activo, este lookup se ejecuta
  //    SIN contexto de tenant todavía. Se activa la flag `app.is_login_flow`
  //    para que la policy de USUARIO lo permita (resuelve el problema
  //    gallina-huevo del path de auth).
  const usuario = await buscarUsuarioPorNombreUsuario(nombreUsuario, {
    id: true,
    activo: true,
    empresaId: true,
    // Design D2: the role verdict for the landing decision comes from the REAL
    // roles fetched in the SAME bootstrap lookup — no second auth API.
    roles: { select: { rol: { select: { nombre: true } } } },
  });

  if (usuario === null || !usuario.activo) {
    // Sign out the orphaned session so a disabled user cannot stay logged in.
    await supabase.auth.signOut();
    return {
      ok: false,
      code: AUTH_USUARIO_INACTIVO,
      message: messageFor(AUTH_USUARIO_INACTIVO),
      // Auth accepted the credentials; the account is refused for a different reason.
      cuentaComoIntento: false,
    };
  }

  // 2b. Tenant kill switch (`EMPRESA.activa`): a verified, active user of an INACTIVE
  //    empresa is refused exactly like an inactive user (signed out, not a throttle
  //    attempt). The same reachability argument holds: only a holder of valid
  //    credentials with an existing USUARIO row gets here, so the distinct code is not
  //    an enumeration oracle. A company whose row cannot be read is refused too.
  if (!(await empresaEstaActiva(usuario.empresaId))) {
    await supabase.auth.signOut();
    return {
      ok: false,
      code: AUTH_EMPRESA_INACTIVA,
      message: messageFor(AUTH_EMPRESA_INACTIVA),
      cuentaComoIntento: false,
    };
  }

  // 3. Bind the immutable Auth `sub` onto the row (audit finding v2r-01), so every
  //    later request resolves identity by `sub` instead of the mutable email.
  //    Idempotent, and it refuses BOTH directions of conflict without overwriting
  //    (see `enlazarAuthSub`).
  //
  //    A session that cannot be bound would be permanently unresolvable on the
  //    per-request path, so it is closed and the typed error surfaced instead of
  //    leaving a half-linked session behind. `signInWithPassword` already returned
  //    the verified user, so the `sub` is read from it directly rather than paying
  //    a second `getUser()` round-trip.
  const authSub = normalizarAuthSub(user?.id);
  if (authSub === null) {
    await supabase.auth.signOut();
    // WHY `AUTH_CREDENCIALES_INVALIDAS` and not a dedicated code: Auth DID
    // return a valid session here, so the honest description would be "your
    // account's identity is unusable" — but that is an internal invariant, not a
    // user-actionable condition, and it means the caller would learn something
    // about the server's state that no action of theirs could change. Fail closed
    // to the generic credential error: the session is destroyed and nothing is
    // bound. The message is the board 01 binding copy (exactly "Credenciales
    // inválidas", LOG-02-A) precisely because it says NOTHING about the cause —
    // the loose wording WAS the silence-about-cause contract, and it still is.
    return {
      ok: false,
      code: AUTH_CREDENCIALES_INVALIDAS,
      message: messageFor(AUTH_CREDENCIALES_INVALIDAS),
      // The password was RIGHT (Auth returned a session); the account's identity is unusable.
      // Never counted: throttling a user for an internal invariant they cannot fix would be the
      // falsehood this slice exists to avoid (review finding F3).
      cuentaComoIntento: false,
    };
  }

  // OPERATOR PROVENANCE (audit hardening 2026-12-14): the first-bind gate in
  // `enlazarAuthSub` requires this marker. It is read from the SIGNED session
  // user — `app_metadata` is writable exclusively by the service role, so the
  // JWT's claim cannot be forged by a credential holder, and no extra Auth
  // round-trip is needed. Provisioned-before-gate rows are unaffected: once
  // bound, `enlazarAuthSub` re-logins idempotently without consulting it.
  const appMetadata: Record<string, unknown> = (user?.app_metadata ?? {}) as Record<
    string,
    unknown
  >;
  const enlace = await enlazarAuthSub({
    authSub,
    usuarioId: usuario.id,
    empresaId: usuario.empresaId,
    provisionadoPorOperador: appMetadata["provisioned_by"] === "operator",
  });
  if (!enlace.ok) {
    await supabase.auth.signOut();
    return { ok: false, code: enlace.code, message: enlace.message, cuentaComoIntento: false };
  }

  // REQ-AUTH-AUD-001: a FULLY successful login (session established, the mapped
  // USUARIO validated active, AND the identity link bound) appends exactly one LOGIN
  // audit row. The failed-credentials, inactive-user and link-conflict rejections
  // returned above, so a rejected login writes nothing (no unauthenticated noise, no
  // enumeration side-channel in the log).
  //
  // Design D2 (auth-tenant-selector): the SAME bootstrap window piggybacks the
  // empresa's active-branch count for the post-login landing decision — the
  // count runs only AFTER credentials verified + sub bound + enlace ok, so it
  // is reached by the account holder only.
  const sesionLogin = await registrarAuditoriaSesion(
    "LOGIN",
    { empresaId: usuario.empresaId, usuarioId: usuario.id },
    { sucursalesActivasDeEmpresa: true, leerTemaPreferido: true },
  );
  const activeBranchCount = sesionLogin.sucursalesActivas;
  if (activeBranchCount === null) {
    // Cannot happen with `sucursalesActivasDeEmpresa: true`; the guard keeps
    // the payload construction explicit instead of relying on the non-null
    // assertion and the TS narrowing.
    return { ok: false, code: AUTH_CREDENCIALES_INVALIDAS, message: messageFor(AUTH_CREDENCIALES_INVALIDAS), cuentaComoIntento: false };
  }

  const esAdmin = usuario.roles.some((r) => r.rol.nombre === "Administrador");

  // Same bootstrap window (its own transaction, same GUC shape): what the account
  // still owes so the login action can land DIRECTLY on the acceptance page when
  // documents are owed (the race-free single redirect; see AuthResult.pendientes).
  const pendientes = await leerPendientesLogin({
    empresaId: usuario.empresaId,
    usuarioId: usuario.id,
  });

  return {
    ok: true,
    esAdmin,
    activeBranchCount,
    pendientes,
    temaPreferido: sesionLogin.temaPreferido,
  };
}

/**
 * Closes the Supabase Auth session for the current request and appends one LOGOUT
 * audit row (REQ-AUTH-AUD-001). The acting identity is resolved from the still-
 * present session by its immutable Auth `sub` (audit finding v2r-01) before
 * sign-out, the session is then closed, and the row is written against the
 * pre-resolved ids. An unattributable logout (no active mapped user) writes nothing.
 */
export async function logout(supabase: SupabaseClient): Promise<void> {
  const identity = await resolverUsuarioDeSesion(supabase);
  await supabase.auth.signOut();
  if (identity !== null) {
    await registrarAuditoriaSesion("LOGOUT", {
      empresaId: identity.empresaId,
      usuarioId: identity.id,
    });
  }
}

export interface CurrentUserContext {
  nombre: string;
  nombreUsuario: string;
  empresa: { id: number; nombreComercial: string } | null;
  sucursal: { id: number; nombre: string } | null;
}

/**
 * Resolves the authenticated user's context from the Supabase session,
 * enriching it with their USUARIO row (empresa + sucursal).
 *
 * Returns null when there is no valid session, when the `sub` claim is unusable,
 * or when the session has not been linked yet (`authUserId IS NULL`) — the
 * accepted one-time re-login after this column was introduced.
 *
 * Identity is resolved by the immutable Auth `sub` (`USUARIO.authUserId`), never
 * by decoding the synthetic email: ADR-014 makes email a non-credential, and an
 * Auth admin can change it, so an email-keyed binding is not tamper-resistant
 * (audit finding v2r-01).
 */
export async function getCurrentUser(
  supabase: SupabaseClient,
): Promise<CurrentUserContext | null> {
  const authSub = await resolverAuthSubDeSesion(supabase);
  if (authSub === null) {
    return null;
  }

  // NOTA (ADR-019 / R1.B): este lookup se ejecuta sin contexto de tenant
  // (el TenantCtx es lo que estamos resolviendo). `buscarUsuarioPorAuthSub`
  // activa `app.is_login_flow` para que la policy de USUARIO lo permita.
  const usuario = await buscarUsuarioPorAuthSub(authSub, {
    nombre: true,
    nombreUsuario: true,
    activo: true,
    empresa: { select: { id: true, nombreComercial: true } },
    sucursal: { select: { id: true, nombre: true } },
  });

  if (usuario === null || !usuario.activo) {
    return null;
  }

  return {
    nombre: usuario.nombre,
    nombreUsuario: usuario.nombreUsuario,
    empresa: usuario.empresa,
    sucursal: usuario.sucursal,
  };
}
