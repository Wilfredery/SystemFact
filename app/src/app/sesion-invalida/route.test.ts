/**
 * Unit — `/sesion-invalida` GET route handler (D16, S16, hardening slice C4).
 *
 * The handler is the only place an authenticated-but-not-active session can be
 * cleared (a Server Component cannot write cookies — design D16). These tests
 * mock every collaborator (no DB, no auth) and pin the transport contract:
 *   - an ACTIVE re-resolution redirects to /dashboard WITHOUT signing out
 *     (a GET must never become a logout-CSRF vector);
 *   - the inactive-mapped state signs out, writes the LOGOUT audit row through
 *     the existing standalone audit path, and lands on /login;
 *   - the unresolvable (and the defensive no-session) states sign out and land
 *     on /login with NO audit row (no mapped user to attribute);
 *   - the `sb-*` clearing cookies ride the redirect EVEN when `signOut()` throws;
 *   - every response carries `Cache-Control: no-store`.
 */
import { GET } from "./route";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/client";
import { resolverEstadoSesionTenant } from "@/modules/tenant/infrastructure/tenant-runtime";
import { registrarAuditoriaSesion } from "@/modules/auth/infrastructure/auth-service";

jest.mock("next/headers", () => ({
  cookies: jest.fn(),
}));
jest.mock("@/lib/supabase/client", () => ({
  createClient: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  resolverEstadoSesionTenant: jest.fn(),
}));
jest.mock("@/modules/auth/infrastructure/auth-service", () => ({
  registrarAuditoriaSesion: jest.fn(),
}));

const signOut = jest.fn();
const estadoMock = resolverEstadoSesionTenant as unknown as jest.Mock;
const auditoriaMock = registrarAuditoriaSesion as unknown as jest.Mock;
const cookiesMock = cookies as unknown as jest.Mock;

const request = new Request("https://app.example.test/sesion-invalida");

const NOMBRES_SB = [
  "sb-ref-auth-token",
  "sb-ref-auth-token.0",
  "sb-ref-auth-token.1",
];

beforeEach(() => {
  jest.clearAllMocks();
  signOut.mockResolvedValue({ error: null });
  (createClient as unknown as jest.Mock).mockResolvedValue({
    auth: { signOut },
  });
  cookiesMock.mockResolvedValue({
    getAll: () => [
      ...NOMBRES_SB.map((name) => ({ name, value: "valor-de-sesion" })),
      { name: "sf-tema", value: "CLARO" },
    ],
  });
});

/** Expired-cookie entries the redirect response carries, by name. */
function cookiesBorradas(res: Response): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const setCookie of res.headers.getSetCookie()) {
    const nombre = setCookie.split("=")[0] ?? "";
    if (/^sb-/.test(nombre)) mapa.set(nombre, setCookie);
  }
  return mapa;
}

describe("GET /sesion-invalida", () => {
  it("an ACTIVE session is redirected to /dashboard without any sign-out (no GET logout)", async () => {
    estadoMock.mockResolvedValue({ estado: "activo", ctx: { empresaId: 7, usuarioId: 42 } });

    const res = await GET(request);

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/dashboard");
    expect(signOut).not.toHaveBeenCalled();
    expect(auditoriaMock).not.toHaveBeenCalled();
    expect(cookiesBorradas(res).size).toBe(0);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("the inactive-mapped state: sign-out, LOGOUT audit row, clearing cookies, lands on /login", async () => {
    estadoMock.mockResolvedValue({ estado: "inactivo_mapeado", empresaId: 7, usuarioId: 42 });

    const res = await GET(request);

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(auditoriaMock).toHaveBeenCalledWith("LOGOUT", {
      empresaId: 7,
      usuarioId: 42,
    });
    const borradas = cookiesBorradas(res);
    for (const nombre of NOMBRES_SB) {
      const linea = borradas.get(nombre);
      expect(linea).toBeDefined();
      expect(linea).toContain("Max-Age=0");
      expect(linea).toContain("Path=/");
    }
    // Non-auth cookies (theme) are never touched.
    expect(borradas.has("sf-tema")).toBe(false);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("the unresolvable state: sign-out and landing on /login with NO audit row", async () => {
    estadoMock.mockResolvedValue({ estado: "irresoluble" });

    const res = await GET(request);

    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(auditoriaMock).not.toHaveBeenCalled();
    expect(cookiesBorradas(res).size).toBe(NOMBRES_SB.length);
  });

  it("defensive no-session resolution: lands on /login, signs nothing out of the DB, writes no audit row", async () => {
    estadoMock.mockResolvedValue(null);

    const res = await GET(request);

    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
    // signOut is harmless without a session; the audit path never runs because
    // there is no mapped identity.
    expect(auditoriaMock).not.toHaveBeenCalled();
  });

  it("clears the sb-* cookies even when signOut() throws", async () => {
    estadoMock.mockResolvedValue({ estado: "inactivo_mapeado", empresaId: 7, usuarioId: 42 });
    signOut.mockRejectedValue(new Error("auth unavailable"));
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    try {
      const res = await GET(request);

      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
      expect(cookiesBorradas(res).size).toBe(NOMBRES_SB.length);
      for (const linea of cookiesBorradas(res).values()) {
        expect(linea).toContain("Max-Age=0");
      }
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("a failed audit write never loses the sign-out: the clearing redirect is still returned", async () => {
    estadoMock.mockResolvedValue({ estado: "inactivo_mapeado", empresaId: 7, usuarioId: 42 });
    auditoriaMock.mockRejectedValue(new Error("db caida"));
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    try {
      const res = await GET(request);

      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
      expect(cookiesBorradas(res).size).toBe(NOMBRES_SB.length);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
