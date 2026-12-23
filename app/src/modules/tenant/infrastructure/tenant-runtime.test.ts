/**
 * `getCurrentTenantContext` — the third caller of the sub-keyed identity
 * resolution (test gap R3-002 from the native bounded review on v2r-01).
 *
 * `getCurrentUser` and `resolverUsuarioDeSesion` (logout) are pinned directly
 * by `auth-identity.test.ts`; this caller was not, although it is the function
 * that decides which `TenantCtx` an entire request runs under. These tests
 * pin exactly that: resolution by `sub` (never email), the enumerated select
 * (no over-fetch), the login-flow RLS pin, and the derived `esAdmin`.
 */
import {
  getCurrentTenantContext,
  getCurrentTenantHeader,
  resolverEstadoSesionTenant,
} from "@/modules/tenant/infrastructure/tenant-runtime";

const SUB_A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";

// The Prisma client is mocked at the module boundary, mirroring
// `auth-identity.test.ts` (doubles created INSIDE the factory because Jest
// hoists `jest.mock` above every statement in this file).
jest.mock("@/lib/prisma", () => {
  const usuario = {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  };
  const movimientoAuditoria = { create: jest.fn() };
  const empresa = { findUnique: jest.fn() };
  const tx = { usuario, empresa, movimientoAuditoria, $executeRaw: jest.fn() };
  const prisma = { $transaction: jest.fn() };
  return { prisma, __usuario: usuario, __empresa: empresa, __tx: tx };
});

const { prisma, __usuario: usuario, __empresa: empresa, __tx: tx } = jest.requireMock("@/lib/prisma") as {
  prisma: { $transaction: jest.Mock };
  __usuario: { findFirst: jest.Mock; findUnique: jest.Mock; updateMany: jest.Mock };
  __empresa: { findUnique: jest.Mock };
  __tx: { $executeRaw: jest.Mock };
};

/** Fake `SupabaseClient` exposing the session through `getUser()` only. */
function supabaseWithUser(user: { id: string; email?: string | null } | null) {
  return {
    auth: {
      getUser: jest.fn().mockResolvedValue({ data: { user }, error: null }),
      signOut: jest.fn().mockResolvedValue({ error: null }),
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  prisma.$transaction.mockImplementation((fn: (t: unknown) => Promise<unknown>) =>
    fn({ usuario, empresa, $executeRaw: tx.$executeRaw }),
  );
  // Tenant kill switch (EMPRESA.activa): active unless a test says otherwise.
  empresa.findUnique.mockResolvedValue({ activa: true });
  usuario.findFirst.mockResolvedValue(null);
  usuario.findUnique.mockResolvedValue(null);
  usuario.updateMany.mockResolvedValue({ count: 1 });
  tx.$executeRaw.mockResolvedValue(0);
});

describe("getCurrentTenantContext — tenant kill switch (EMPRESA.activa)", () => {
  const usuarioActivo = {
    id: 42,
    empresaId: 7,
    sucursalId: 3,
    activo: true,
    roles: [{ rol: { nombre: "Administrador" } }],
  };

  it("resolves no context when the empresa is inactive, even for an active user", async () => {
    usuario.findFirst.mockResolvedValue(usuarioActivo);
    empresa.findUnique.mockResolvedValue({ activa: false });

    const ctx = await getCurrentTenantContext(supabaseWithUser({ id: SUB_A }) as never);

    expect(ctx).toBeNull();
    expect(empresa.findUnique).toHaveBeenCalledWith({
      where: { id: 7 },
      select: { activa: true },
    });
  });

  it("resolves no context when the empresa row cannot be read (fail closed)", async () => {
    usuario.findFirst.mockResolvedValue(usuarioActivo);
    empresa.findUnique.mockResolvedValue(null);

    expect(await getCurrentTenantContext(supabaseWithUser({ id: SUB_A }) as never)).toBeNull();
  });
});

describe("getCurrentTenantContext — resolution by sub, NOT by email", () => {
  it("builds the TenantCtx from the row resolved by sub", async () => {
    usuario.findFirst.mockResolvedValue({
      id: 42,
      empresaId: 7,
      sucursalId: 3,
      activo: true,
      roles: [{ rol: { nombre: "Administrador" } }],
    });

    const ctx = await getCurrentTenantContext(
      supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" }) as never,
    );

    // esAdmin is DERIVED from the roles relation, not a separate flag (P6).
    expect(ctx).toEqual({
      empresaId: 7,
      sucursalId: 3,
      usuarioId: 42,
      esAdmin: true,
      roles: ["Administrador"],
    });
  });

  it("derives esAdmin=false for a non-admin role", async () => {
    usuario.findFirst.mockResolvedValue({
      id: 42,
      empresaId: 7,
      sucursalId: 3,
      activo: true,
      roles: [{ rol: { nombre: "Cajero" } }],
    });

    await expect(
      getCurrentTenantContext(
        supabaseWithUser({ id: SUB_A, email: null }) as never,
      ),
    ).resolves.toEqual({
      empresaId: 7,
      sucursalId: 3,
      usuarioId: 42,
      esAdmin: false,
      roles: ["Cajero"],
    });
  });

  it("only queries by authUserId with an enumerated select (no over-fetch)", async () => {
    usuario.findFirst.mockResolvedValue({
      id: 42,
      empresaId: 7,
      sucursalId: 3,
      activo: true,
      roles: [],
    });

    await getCurrentTenantContext(
      supabaseWithUser({ id: SUB_A, email: null }) as never,
    );

    // Two-phase resolution (e2e walkthrough 2026-10-14): call #1 = anchor pin
    // ({id, empresaId, authUserId}); call #2 = caller's select (keyed on sub
    // only, enumerated, no wildcard). Reintroducing an email-keyed lookup, an
    // extra column, or a wildcard select fails here — the same guards
    // `auth-identity.test.ts` pins for the other two callers.
    expect(usuario.findFirst).toHaveBeenCalledTimes(2);
    expect(usuario.findFirst.mock.calls[0]?.[0]).toStrictEqual({
      where: { authUserId: SUB_A },
      select: { id: true, empresaId: true, authUserId: true },
    });
    expect(usuario.findFirst.mock.calls[1]?.[0]).toStrictEqual({
      where: { authUserId: SUB_A, empresaId: 7 },
      select: {
        id: true,
        empresaId: true,
        sucursalId: true,
        activo: true,
        roles: { select: { rol: { select: { nombre: true } } } },
      },
    });
    expect(usuario.findUnique).not.toHaveBeenCalled();
    // `setLoginFlow` is what makes this pre-tenant SELECT legal under RLS.
    expect(
      tx.$executeRaw.mock.calls.some(
        (call: readonly unknown[]) => String(call[0]).includes("app.is_login_flow"),
      ),
    ).toBe(true);
  });

  it("returns null for an unlinked row without building a context", async () => {
    usuario.findFirst.mockResolvedValue(null);

    await expect(
      getCurrentTenantContext(supabaseWithUser({ id: SUB_A, email: null }) as never),
    ).resolves.toBeNull();
  });

  it("treats an inactive user as unauthenticated", async () => {
    usuario.findFirst.mockResolvedValue({
      id: 42,
      empresaId: 7,
      sucursalId: 3,
      activo: false,
      roles: [{ rol: { nombre: "Administrador" } }],
    });

    await expect(
      getCurrentTenantContext(
        supabaseWithUser({ id: SUB_A, email: "ana@users.systemfact.internal" }) as never,
      ),
    ).resolves.toBeNull();
  });

  it("fails closed without querying when there is no session", async () => {
    await expect(
      getCurrentTenantContext(supabaseWithUser(null) as never),
    ).resolves.toBeNull();
    expect(usuario.findFirst).not.toHaveBeenCalled();
  });

  it("fails closed without querying when the sub claim is malformed", async () => {
    for (const bad of ["", "   ", "not-a-uuid", "aaaaaaaa111141118111aaaaaaaaaaaa"]) {
      await expect(
        getCurrentTenantContext(supabaseWithUser({ id: bad, email: null }) as never),
      ).resolves.toBeNull();
    }
    expect(usuario.findFirst).not.toHaveBeenCalled();
  });
});

/**
 * D16 (S16, hardening slice C4) — the three-way session resolution the `(app)`
 * layout and the `/sesion-invalida` route handler consume:
 *   - active context            → `{ estado: "activo", ctx }`
 *   - inactive mapped USUARIO   → `{ estado: "inactivo_mapeado", empresaId, usuarioId }`
 *   - authenticated but no resolvable row (unmapped sub / `authUserId` NULL /
 *     empresa gate) → `{ estado: "irresoluble" }`
 *   - no session                → `null` (unchanged contract)
 */
describe("resolverEstadoSesionTenant — three-way resolution (D16, S16)", () => {
  const filaActiva = {
    id: 42,
    empresaId: 7,
    sucursalId: 3,
    activo: true,
    roles: [{ rol: { nombre: "Cajero" } }],
    empresa: { nombreComercial: "Empresa Demo" },
    sucursal: { nombre: "Centro" },
  };

  it("returns the active context for an active mapped user", async () => {
    usuario.findFirst.mockResolvedValue(filaActiva);

    await expect(
      resolverEstadoSesionTenant(supabaseWithUser({ id: SUB_A }) as never),
    ).resolves.toEqual({
      estado: "activo",
      ctx: {
        empresaId: 7,
        sucursalId: 3,
        usuarioId: 42,
        esAdmin: false,
        roles: ["Cajero"],
        empresaNombre: "Empresa Demo",
        sucursalNombre: "Centro",
      },
    });
  });

  it("returns the inactive-mapped state carrying empresaId/usuarioId (audit anchor)", async () => {
    usuario.findFirst.mockResolvedValue({ ...filaActiva, activo: false });

    await expect(
      resolverEstadoSesionTenant(supabaseWithUser({ id: SUB_A }) as never),
    ).resolves.toEqual({
      estado: "inactivo_mapeado",
      empresaId: 7,
      usuarioId: 42,
    });
  });

  it("returns the unresolvable state when the session has no mapped USUARIO row", async () => {
    usuario.findFirst.mockResolvedValue(null);

    await expect(
      resolverEstadoSesionTenant(supabaseWithUser({ id: SUB_A }) as never),
    ).resolves.toEqual({ estado: "irresoluble" });
  });

  it("returns the unresolvable state when the tenant kill switch hides the row", async () => {
    // `buscarUsuarioPorAuthSub` returns null for an INACTIVE empresa — the row
    // resolves as unresolvable, never as an audit anchor.
    usuario.findFirst.mockResolvedValue(filaActiva);
    empresa.findUnique.mockResolvedValue({ activa: false });

    await expect(
      resolverEstadoSesionTenant(supabaseWithUser({ id: SUB_A }) as never),
    ).resolves.toEqual({ estado: "irresoluble" });
  });

  it("returns null (no session) without querying", async () => {
    await expect(
      resolverEstadoSesionTenant(supabaseWithUser(null) as never),
    ).resolves.toBeNull();
    expect(usuario.findFirst).not.toHaveBeenCalled();
  });
});

describe("getCurrentTenantHeader — unchanged contract over the three-way resolver", () => {
  const filaActiva = {
    id: 42,
    empresaId: 7,
    sucursalId: 3,
    activo: true,
    roles: [{ rol: { nombre: "Administrador" } }],
    empresa: { nombreComercial: "Empresa Demo" },
    sucursal: { nombre: "Centro" },
  };

  it("returns the header context for an active mapped user", async () => {
    usuario.findFirst.mockResolvedValue(filaActiva);

    await expect(
      getCurrentTenantHeader(supabaseWithUser({ id: SUB_A }) as never),
    ).resolves.toEqual({
      empresaId: 7,
      sucursalId: 3,
      usuarioId: 42,
      esAdmin: true,
      roles: ["Administrador"],
      empresaNombre: "Empresa Demo",
      sucursalNombre: "Centro",
    });
  });

  it("returns null for an inactive mapped user (historical contract)", async () => {
    usuario.findFirst.mockResolvedValue({ ...filaActiva, activo: false });

    await expect(
      getCurrentTenantHeader(supabaseWithUser({ id: SUB_A }) as never),
    ).resolves.toBeNull();
  });

  it("returns null for an unresolvable session and for no session", async () => {
    usuario.findFirst.mockResolvedValue(null);

    await expect(
      getCurrentTenantHeader(supabaseWithUser({ id: SUB_A }) as never),
    ).resolves.toBeNull();
    await expect(
      getCurrentTenantHeader(supabaseWithUser(null) as never),
    ).resolves.toBeNull();
  });
});
