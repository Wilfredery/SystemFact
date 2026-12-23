const mockHeaders = jest.fn();
const mockRedirect = jest.fn((destino: string) => {
  throw new Error(`NEXT_REDIRECT:${destino}`);
});
const mockCreateClient = jest.fn();
const mockResolverEstadoSesion = jest.fn();
const mockWithTenantTransaction = jest.fn();
const mockLeerAceptacionPendiente = jest.fn();
const mockDecidirRedireccionServidor = jest.fn();

jest.mock("next/headers", () => ({
  headers: () => mockHeaders(),
}));
jest.mock("next/navigation", () => ({
  redirect: (destino: string) => mockRedirect(destino),
}));
jest.mock("@/lib/supabase/client", () => ({
  createClient: () => mockCreateClient(),
}));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  resolverEstadoSesionTenant: (supabase: unknown) => mockResolverEstadoSesion(supabase),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: (...args: unknown[]) => mockWithTenantTransaction(...args),
}));
jest.mock("@/modules/ajustes/application/ajustes", () => ({
  leerPersonalizacionParaLayout: jest.fn(),
}));
jest.mock("@/modules/ajustes/domain/variables-css", () => ({
  construirCssPersonalizacion: () => "",
}));
jest.mock("@/shared/ui/app-shell/shell", () => ({
  AuthShell: ({ children }: { children: unknown }) => children,
}));
jest.mock("@/modules/auth/ui/AceptacionGate", () => ({
  AceptacionGate: ({ children }: { children: unknown }) => children,
}));
jest.mock("@/modules/auth/http/aceptacion-gate", () => ({
  leerAceptacionPendiente: (...args: unknown[]) => mockLeerAceptacionPendiente(...args),
  decidirRedireccionServidor: (...args: unknown[]) => mockDecidirRedireccionServidor(...args),
}));

import GroupLayout from "../layout";

const ctx = {
  empresaId: 1,
  sucursalId: 2,
  usuarioId: 3,
  esAdmin: false,
  empresaNombre: "E",
  sucursalNombre: "S",
};

// D16 (S16): the layout now consumes the three-way resolution; the active
// state wraps the same header context.
const sesionActiva = { estado: "activo", ctx } as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flush() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

describe("(app) layout parallel awaits (B3, F2)", () => {
  beforeEach(() => {
    mockRedirect.mockClear();
    mockDecidirRedireccionServidor.mockClear();
    mockCreateClient.mockResolvedValue({});
    mockResolverEstadoSesion.mockResolvedValue(sesionActiva);
    mockHeaders.mockResolvedValue(new Headers({ "x-sf-path": "/clientes" }));
    mockDecidirRedireccionServidor.mockReturnValue(null);
    mockLeerAceptacionPendiente.mockResolvedValue({ ok: true, pendientes: [] });
    mockWithTenantTransaction.mockResolvedValue(null);
  });

  it("starts acceptance and personalization before either resolves", async () => {
    const aceptacion = deferred<{ ok: true; pendientes: never[] }>();
    const personalizacion = deferred<null>();
    mockLeerAceptacionPendiente.mockReturnValue(aceptacion.promise);
    mockWithTenantTransaction.mockReturnValue(personalizacion.promise);

    const render = GroupLayout({ children: "x" });
    try {
      await flush();
      expect(mockLeerAceptacionPendiente).toHaveBeenCalledTimes(1);
      expect(mockWithTenantTransaction).toHaveBeenCalledTimes(1);
    } finally {
      aceptacion.resolve({ ok: true, pendientes: [] });
      personalizacion.resolve(null);
      await render;
    }
  });

  it("redirects unauthenticated requests to /login without running the reads", async () => {
    mockResolverEstadoSesion.mockResolvedValue(null);

    await expect(GroupLayout({ children: "secreto" })).rejects.toThrow(
      "NEXT_REDIRECT:/login",
    );
    expect(mockLeerAceptacionPendiente).not.toHaveBeenCalled();
    expect(mockWithTenantTransaction).not.toHaveBeenCalled();
  });

  // D16 (S16): an authenticated-but-not-active session must reach the cookie-
  // capable sign-out route instead of the historical /login bounce that could
  // never clear the session (the /login ↔ /dashboard loop).
  it("redirects an authenticated INACTIVE mapped user to /sesion-invalida without running the reads", async () => {
    mockResolverEstadoSesion.mockResolvedValue({
      estado: "inactivo_mapeado",
      empresaId: 1,
      usuarioId: 3,
    });

    await expect(GroupLayout({ children: "secreto" })).rejects.toThrow(
      "NEXT_REDIRECT:/sesion-invalida",
    );
    expect(mockLeerAceptacionPendiente).not.toHaveBeenCalled();
    expect(mockWithTenantTransaction).not.toHaveBeenCalled();
  });

  it("redirects an authenticated but UNRESOLVABLE session to /sesion-invalida without running the reads", async () => {
    mockResolverEstadoSesion.mockResolvedValue({ estado: "irresoluble" });

    await expect(GroupLayout({ children: "secreto" })).rejects.toThrow(
      "NEXT_REDIRECT:/sesion-invalida",
    );
    expect(mockLeerAceptacionPendiente).not.toHaveBeenCalled();
    expect(mockWithTenantTransaction).not.toHaveBeenCalled();
  });

  it("redirects to the acceptance gate with the same destination before rendering children", async () => {
    const pendientes = [{ tipo: "TERMINOS" }];
    mockLeerAceptacionPendiente.mockResolvedValue({ ok: true, pendientes });
    mockDecidirRedireccionServidor.mockReturnValue("/aceptar-terminos?next=%2Fclientes");

    await expect(GroupLayout({ children: "secreto" })).rejects.toThrow(
      "NEXT_REDIRECT:/aceptar-terminos?next=%2Fclientes",
    );
    expect(mockDecidirRedireccionServidor).toHaveBeenCalledWith("/clientes", pendientes);
    expect(mockRedirect).toHaveBeenCalledWith("/aceptar-terminos?next=%2Fclientes");
  });

  it("keeps the error visible (no redirect) when acceptance cannot be read", async () => {
    mockLeerAceptacionPendiente.mockResolvedValue({
      ok: false,
      code: "AUTH_ACEPTACION_NO_DISPONIBLE",
      message: "No disponible",
    });

    const tree = JSON.stringify(await GroupLayout({ children: "secreto" }));
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(tree).toContain("No disponible");
    expect(tree).not.toContain("secreto");
  });

  it("propagates a personalization failure before any redirect, as before", async () => {
    mockLeerAceptacionPendiente.mockResolvedValue({ ok: true, pendientes: [{ tipo: "TERMINOS" }] });
    mockDecidirRedireccionServidor.mockReturnValue("/aceptar-terminos?next=%2Fclientes");
    mockWithTenantTransaction.mockRejectedValue(new Error("DB caida"));

    await expect(GroupLayout({ children: "secreto" })).rejects.toThrow("DB caida");
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("propagates an acceptance read rejection even when personalization resolves", async () => {
    mockLeerAceptacionPendiente.mockRejectedValue(new Error("aceptacion caida"));
    mockWithTenantTransaction.mockResolvedValue(null);

    await expect(GroupLayout({ children: "secreto" })).rejects.toThrow("aceptacion caida");
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
