/**
 * Identity resolution and lazy `authUserId` binding (audit finding v2r-01).
 *
 * What these tests are FOR: v2r-01 was a tamper-resistance hole, not a bug report.
 * Email used to identify the `USUARIO` row, and an Auth admin can change a user's
 * email — so whoever controlled the email attribute controlled which row, and
 * therefore which `empresa`, a request resolved to. A happy-path test cannot catch
 * that class of bug, so most of what follows is deliberately adversarial: same
 * email / different sub, different email / same sub, and a row already bound to
 * another identity.
 *
 * The single most important assertion is `resolves by sub, NOT by email` below.
 * Everything else is bookkeeping around it.
 *
 * The fake Supabase client exposes the session through `getUser()` only, exactly
 * like the real one on the request path.
 */
import { LEGAL_DOCUMENTS } from "@/modules/legal/domain/legal-documents";
import { Prisma } from "@/generated/prisma/client";
import {
  getCurrentUser,
  loginWithCredenciales,
  logout,
  registrarAuditoriaSesion,
} from "@/modules/auth/infrastructure/auth-service";
import { enlazarAuthSub } from "@/modules/auth/infrastructure/auth-identity";
import { documentosVigentes } from "@/modules/auth/domain/aceptacion-legal";
import {
  AUTH_AUTENTICACION_NO_DISPONIBLE,
  AUTH_CREDENCIAL_NO_CONFIRMADA,
  AUTH_CREDENCIALES_INVALIDAS,
  AUTH_ENLACE_CONFLICTO,
  AUTH_ENLACE_NO_PROVISIONADO,
  AUTH_ENLACE_DUPLICADO,
  AUTH_EMPRESA_INACTIVA,
  AUTH_ENLACE_NO_RESUELTO,
  AUTH_PASSWORD_POLICY,
  AUTH_USUARIO_INACTIVO,
  messageFor,
} from "@/modules/auth/domain/errors";

const SUB_A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const SUB_B = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";

/** Prisma errors the real client throws, built from the same stub the code imports. */
function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
  });
}

// The `usuario` table surface the code under test touches, per test.
interface UsuarioStub {
  findFirst: jest.Mock;
  findUnique: jest.Mock;
  updateMany: jest.Mock;
  /** Asserted in the "writes NOTHING at all" probe: never called. */
  update: jest.Mock;
}

// The Prisma client is mocked at the module boundary. The doubles are created
// INSIDE the factory because Jest hoists `jest.mock` above every statement in this
// file: a factory closing over a top-level `const` would hit the temporal dead
// zone. They are read back below with `jest.requireMock`.
jest.mock("@/lib/prisma", () => {
  const usuario = {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
    update: jest.fn(),
  };
  // Successful logins append one audit row through the auditoria write port.
  const movimientoAuditoria = { create: jest.fn() };
  // Design D2: the same audit transaction piggybacks the active-branch count.
  const sucursal = { count: jest.fn() };
  // Tenant kill switch: the shared `EMPRESA.activa` primary-key lookup.
  const empresa = { findUnique: jest.fn() };
  // PR-C: persisted per-user theme preference (self-only RLS).
  const preferenciaUsuario = { findUnique: jest.fn() };
  const tx = {
    usuario,
    empresa,
    preferenciaUsuario,
    movimientoAuditoria,
    sucursal,
    usuarioAceptacion: { findMany: jest.fn() },
    $executeRaw: jest.fn(),
    $executeRawUnsafe: jest.fn(),
  };
  const prisma = { $transaction: jest.fn() };
  return {
    prisma,
    __usuario: usuario,
    __empresa: empresa,
    __preferenciaUsuario: preferenciaUsuario,
    __tx: tx,
    __sucursal: sucursal,
  };
});

interface TxStub {
  usuario: UsuarioStub;
  empresa: { findUnique: jest.Mock };
  preferenciaUsuario: { findUnique: jest.Mock };
  movimientoAuditoria: { create: jest.Mock };
  sucursal: { count: jest.Mock };
  usuarioAceptacion: { findMany: jest.Mock };
  $executeRaw: jest.Mock;
  $executeRawUnsafe: jest.Mock;
}

const {
  prisma,
  __usuario: usuario,
  __empresa: empresaModel,
  __preferenciaUsuario: preferenciaUsuarioModel,
  __tx: tx,
  __sucursal: sucursalModel,
} = jest.requireMock("@/lib/prisma") as {
  prisma: { $transaction: jest.Mock };
  __usuario: UsuarioStub;
  __empresa: TxStub["empresa"];
  __preferenciaUsuario: TxStub["preferenciaUsuario"];
  __tx: TxStub;
  __sucursal: TxStub["sucursal"];
};

/**
 * A session whose ONLY usable identity is `id` (the Auth sub). By default the
 * user carries the operator provenance marker (every production identity is
 * provisioned by the operator scripts); a test that must exercise the
 * unmarked path passes its own `app_metadata` explicitly.
 */
function supabaseWithUser(user: {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
} | null) {
  const conMarcador =
    user === null ? null : { ...user, app_metadata: user.app_metadata ?? { provisioned_by: "operator" } };
  return {
    auth: {
      getUser: jest.fn().mockResolvedValue({
        data: { user: conMarcador },
        error: null,
      }),
      signInWithPassword: jest.fn().mockResolvedValue({
        data: { session: user === null ? null : { access_token: "t" }, user: conMarcador },
        error: null,
      }),
      signOut: jest.fn().mockResolvedValue({ error: null }),
    },
  };
}

/** Fake `SupabaseClient` with only the surface auth-service calls. */
function asSupabase(fake: ReturnType<typeof supabaseWithUser>) {
  // Structural cast: the fake implements the exact members these code paths use.
  return fake as unknown as Parameters<typeof getCurrentUser>[0];
}

/** Runs the transaction callback against the stubbed tx client. */
function withTx<T>(impl: (t: TxStub) => Promise<T>): Promise<T> {
  return impl(tx);
}

const empresa = { id: 7, nombreComercial: "Acme" };
const sucursal = { id: 3, nombre: "Principal" };

/**
 * Every `set_config('<key>', <value>, true)` statement issued on the stubbed tx,
 * reconstructed back into the SQL the DB would have received.
 *
 * WHY THIS EXISTS: a tagged-template call reaches a mock as
 * `(strings, ...interpolatedValues)`, so `$executeRaw` was previously only
 * assertable with `toHaveBeenCalled()` — which passes for ANY raw statement,
 * including one that pinned the WRONG company or pinned nothing at all. Rebuilding
 * the statement lets the tests assert the GUC NAME and the VALUE, and the
 * returned array preserves ORDER and DUPLICATES, so an extra/second pin (i.e. the
 * GUC being widened) is visible as a longer list instead of being swallowed.
 *
 * Values are compared as the raw strings Prisma binds, so `String(empresaId)`
 * and a literal `'true'` both show up verbatim.
 */
function gucPins(
  executeRaw: jest.Mock,
): { readonly key: string; readonly value: string }[] {
  return executeRaw.mock.calls.flatMap((call: readonly unknown[]) => {
    const chunks = Array.from(call[0] as ArrayLike<string>);
    const values = call.slice(1);
    let statement = "";
    chunks.forEach((chunk, i) => {
      statement += chunk;
      if (i < values.length) statement += String(values[i]);
    });
    const match = /^SELECT set_config\('([^']+)', (.*), true\)$/.exec(statement);
    return match === null ? [] : [{ key: match[1]!, value: match[2]! }];
  });
}

/** Only the `app.current_empresa_id` pins, as bound strings — the tenant boundary. */
function empresaGucPins(executeRaw: jest.Mock): string[] {
  return gucPins(executeRaw)
    .filter((pin) => pin.key === "app.current_empresa_id")
    .map((pin) => pin.value);
}

/**
 * The `app.is_login_flow` pins, as bound strings — the ONE controlled exception to
 * multi-tenant isolation (ADR-019), and therefore security-critical coverage.
 *
 * Why this filter and not a bare `gucPins` length check: `setLoginFlow` is what unlocks
 * `usuario_select` before a TenantCtx exists, and it is ALSO called by
 * `registrarAuditoriaSesion`. Asserting only "some GUC was pinned" would pass if the
 * flag were dropped from all three identity functions and the audit path kept pinning
 * it, so the KEY must be filtered on explicitly.
 *
 * The value is the raw text Prisma binds, quotes included: `set_config('app.is_login_flow',
 * 'true', true)` has no interpolation, so the reconstructed statement captures `'true'`
 * (with quotes). Asserting the quotes too catches a regression to an unquoted form.
 */
function loginFlowPins(executeRaw: jest.Mock): string[] {
  return gucPins(executeRaw)
    .filter((pin) => pin.key === "app.is_login_flow")
    .map((pin) => pin.value);
}

/** Only the `app.current_usuario_id` pins (PREFERENCIA_USUARIO self-read RLS). */
function usuarioGucPins(executeRaw: jest.Mock): string[] {
  return gucPins(executeRaw)
    .filter((pin) => pin.key === "app.current_usuario_id")
    .map((pin) => pin.value);
}

/** The audit rows appended through the write port, in order. */
function auditRows(): Record<string, unknown>[] {
  return tx.movimientoAuditoria.create.mock.calls.map(
    (call: readonly [{ data: Record<string, unknown> }]) => call[0].data,
  );
}

/**
 * The full shape of the ONE session audit row the port writes. Every field is
 * spelled out (no `expect.any`) so a silent column change — a new non-null
 * default, a dropped `sucursalId: null`, a reworded `entidad` — fails here.
 * `fechaHora` is the only wildcard: it is stamped at write time.
 */
function expectedAuditRow(
  accion: "LOGIN" | "LOGOUT",
  empresaId: number,
  usuarioId: number,
): Record<string, unknown> {
  return {
    empresaId,
    sucursalId: null,
    usuarioId,
    fechaHora: expect.any(Date),
    accion,
    entidad: "Sesion",
    idEntidad: String(usuarioId),
    valorAnterior: null,
    valorNuevo: null,
    motivo: null,
  };
}

beforeEach(() => {
  // resetAllMocks (not clearAllMocks): pending `mockResolvedValueOnce` impls
  // from an earlier test must NOT leak into the next one — a queued-but-
  // unconsumed once-value silently hijacked the first `findUnique` of a later
  // test (observed as an AUTH_USUARIO_INACTIVO from a stale `{authUserId}`).
  // The impl defaults below re-establish the base state after the reset.
  jest.resetAllMocks();
  prisma.$transaction.mockImplementation(withTx);
  usuario.findFirst.mockResolvedValue(null);
  usuario.findUnique.mockResolvedValue(null);
  usuario.updateMany.mockResolvedValue({ count: 1 });
  // Base state: the empresa is active, so every pre-existing flow is unchanged (S5).
  empresaModel.findUnique.mockResolvedValue({ activa: true });
  tx.$executeRaw.mockResolvedValue(0);
  tx.$executeRawUnsafe.mockResolvedValue(0);
  preferenciaUsuarioModel.findUnique.mockResolvedValue(null);
  tx.movimientoAuditoria.create.mockResolvedValue({ id: 1 });
  sucursalModel.count.mockResolvedValue(1);
  // Base state: the account has accepted every document at its CURRENT version, so
  // `pendientes` is empty and every pre-existing flow is unchanged (S4). Derived
  // from the domain (never hardcoded versions) so a legal bump cannot break the
  // default here.
  tx.usuarioAceptacion.findMany.mockResolvedValue(documentosVigentes());
});

describe("getCurrentUser — resolution by sub, NOT by email", () => {
  it("resolves the USUARIO row from the session sub, ignoring the email entirely", async () => {
    // The email claims to be a DIFFERENT user's account. Resolution must still
    // land on the row keyed by the sub: that is the whole point of v2r-01.
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "otrousuario@users.systemfact.internal",
    });
    usuario.findFirst.mockResolvedValue({
      id: 42,
      empresaId: 7,
      nombre: "Ana",
      nombreUsuario: "ana",
      activo: true,
      empresa,
      sucursal,
    });

    const ctx = await getCurrentUser(asSupabase(supabase));

    expect(ctx).toEqual({
      nombre: "Ana",
      nombreUsuario: "ana",
      empresa,
      sucursal,
    });
    // Two-phase resolution (e2e walkthrough 2026-10-14): the anchored row is
    // read first (pin {id, empresaId, authUserId}), the tenant GUC is pinned
    // INSIDE the same tx, then the caller's select runs — Relations under
    // EMPRESA/SUCURSAL RLS need the empresa GUC (empresa_select has no
    // login-flow exception). 2 findFirst calls is the new normal.
    expect(usuario.findFirst).toHaveBeenCalledTimes(2);
    // Call #1: the anchor read, minimal attributes.
    expect(usuario.findFirst.mock.calls[0]?.[0]).toStrictEqual({
      where: { authUserId: SUB_A },
      select: { id: true, empresaId: true, authUserId: true },
    });
    // Call #2: the caller's select (the no-over-fetch claim). `toStrictEqual`
    // is exact deep equality, so adding `passwordHash: true` — or any other
    // column — fails here. The second phase also carries the explicit
    // empresaId filter (defense-in-depth same-value-as-the-pin check).
    expect(usuario.findFirst.mock.calls[1]?.[0]).toStrictEqual({
      where: { authUserId: SUB_A, empresaId: 7 },
      select: {
        nombre: true,
        nombreUsuario: true,
        activo: true,
        empresa: { select: { id: true, nombreComercial: true } },
        sucursal: { select: { id: true, nombre: true } },
      },
    });
    // No email-keyed lookup is reachable from the request path.
    expect(usuario.findUnique).not.toHaveBeenCalled();
    // `setLoginFlow` is what makes this pre-tenant SELECT legal under RLS
    // (ADR-019). Deleting it from `buscarUsuarioPorAuthSub` leaves [] here.
    expect(loginFlowPins(tx.$executeRaw)).toEqual(["'true'"]);
    // Tenant kill switch (S1): ONE primary-key lookup of EMPRESA.activa for the anchor's
    // empresa, never the caller's select, and no extra empresa pin (it rides the existing one).
    expect(empresaModel.findUnique).toHaveBeenCalledTimes(1);
    expect(empresaModel.findUnique.mock.calls[0]?.[0]).toStrictEqual({
      where: { id: 7 },
      select: { activa: true },
    });
    expect(empresaGucPins(tx.$executeRaw)).toEqual(["7"]);
  });

  it("returns null when the empresa is inactive, without serving the caller's select", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: null });
    usuario.findFirst.mockResolvedValue({ id: 42, empresaId: 7, authUserId: SUB_A });
    empresaModel.findUnique.mockResolvedValue({ activa: false });

    await expect(getCurrentUser(asSupabase(supabase))).resolves.toBeNull();
    // Fail closed BEFORE the caller's select runs: only the anchor read happened.
    expect(usuario.findFirst).toHaveBeenCalledTimes(1);
  });

  it("returns null when the EMPRESA row cannot be read (fail closed)", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: null });
    usuario.findFirst.mockResolvedValue({ id: 42, empresaId: 7, authUserId: SUB_A });
    empresaModel.findUnique.mockResolvedValue(null);

    await expect(getCurrentUser(asSupabase(supabase))).resolves.toBeNull();
    expect(usuario.findFirst).toHaveBeenCalledTimes(1);
  });

  it("does not query EMPRESA when the sub resolves to no USUARIO row", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: null });
    usuario.findFirst.mockResolvedValue(null);

    await expect(getCurrentUser(asSupabase(supabase))).resolves.toBeNull();
    expect(empresaModel.findUnique).not.toHaveBeenCalled();
  });

  it("returns null when the row is not linked yet (authUserId IS NULL)", async () => {
    // findFirst by a real sub finds nothing on an unlinked row — this is the
    // accepted one-time re-login after the column was introduced.
    const supabase = supabaseWithUser({ id: SUB_A, email: null });
    usuario.findFirst.mockResolvedValue(null);

    await expect(getCurrentUser(asSupabase(supabase))).resolves.toBeNull();
  });

  it("returns null for an inactive user even when the sub matches", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: null });
    usuario.findFirst.mockResolvedValue({
      id: 42,
      empresaId: 7,
      nombre: "Ana",
      nombreUsuario: "ana",
      activo: false,
      empresa,
      sucursal,
    });

    await expect(getCurrentUser(asSupabase(supabase))).resolves.toBeNull();
  });

  it("returns null when there is no session", async () => {
    const supabase = supabaseWithUser(null);
    await expect(getCurrentUser(asSupabase(supabase))).resolves.toBeNull();
    // Fail closed: no query at all when there is no identity to trust.
    expect(usuario.findFirst).not.toHaveBeenCalled();
  });

  it("returns null when the sub claim is blank or malformed, without querying", async () => {
    // A malformed sub must not become a DB cast error (an opaque 500).
    for (const bad of ["", "   ", "not-a-uuid", "aaaaaaaa111141118111aaaaaaaaaaaa"]) {
      const supabase = supabaseWithUser({ id: bad, email: null });
      await expect(getCurrentUser(asSupabase(supabase))).resolves.toBeNull();
    }
    expect(usuario.findFirst).not.toHaveBeenCalled();
  });

  it("tolerates a null email on a valid session (never needs the email)", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: null });
    usuario.findFirst.mockResolvedValue({
      nombre: "Ana",
      nombreUsuario: "ana",
      activo: true,
      empresa,
      sucursal,
    });

    await expect(getCurrentUser(asSupabase(supabase))).resolves.not.toBeNull();
  });
});

describe("loginWithCredenciales — prefixed usernames (multi-company C4)", () => {
  const fila = {
    id: 42,
    activo: true,
    empresaId: 7,
    roles: [{ rol: { nombre: "Administrador" } }],
  };

  it("builds the synthetic email from the FULL name and looks the row up by that same name", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "x@users.systemfact.internal" });
    usuario.findUnique.mockResolvedValueOnce(fila).mockResolvedValueOnce({ authUserId: SUB_A });

    const res = await loginWithCredenciales(asSupabase(supabase), "SOL-jperez", "pw");

    expect(res.ok).toBe(true);
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({
      email: "SOL-jperez@users.systemfact.internal",
      password: "pw",
    });
    expect(usuario.findUnique.mock.calls[0]?.[0]).toMatchObject({
      where: { nombreUsuario: "SOL-jperez" },
    });
  });

  it("a legacy unprefixed name keeps the same email derivation and lookup", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "x@users.systemfact.internal" });
    usuario.findUnique.mockResolvedValueOnce(fila).mockResolvedValueOnce({ authUserId: SUB_A });

    await loginWithCredenciales(asSupabase(supabase), "admin", "pw");

    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({
      email: "admin@users.systemfact.internal",
      password: "pw",
    });
    expect(usuario.findUnique.mock.calls[0]?.[0]).toMatchObject({
      where: { nombreUsuario: "admin" },
    });
  });

  it("an unknown prefix / user fails with the uniform credential failure and reads nothing", async () => {
    const supabase = supabaseWithUser(null);
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" },
    });

    const a = await loginWithCredenciales(asSupabase(supabase), "ZZZ-nadie", "pw");
    const b = await loginWithCredenciales(asSupabase(supabase), "nadie", "pw");

    expect(a).toStrictEqual({
      ok: false,
      code: AUTH_CREDENCIALES_INVALIDAS,
      message: messageFor(AUTH_CREDENCIALES_INVALIDAS),
      cuentaComoIntento: true,
    });
    expect(b).toStrictEqual(a);
    expect(usuario.findUnique).not.toHaveBeenCalled();
  });
});

describe("loginWithCredenciales — lazy binding of authUserId", () => {
  // Design D2: the login bootstrap now also fetches the roles (esAdmin verdict).
  const fila = {
    id: 42,
    activo: true,
    empresaId: 7,
    roles: [{ rol: { nombre: "Administrador" } }],
  };

  it("binds the sub on first login and resolves ok", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    // The bootstrap lookup (by nombreUsuario) finds the unlinked row.
    usuario.findUnique.mockResolvedValue(fila);
    // Inside enlazarAuthSub, the read of the current authUserId.
    usuario.findUnique.mockResolvedValueOnce(fila).mockResolvedValueOnce({
      authUserId: null,
    });
    // The session user must carry the operator provenance marker for the
    // first bind to proceed (service-level check of the app_metadata read).
    (supabase.auth.signInWithPassword as jest.Mock).mockResolvedValue({
      data: {
        session: { access_token: "t" },
        user: { id: SUB_A, app_metadata: { provisioned_by: "operator" } },
      },
      error: null,
    });
    // The audit write goes through its own path; keep the row update observable.
    usuario.updateMany.mockResolvedValue({ count: 1 });

    const res = await loginWithCredenciales(
      asSupabase(supabase),
      "ana",
      "correct-password",
    );

    expect(res.ok).toBe(true);
    // Bind is a compare-and-swap against an unlinked row, scoped to the
    // anchor's company: every statement here runs with the tenant GUC pinned,
    // so an `empresaId`-less filter would be a cross-tenant read/write.
    expect(usuario.updateMany).toHaveBeenCalledWith({
      where: { id: 42, empresaId: 7, authUserId: null },
      data: { authUserId: SUB_A },
    });
    expect(usuario.findUnique).toHaveBeenCalledWith({
      where: { id: 42, empresaId: 7 },
      select: { authUserId: true },
    });

    // REQ-AUTH-AUD-001 #1 — a FULLY successful login appends EXACTLY ONE LOGIN
    // row. COUNT included: `toHaveBeenCalledWith` alone would also pass on two
    // identical rows.
    expect(tx.movimientoAuditoria.create).toHaveBeenCalledTimes(1);
    expect(auditRows()).toEqual([expectedAuditRow("LOGIN", 7, 42)]);

    // The RLS GUC is pinned to the resolved company before every write — twice
    // here, once per standalone transaction (`enlazarAuthSub`, then
    // `registrarAuditoriaSesion`). Both pins must carry the SAME empresa: a
    // second, different value would mean the GUC was widened.
    // Plus the empresa-activa check's own pin (enlazar, audit, and the kill-switch lookup
    // in `empresaEstaActiva`): always the SAME single company, never widened.
    expect(empresaGucPins(tx.$executeRaw)).toEqual(["7", "7", "7", "7"]);
    // The login-flow exception is raised on ALL FOUR pre-tenant transactions of
    // this path, in order: `buscarUsuarioPorNombreUsuario`, `enlazarAuthSub`,
    // `registrarAuditoriaSesion`, `leerPendientesLogin`. The count is what makes
    // this load-bearing — dropping the flag from ANY of the four leaves three pins
    // here and fails, so the RLS `usuario_select` exception can no longer be lost
    // in silence.
    expect(loginFlowPins(tx.$executeRaw)).toEqual(["'true'", "'true'", "'true'", "'true'"]);
  });

  it("refuses the FIRST bind when the session user has no operator marker, signs out, writes nothing", async () => {
    // No `app_metadata.provisioned_by` on the signed session user (a
    // self-created auth user, or provisioning drift): the gate fails closed
    // BEFORE any bind, the session is destroyed, and the attempt is NOT
    // counted as a guess (the password was right; the state is operator-side).
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
      app_metadata: {}, // deliberately unmarked
    });
    usuario.findUnique.mockResolvedValueOnce(fila).mockResolvedValueOnce({
      authUserId: null,
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toEqual({
      ok: false,
      code: AUTH_ENLACE_NO_PROVISIONADO,
      message: messageFor(AUTH_ENLACE_NO_PROVISIONADO),
      cuentaComoIntento: false,
    });
    expect(usuario.updateMany).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).toHaveBeenCalled();
    // No audit row: the login never completed (same shape as the enlace
    // conflict path).
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("ignores a forged user_metadata marker: only app_metadata counts (v0.73.8 gate)", async () => {
    // The credential holder CAN set user_metadata (self-service API) but CANNOT
    // set app_metadata (service role only). A marker present ONLY in
    // user_metadata must therefore refuse the first bind exactly like its
    // total absence — the read in auth-service takes app_metadata alone.
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
      app_metadata: {}, // no app_metadata marker
      user_metadata: { provisioned_by: "operator" }, // forgeable channel only
    });
    usuario.findUnique.mockResolvedValueOnce(fila).mockResolvedValueOnce({
      authUserId: null,
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toEqual({
      ok: false,
      code: AUTH_ENLACE_NO_PROVISIONADO,
      message: messageFor(AUTH_ENLACE_NO_PROVISIONADO),
      cuentaComoIntento: false,
    });
    expect(usuario.updateMany).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).toHaveBeenCalled();
  });

  it("is idempotent when the row is already bound to the SAME sub", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique
      .mockResolvedValueOnce(fila) // bootstrap
      .mockResolvedValueOnce({ authUserId: SUB_A }); // already linked to us

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res.ok).toBe(true);
    // No rewrite: idempotency means the column is left alone.
    expect(usuario.updateMany).not.toHaveBeenCalled();
    // A re-login is a FULLY successful login, so it is auditable like any other.
    expect(auditRows()).toEqual([expectedAuditRow("LOGIN", 7, 42)]);
  });

  it("refuses a row already bound to a DIFFERENT sub and signs the session out", async () => {
    // Same email, different sub == the Auth user was deleted and recreated.
    // Only an admin may re-point the link; the user must not self-heal it.
    const supabase = supabaseWithUser({
      id: SUB_B,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique
      .mockResolvedValueOnce(fila) // bootstrap
      .mockResolvedValueOnce({ authUserId: SUB_A }); // bound to the OLD sub

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toEqual({
      ok: false,
      code: AUTH_ENLACE_CONFLICTO,
      cuentaComoIntento: false,
      message: expect.any(String),
    });
    // Never overwrite an existing link.
    expect(usuario.updateMany).not.toHaveBeenCalled();
    // A session that cannot be bound must not be left standing.
    expect(supabase.auth.signOut).toHaveBeenCalled();
    // REQ-AUTH-AUD-001 #2 — a rejected login appends NOTHING. Proves the link
    // rejection is not logged as a session action.
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("maps the partial-index violation (P2002) to a typed duplicate error", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique.mockResolvedValueOnce(fila).mockResolvedValueOnce({
      authUserId: null,
    });
    usuario.updateMany.mockRejectedValue(p2002());

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toEqual({
      ok: false,
      code: AUTH_ENLACE_DUPLICADO,
      cuentaComoIntento: false,
      message: expect.any(String),
    });
    // Translated, never leaked as a raw 500 / P2002 string to the caller.
    expect((res as { message: string }).message).not.toContain("P2002");
    expect(supabase.auth.signOut).toHaveBeenCalled();
    // REQ-AUTH-AUD-001 #2 — a rejected login appends NOTHING, even when the
    // failure happened after Auth had already accepted the credentials.
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("re-validates the concurrent first-login loser as ok, not conflict", async () => {
    // Two concurrent logins: our CAS update lost the race, but the winner bound
    // the SAME sub. That is a success, not a conflict.
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique
      .mockResolvedValueOnce(fila) // bootstrap
      .mockResolvedValueOnce({ authUserId: null }) // first read: unlinked
      .mockResolvedValueOnce({ authUserId: SUB_A }); // re-read: we lost, same sub
    usuario.updateMany.mockResolvedValue({ count: 0 });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res.ok).toBe(true);
  });

  it("rejects inactive users before binding and signs out", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique.mockResolvedValue({ ...fila, activo: false });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toEqual({
      ok: false,
      code: AUTH_USUARIO_INACTIVO,
      cuentaComoIntento: false,
      message: expect.any(String),
    });
    expect(usuario.updateMany).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).toHaveBeenCalled();
    // REQ-AUTH-AUD-001 #2 — an inactive user produces NO audit row: the log is
    // not polluted with failed-authentication noise, and the `AUTH_USUARIO_INACTIVO`
    // signal stays confined to the response (see auth-service's docblock on why
    // that is not an enumeration oracle).
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("refuses login for an inactive empresa: AUTH_EMPRESA_INACTIVA, signed out, not a throttle attempt", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" });
    usuario.findUnique.mockResolvedValue(fila);
    empresaModel.findUnique.mockResolvedValue({ activa: false });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toStrictEqual({
      ok: false,
      code: AUTH_EMPRESA_INACTIVA,
      message: messageFor(AUTH_EMPRESA_INACTIVA),
      cuentaComoIntento: false,
    });
    expect(supabase.auth.signOut).toHaveBeenCalled();
    // Shared helper: pins the user's empresa, then ONE primary-key read of activa.
    expect(empresaGucPins(tx.$executeRaw)).toEqual(["7"]);
    expect(empresaModel.findUnique).toHaveBeenCalledTimes(1);
    expect(empresaModel.findUnique).toHaveBeenCalledWith({
      where: { id: 7 },
      select: { activa: true },
    });
    // Nothing bound, nothing audited, no landing count.
    expect(usuario.updateMany).not.toHaveBeenCalled();
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
    expect(sucursalModel.count).not.toHaveBeenCalled();
  });

  it("refuses login when the EMPRESA row cannot be read (fail closed)", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" });
    usuario.findUnique.mockResolvedValue(fila);
    empresaModel.findUnique.mockResolvedValue(null);

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toStrictEqual({
      ok: false,
      code: AUTH_EMPRESA_INACTIVA,
      message: messageFor(AUTH_EMPRESA_INACTIVA),
      cuentaComoIntento: false,
    });
    expect(supabase.auth.signOut).toHaveBeenCalled();
    expect(usuario.updateMany).not.toHaveBeenCalled();
  });

  it("an inactive USUARIO is refused as AUTH_USUARIO_INACTIVO without touching EMPRESA", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" });
    usuario.findUnique.mockResolvedValue({ ...fila, activo: false });
    empresaModel.findUnique.mockResolvedValue({ activa: false });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res.ok ? null : res.code).toBe(AUTH_USUARIO_INACTIVO);
    expect(empresaModel.findUnique).not.toHaveBeenCalled();
  });

  it("rejects a missing or inactive USUARIO row without binding", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique.mockResolvedValue(null);

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res.ok).toBe(false);
    expect(usuario.updateMany).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).toHaveBeenCalled();
    // REQ-AUTH-AUD-001 #2 — nothing audited for a row that never resolved.
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("returns the generic credentials error and never queries when Auth rejects", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" });
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { message: "Invalid login credentials" },
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "wrong");

    expect(res).toEqual({
      ok: false,
      code: AUTH_CREDENCIALES_INVALIDAS,
      cuentaComoIntento: true,
      message: expect.any(String),
    });
    // No enumeration side channel: nothing is read or written on failure.
    expect(usuario.findUnique).not.toHaveBeenCalled();
    expect(usuario.updateMany).not.toHaveBeenCalled();
    // REQ-AUTH-AUD-001 #2 — the rejection itself is not recorded. Nothing was
    // authenticated, so there is no actor and nothing to attribute a row to.
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("surfaces a password that no longer meets the policy as its OWN outcome, not as invalid credentials", async () => {
    // docs/22 T7: raising the minimum length makes GoTrue reject an EXISTING user
    // whose stored password no longer satisfies it, at sign-in time, with
    // `code: "weak_password"`. Collapsing that into AUTH_CREDENCIALES_INVALIDAS
    // tells a legitimate user their credentials are wrong, and leaves them with no
    // next step. The provider text is never the surface either: it echoes policy
    // configuration the app does not own.
    const supabase = supabaseWithUser(null);
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: {
        name: "AuthApiError",
        message: "Password should be at least 12 characters.",
        status: 422,
        code: "weak_password",
      },
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "corta");

    expect(res).toStrictEqual({
      ok: false,
      code: AUTH_PASSWORD_POLICY,
      cuentaComoIntento: false,
      message: messageFor(AUTH_PASSWORD_POLICY),
    });
    // The catalog owns the text: no provider message, no policy number leaked.
    const message = res.ok ? null : res.message;
    expect(message).not.toContain("at least 12");
    expect(message).not.toMatch(/Password should/i);
    // Same no-enumeration posture as every other rejection.
    expect(usuario.findUnique).not.toHaveBeenCalled();
    expect(usuario.updateMany).not.toHaveBeenCalled();
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("gives an unconfirmed account its own code so it is never counted as a guess", async () => {
    // R3-catchall: the password was RIGHT. Counting this as AUTH_CREDENCIALES_INVALIDAS made
    // the login action throttle a user who typed nothing wrong.
    const supabase = supabaseWithUser(null);
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { name: "AuthApiError", message: "Email not confirmed", status: 400, code: "email_not_confirmed" },
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "correcta");

    expect(res).toStrictEqual({
      ok: false,
      code: AUTH_CREDENCIAL_NO_CONFIRMADA,
      cuentaComoIntento: false,
      message: messageFor(AUTH_CREDENCIAL_NO_CONFIRMADA),
    });
  });

  it("treats a banned account like any other rejection, so it is neither counted nor an oracle", async () => {
    // F4: a distinct "your account is banned" message before authentication would tell an
    // unauthenticated caller that the account exists and its state. The uniform rejection is used
    // instead, and `cuentaComoIntento` keeps it out of the throttle counter.
    const supabase = supabaseWithUser(null);
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { name: "AuthApiError", message: "User is banned", status: 400, code: "user_banned" },
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "correcta");

    expect(res).toStrictEqual({
      ok: false,
      code: AUTH_CREDENCIALES_INVALIDAS,
      cuentaComoIntento: false,
      message: messageFor(AUTH_CREDENCIALES_INVALIDAS),
    });
  });

  it("treats a provider that could not be reached as unavailable, never as a bad password", async () => {
    // R3-network-errors-counted-as-password-failures: a network failure arrives as an error
    // with status 0 and no code, which used to fall through to AUTH_CREDENCIALES_INVALIDAS —
    // so the login action counted an AUTH OUTAGE as a guess and could throttle a user who
    // typed the right password. Collapsing it that way also tells every user at once that
    // their credentials are wrong during a provider incident.
    const supabase = supabaseWithUser(null);
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { name: "AuthRetryableFetchError", message: "fetch failed", status: 0 },
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "correcta");

    expect(res).toStrictEqual({
      ok: false,
      code: AUTH_AUTENTICACION_NO_DISPONIBLE,
      cuentaComoIntento: false,
      message: messageFor(AUTH_AUTENTICACION_NO_DISPONIBLE),
    });
    expect(usuario.findUnique).not.toHaveBeenCalled();
  });

  it("treats a provider 5xx the same way", async () => {
    const supabase = supabaseWithUser(null);
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { name: "AuthApiError", message: "Internal error", status: 503 },
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "correcta");

    expect(res).toStrictEqual({
      ok: false,
      code: AUTH_AUTENTICACION_NO_DISPONIBLE,
      cuentaComoIntento: false,
      message: messageFor(AUTH_AUTENTICACION_NO_DISPONIBLE),
    });
  });

  it("maps a provider 429 to 'auth unavailable' instead of blaming the password", async () => {
    // docs/22 T3 / S4. Because the login is a Server Action, Supabase's password bucket
    // is keyed on the SERVER's IP, so this 429 is app-wide: it happens to users who typed
    // nothing wrong. Reporting it as AUTH_CREDENCIALES_INVALIDAS would state a falsehood
    // about their credentials and send them retrying a correct password.
    const supabase = supabaseWithUser(null);
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: {
        name: "AuthApiError",
        message: "Too many requests",
        status: 429,
        code: "over_request_rate_limit",
      },
    });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "correcta");

    expect(res).toStrictEqual({
      ok: false,
      code: AUTH_AUTENTICACION_NO_DISPONIBLE,
      cuentaComoIntento: false,
      message: messageFor(AUTH_AUTENTICACION_NO_DISPONIBLE),
    });
    // The provider's text and the raw status never reach the client.
    const message = res.ok ? null : res.message;
    expect(message).not.toContain("Too many requests");
    expect(message).not.toContain("429");
    // Same no-enumeration posture as every other rejection: nothing read, nothing written.
    expect(usuario.findUnique).not.toHaveBeenCalled();
    expect(usuario.updateMany).not.toHaveBeenCalled();
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("never counts an unusable identity as a failed password", async () => {
    // F3: Auth returned a session, so the password was RIGHT; the sub is unusable. Without this
    // pin, reverting the action to code-based counting stays green.
    const supabase = supabaseWithUser({ id: "not-a-uuid", email: "ana@users.systemfact.internal" });
    usuario.findUnique.mockResolvedValueOnce(fila).mockResolvedValueOnce({ authUserId: null });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res.ok).toBe(false);
    expect(res.ok ? null : res.cuentaComoIntento).toBe(false);
  });

  it("rejects a successful Auth sign-in whose sub is unusable (never binds '')", async () => {
    const supabase = supabaseWithUser({ id: "not-a-uuid", email: "ana@users.systemfact.internal" });
    usuario.findUnique.mockResolvedValueOnce(fila).mockResolvedValueOnce({ authUserId: null });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res.ok).toBe(false);
    // The critical guard: an unusable sub must not be written as a link.
    expect(usuario.updateMany).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).toHaveBeenCalled();
    // REQ-AUTH-AUD-001 #2 — no session was established, so no row.
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });
});

describe("loginWithCredenciales — landing payload (design D2)", () => {
  // Same bootstrap row shape as the binding describe (roles now included).
  const fila = {
    id: 42,
    activo: true,
    empresaId: 7,
    roles: [{ rol: { nombre: "Administrador" } }],
  };

  it("success carries esAdmin from REAL roles and activeBranchCount from the piggybacked count", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique
      .mockResolvedValueOnce(fila) // bootstrap (Administrador)
      .mockResolvedValueOnce({ authUserId: null });
    usuario.updateMany.mockResolvedValue({ count: 1 });
    sucursalModel.count.mockResolvedValue(2);

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toEqual({
      ok: true,
      esAdmin: true,
      activeBranchCount: 2,
      pendientes: [],
      temaPreferido: null,
    });
    // The count is scoped to the caller's empresa and ACTIVE rows only.
    expect(sucursalModel.count).toHaveBeenCalledWith({
      where: { empresaId: 7, activa: true },
    });
    // Piggyback invariant: ONE count cheque, ride inside the audit transaction —
    // no new tx for the count itself. The third pin is the empresa-activa check (S2);
    // the FOURTH is the acceptance read (leerPendientesLogin, same GUC shape, own
    // transaction so the audit one stays single-purpose).
    expect(sucursalModel.count).toHaveBeenCalledTimes(1);
    expect(empresaGucPins(tx.$executeRaw)).toEqual(["7", "7", "7", "7"]);
  });

  it("success carries the legal documents still owed, computed from the acceptance ledger", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique
      .mockResolvedValueOnce(fila)
      .mockResolvedValueOnce({ authUserId: SUB_A });
    // One accepted document at its CURRENT version; the rest are owed.
    tx.usuarioAceptacion.findMany.mockResolvedValue([
      { documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version },
    ]);

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    if (!res.ok) throw new Error("expected a successful login");
    expect(res.pendientes).toEqual([
      { documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version },
    ]);
    // The read is (empresa, usuario)-scoped and the RLS-safe shape.
    expect(tx.usuarioAceptacion.findMany).toHaveBeenCalledWith({
      where: { empresaId: 7, usuarioId: 42 },
      select: { documento: true, version: true },
      take: 500,
    });
  });

  it("an acceptance-read failure degrades to pendientes null; the login still succeeds (the layout gate enforces)", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique
      .mockResolvedValueOnce(fila)
      .mockResolvedValueOnce({ authUserId: SUB_A });
    sucursalModel.count.mockResolvedValue(2);
    tx.usuarioAceptacion.findMany.mockRejectedValue(new Error("RLS denied"));
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    try {
      const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

      expect(res).toEqual({
        ok: true,
        esAdmin: true,
        activeBranchCount: 2,
        pendientes: null,
        temaPreferido: null,
      });
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("a non-admin success carries esAdmin=false (fast path preserved)", async () => {
    const supabase = supabaseWithUser({
      id: SUB_A,
      email: "ana@users.systemfact.internal",
    });
    usuario.findUnique
      .mockResolvedValueOnce({ ...fila, roles: [{ rol: { nombre: "Cobrador" } }] })
      .mockResolvedValueOnce({ authUserId: SUB_A });

    const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

    expect(res).toEqual({
      ok: true,
      esAdmin: false,
      activeBranchCount: 1,
      pendientes: [],
      temaPreferido: null,
    });
  });

  it("rejected logins never run the branch count", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" });
    supabase.auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { message: "Invalid login credentials" },
    });

    await loginWithCredenciales(asSupabase(supabase), "ana", "wrong");

    expect(sucursalModel.count).not.toHaveBeenCalled();
    expect(preferenciaUsuarioModel.findUnique).not.toHaveBeenCalled();
  });

  describe("PR-C — theme preference read for the sf-tema cookie seed", () => {
    it("reads the row in the SAME login transaction and returns OSCURO", async () => {
      const supabase = supabaseWithUser({
        id: SUB_A,
        email: "ana@users.systemfact.internal",
      });
      usuario.findUnique
        .mockResolvedValueOnce(fila)
        .mockResolvedValueOnce({ authUserId: SUB_A });
      preferenciaUsuarioModel.findUnique.mockResolvedValue({ tema: "OSCURO" });

      const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

      expect(res).toMatchObject({
        ok: true,
        esAdmin: true,
        activeBranchCount: 1,
        pendientes: [],
        temaPreferido: "OSCURO",
      });
      expect(preferenciaUsuarioModel.findUnique).toHaveBeenCalledWith({
        where: { usuarioId: 42 },
        select: { tema: true },
      });
      // Self-read RLS needs the user GUC pinned to the authenticating row.
      expect(usuarioGucPins(tx.$executeRaw)).toEqual(["42"]);
      // No extra transaction round trip: the read rides the existing audit tx.
      expect(prisma.$transaction).toHaveBeenCalledTimes(5);
    });

    it("returns CLARO when the stored row is CLARO", async () => {
      const supabase = supabaseWithUser({
        id: SUB_A,
        email: "ana@users.systemfact.internal",
      });
      usuario.findUnique
        .mockResolvedValueOnce(fila)
        .mockResolvedValueOnce({ authUserId: SUB_A });
      preferenciaUsuarioModel.findUnique.mockResolvedValue({ tema: "CLARO" });

      const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

      expect(res).toMatchObject({ ok: true, temaPreferido: "CLARO" });
    });

    it("pins app.current_usuario_id INSIDE the same $transaction callback as the audit create and preference read", async () => {
      const supabase = supabaseWithUser({
        id: SUB_A,
        email: "ana@users.systemfact.internal",
      });
      usuario.findUnique
        .mockResolvedValueOnce(fila)
        .mockResolvedValueOnce({ authUserId: SUB_A });

      const eventosPorTx = new Map<number, string[]>();
      let txActual: number | null = null;
      let siguienteTx = 0;
      const registrar = (evento: string) => {
        if (txActual === null) return;
        const actuales = eventosPorTx.get(txActual) ?? [];
        actuales.push(evento);
        eventosPorTx.set(txActual, actuales);
      };

      prisma.$transaction.mockImplementation(
        async (fn: (t: TxStub) => Promise<unknown>) => {
          siguienteTx += 1;
          const id = siguienteTx;
          txActual = id;
          try {
            return await fn(tx);
          } finally {
            txActual = null;
          }
        },
      );
      tx.$executeRaw.mockImplementation(
        async (strings: readonly string[], ...values: unknown[]) => {
          const sentencia = strings.reduce(
            (acc, chunk, i) =>
              acc + chunk + (i < values.length ? String(values[i]) : ""),
            "",
          );
          if (sentencia.includes("set_config('app.current_usuario_id'")) {
            registrar(`pin-usuario:${values[0] === undefined ? "" : String(values[0])}`);
          }
          return 0;
        },
      );
      tx.movimientoAuditoria.create.mockImplementation(async () => {
        registrar("audit");
        return { id: 1 };
      });
      preferenciaUsuarioModel.findUnique.mockImplementation(async () => {
        registrar("pref");
        return { tema: "OSCURO" };
      });

      const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");
      expect(res).toMatchObject({ ok: true, temaPreferido: "OSCURO" });

      const txAuditoria = [...eventosPorTx.entries()].filter(([, eventos]) =>
        eventos.includes("audit"),
      );
      expect(txAuditoria).toHaveLength(1);
      const [idAuditoria, eventosAuditoria] = txAuditoria[0]!;
      // Placement: audit create, user GUC pin and preference read all live in
      // the SAME $transaction callback (no extra tx, no pre-tx pin).
      expect(eventosAuditoria).toContain("pref");
      expect(eventosAuditoria).toContain("pin-usuario:42");
      expect(eventosAuditoria.indexOf("pin-usuario:42")).toBeLessThan(
        eventosAuditoria.indexOf("pref"),
      );
      // The user GUC pin appears in that transaction only, nowhere else.
      expect(
        [...eventosPorTx.entries()]
          .filter(([, eventos]) =>
            eventos.some((evento) => evento.startsWith("pin-usuario:")),
          )
          .map(([id]) => id),
      ).toEqual([idAuditoria]);
    });

    it("returns null when the user has no preference row (no cookie gets seeded)", async () => {
      const supabase = supabaseWithUser({
        id: SUB_A,
        email: "ana@users.systemfact.internal",
      });
      usuario.findUnique
        .mockResolvedValueOnce(fila)
        .mockResolvedValueOnce({ authUserId: SUB_A });
      preferenciaUsuarioModel.findUnique.mockResolvedValue(null);

      const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

      expect(res).toMatchObject({ ok: true, temaPreferido: null });
      expect(preferenciaUsuarioModel.findUnique).toHaveBeenCalledTimes(1);
    });

    it("logs and still succeeds when the preference read fails (never blocks login)", async () => {
      const supabase = supabaseWithUser({
        id: SUB_A,
        email: "ana@users.systemfact.internal",
      });
      usuario.findUnique
        .mockResolvedValueOnce(fila)
        .mockResolvedValueOnce({ authUserId: SUB_A });
      preferenciaUsuarioModel.findUnique.mockRejectedValue(new Error("RLS denied"));
      const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

      try {
        const res = await loginWithCredenciales(asSupabase(supabase), "ana", "pw");

        expect(res).toMatchObject({
          ok: true,
          esAdmin: true,
          activeBranchCount: 1,
          pendientes: [],
          temaPreferido: null,
        });
        expect(errorSpy).toHaveBeenCalled();
        // The audit row still commits; the preference failure is isolated.
        expect(tx.movimientoAuditoria.create).toHaveBeenCalledTimes(1);
      } finally {
        errorSpy.mockRestore();
      }
    });
  });
});

describe("logout — attribution by sub", () => {
  it("writes nothing when the session has no linked USUARIO row", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: null });
    usuario.findFirst.mockResolvedValue(null);

    await logout(asSupabase(supabase));

    expect(supabase.auth.signOut).toHaveBeenCalled();
    // No attributable actor → no audit row. Resolution is by sub (findFirst),
    // never by decoding the email.
    expect(usuario.findUnique).not.toHaveBeenCalled();
    // REQ-AUTH-AUD-001 #4 — asserted on the WRITE PORT, not indirectly on the
    // absence of a lookup. A row written against an unattributable logout would
    // have to invent a `usuarioId`; proving the port is never reached is the
    // only way to prove that cannot happen.
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("closes the session and resolves the actor by sub", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" });
    usuario.findFirst.mockResolvedValue({ id: 42, empresaId: 7, activo: true });

    await logout(asSupabase(supabase));

    expect(supabase.auth.signOut).toHaveBeenCalled();
    // Two-phase resolution (e2e walkthrough 2026-10-14): call #1 is the anchor
    // read ({id, empresaId, authUserId}); call #2 is the caller's select —
    // enumerated exactly so `passwordHash` cannot sneak in.
    expect(usuario.findFirst.mock.calls[0]?.[0]).toStrictEqual({
      where: { authUserId: SUB_A },
      select: { id: true, empresaId: true, authUserId: true },
    });
    expect(usuario.findFirst.mock.calls[1]?.[0]).toStrictEqual({
      where: { authUserId: SUB_A, empresaId: 7 },
      select: { id: true, empresaId: true, activo: true },
    });
    // `resolverUsuarioDeSesion` pins the login-flow flag for its pre-tenant SELECT.
    expect(loginFlowPins(tx.$executeRaw)).toEqual(["'true'", "'true'"]);
    // REQ-AUTH-AUD-001 #3 — exactly ONE LOGOUT row, attributed to the resolved
    // user AND the empresa that owns them. Asserting `empresaId: 7` is the point:
    // a row written under the wrong tenant's GUC would still pass a naive
    // "some row was written" check.
    expect(tx.movimientoAuditoria.create).toHaveBeenCalledTimes(1);
    expect(auditRows()).toEqual([expectedAuditRow("LOGOUT", 7, 42)]);
    // The audit transaction plus the 2-phase search pin the empresa GUC to the
    // resolved company — the same value twice, never widened: the GUC never
    // leaves the user's OWN empresa (walkthrough 2026-10-14: the relation
    // select needs the pin INSIDE the resolving tx).
    expect(empresaGucPins(tx.$executeRaw)).toEqual(["7", "7"]);
  });

  it("writes no audit row for a session of an inactive empresa, but still signs out", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" });
    usuario.findFirst.mockResolvedValue({ id: 42, empresaId: 7, activo: true });
    empresaModel.findUnique.mockResolvedValue({ activa: false });

    await logout(asSupabase(supabase));

    expect(supabase.auth.signOut).toHaveBeenCalled();
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });

  it("ignores an inactive user and still signs out", async () => {
    const supabase = supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" });
    usuario.findFirst.mockResolvedValue({ id: 42, empresaId: 7, activo: false });

    await logout(asSupabase(supabase));

    expect(supabase.auth.signOut).toHaveBeenCalled();
    // An inactive (or deleted) actor is not attributable for audit purposes:
    // the row would be filed against a disabled account, so nothing is written.
    expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
  });
});

describe("RLS GUC pinning — the load-bearing defense-in-depth boundary", () => {
  it("enlazarAuthSub pins app.current_empresa_id to exactly the anchor's empresa", async () => {
    usuario.findUnique.mockResolvedValue({ authUserId: null });

    const res = await enlazarAuthSub({ authSub: SUB_A, usuarioId: 42, empresaId: 7, provisionadoPorOperador: true });

    expect(res.ok).toBe(true);
    // EXACTLY one pin, to empresa 7. A missing pin, a pin to any other company,
    // or a second pin widening the GUC each fail this line.
    expect(empresaGucPins(tx.$executeRaw)).toEqual(["7"]);
    // `usuario_update` (migration 20261114120000) authorizes this UPDATE only through
    // its login-flow branch: flag + empresa pin + the unbound-to-bound `authUserId`
    // transition, so the empresa pin above is required. The flag is also pinned because
    // the SELECTs on this same transaction (the two `findUnique` reads above) run
    // under `usuario_select`, which DOES honor it. Losing it fails here.
    expect(loginFlowPins(tx.$executeRaw)).toEqual(["'true'"]);
  });

  it("enlazarAuthSub pins a DIFFERENT empresa when the anchor names one (no hardcoding)", async () => {
    // Guards against a "lucky" assertion: the value must track the anchor, so a
    // regression that hardcodes or ignores `anchor.empresaId` is visible here.
    usuario.findUnique.mockResolvedValue({ authUserId: null });

    const res = await enlazarAuthSub({ authSub: SUB_A, usuarioId: 42, empresaId: 99, provisionadoPorOperador: true });

    expect(res.ok).toBe(true);
    expect(empresaGucPins(tx.$executeRaw)).toEqual(["99"]);
  });

  it("registrarAuditoriaSesion pins the empresa GUC to the anchor's empresa, exactly once", async () => {
    await registrarAuditoriaSesion("LOGIN", { empresaId: 7, usuarioId: 42 });

    // The audit row's own empresaId is pinned before the insert, so the
    // `audit_insert` WITH CHECK can only ever be satisfied for this one company.
    expect(empresaGucPins(tx.$executeRaw)).toEqual(["7"]);
    expect(auditRows()).toEqual([expectedAuditRow("LOGIN", 7, 42)]);
  });

  it("a row belonging to another empresa is never bound (fails closed as unresolved)", async () => {
    // The anchor says empresa 7 but the row lives in empresa 99. The empresaId
    // filter hides it from BOTH the read and the CAS, so the update counts 0 and
    // the re-read (same scope) cannot resolve it either → typed refusal, and
    // critically: no write.
    //
    // The code is AUTH_ENLACE_NO_RESUELTO, NOT AUTH_ENLACE_CONFLICTO: nothing was
    // found to conflict with. Reporting the conflict code told support "your access
    // was recreated" for what is really an unresolvable row.
    usuario.findUnique.mockResolvedValue(null);
    usuario.updateMany.mockResolvedValue({ count: 0 });

    const res = await enlazarAuthSub({ authSub: SUB_A, usuarioId: 42, empresaId: 7, provisionadoPorOperador: true });

    expect(res).toEqual({
      ok: false,
      code: AUTH_ENLACE_NO_RESUELTO,
      message: expect.any(String),
    });
    // Tenant-blind: the user-facing text must not disclose that a row exists in
    // another empresa, nor which one. Fails closed without leaking the boundary.
    const message = (res as { message: string }).message;
    expect(message).not.toMatch(/99|otra empresa|empresa 99/i);
    expect(usuario.findUnique).toHaveBeenNthCalledWith(2, {
      where: { id: 42, empresaId: 7 },
      select: { authUserId: true },
    });
    expect(usuario.updateMany).toHaveBeenCalledWith({
      where: { id: 42, empresaId: 7, authUserId: null },
      data: { authUserId: SUB_A },
    });
  });

  describe("first-bind provenance — the operator marker gates the INITIAL link only", () => {
    it("refuses the FIRST bind without the operator marker and writes nothing", async () => {
      // The row is unbound and the caller did not prove operator provenance:
      // fail closed BEFORE any write. A self-registered (non-operator) auth user
      // must never be able to claim a provisioned USUARIO row by logging in.
      usuario.findUnique.mockResolvedValue({ authUserId: null });

      const res = await enlazarAuthSub({
        authSub: SUB_A,
        usuarioId: 42,
        empresaId: 7,
        provisionadoPorOperador: false,
      });

      expect(res).toEqual({
        ok: false,
        code: AUTH_ENLACE_NO_PROVISIONADO,
        message: expect.any(String),
      });
      // No CAS write, and no second read: the refusal happens before either.
      expect(usuario.updateMany).not.toHaveBeenCalled();
      expect(usuario.findUnique).toHaveBeenCalledTimes(1);
    });

    it("performs the first bind when the operator marker is present", async () => {
      usuario.findUnique.mockResolvedValue({ authUserId: null });

      const res = await enlazarAuthSub({
        authSub: SUB_A,
        usuarioId: 42,
        empresaId: 7,
        provisionadoPorOperador: true,
      });

      expect(res).toEqual({ ok: true });
      expect(usuario.updateMany).toHaveBeenCalledWith({
        where: { id: 42, empresaId: 7, authUserId: null },
        data: { authUserId: SUB_A },
      });
    });

    it("does NOT require the marker on an IDEMPOTENT re-login (already bound)", async () => {
      // Every auth user provisioned before this gate exists is already bound on
      // its first login; the marker check must never block a later re-login, and
      // no backfill is needed for existing prod rows.
      usuario.findUnique.mockResolvedValue({ authUserId: SUB_A });

      const res = await enlazarAuthSub({
        authSub: SUB_A,
        usuarioId: 42,
        empresaId: 7,
        provisionadoPorOperador: false,
      });

      expect(res).toEqual({ ok: true });
      expect(usuario.updateMany).not.toHaveBeenCalled();
    });

    it("refuses an ABSENT row without the marker with NO_PROVISIONADO, not NO_RESUELTO", async () => {
      // Gate ordering: the provenance check fires before any row resolution,
      // so an absent row reads as the operator-actionable cause (provisioning
      // drift) rather than the tenant-blind NO_RESUELTO. Either way nothing
      // is bound and nothing is written — the indistinguishability that
      // matters is never across empresas.
      usuario.findUnique.mockResolvedValue(null);

      const res = await enlazarAuthSub({
        authSub: SUB_A,
        usuarioId: 42,
        empresaId: 7,
        provisionadoPorOperador: false,
      });

      expect(res).toEqual({
        ok: false,
        code: AUTH_ENLACE_NO_PROVISIONADO,
        message: expect.any(String),
      });
      expect(usuario.updateMany).not.toHaveBeenCalled();
      expect(usuario.findUnique).toHaveBeenCalledTimes(1);
    });

    it("writes NOTHING at all on an unmarked first bind (CAS, row update, audit)", async () => {
      usuario.findUnique.mockResolvedValue({ authUserId: null });

      const res = await enlazarAuthSub({
        authSub: SUB_A,
        usuarioId: 42,
        empresaId: 7,
        provisionadoPorOperador: false,
      });

      expect(res.ok).toBe(false);
      expect(usuario.updateMany).not.toHaveBeenCalled();
      expect(tx.usuario.update).not.toHaveBeenCalled();
      expect(tx.movimientoAuditoria.create).not.toHaveBeenCalled();
    });

    it("still reports AUTH_ENLACE_CONFLICTO for a row bound to a DIFFERENT sub, marker or not", async () => {
      // The provenance gate is about the INITIAL link; a row already holding a
      // different sub is the pre-existing conflict and keeps its own code.
      usuario.findUnique.mockResolvedValue({ authUserId: SUB_B });

      const res = await enlazarAuthSub({
        authSub: SUB_A,
        usuarioId: 42,
        empresaId: 7,
        provisionadoPorOperador: false,
      });

      expect(res).toEqual({
        ok: false,
        code: AUTH_ENLACE_CONFLICTO,
        message: expect.any(String),
      });
      expect(usuario.updateMany).not.toHaveBeenCalled();
    });
  });
});
