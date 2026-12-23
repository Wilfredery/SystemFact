import { NextRequest } from "next/server";

const getUser = jest.fn();
const getClaims = jest.fn();
const mockPrepararRespuesta = jest.fn();

jest.mock("@/lib/env", () => ({
  serverEnv: {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  },
}));

jest.mock("@/lib/supabase/proxy", () => ({
  createProxyClient: (_request: unknown, response: unknown) => {
    mockPrepararRespuesta(response);
    // Both auth entry points are exposed so the "which one was called" pins are real
    // (JD-A-005: a mock with only getClaims would make `getUser not called` vacuous).
    return { auth: { getUser, getClaims } };
  },
}));

import { proxy } from "./proxy";

const SESION_OK_USER = { data: { user: { id: "u1" } }, error: null };
const SESION_OK_CLAIMS = { data: { claims: { sub: "u1" } }, error: null };
const SIN_USUARIO = {
  data: { user: null },
  error: { name: "AuthSessionMissingError", message: "Auth session missing!" },
};
const SIN_SESION = {
  data: null,
  error: { name: "AuthSessionMissingError", message: "Auth session missing!" },
};

type RespuestaMutable = {
  cookies: {
    set: (name: string, value: string, options: Record<string, unknown>) => void;
  };
  headers: { set: (name: string, value: string) => void };
};

function request(pathname: string, headers?: Record<string, string>): NextRequest {
  return new NextRequest(`https://app.example.test${pathname}`, { headers });
}

/** Request headers Next forwards downstream, listed in `x-middleware-override-headers`. */
function forwarded(response: Response, name: string): string | null {
  const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
  return overridden.includes(name) ? response.headers.get(`x-middleware-request-${name}`) : null;
}

function simularRefrescoDeSesion(): void {
  mockPrepararRespuesta.mockImplementation((response: RespuestaMutable) => {
    response.cookies.set("sb-access-token", "refreshed", {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
    });
    response.headers.set("cache-control", "no-store");
  });
}

function simularRemocionDeSesion(): void {
  mockPrepararRespuesta.mockImplementation((response: RespuestaMutable) => {
    response.cookies.set("sb-access-token", "", { path: "/", maxAge: 0 });
    response.headers.set("cache-control", "no-store");
  });
}

describe("proxy auth gate", () => {
  beforeEach(() => {
    getUser.mockReset();
    getClaims.mockReset();
    mockPrepararRespuesta.mockReset();
  });

  describe("legal pages are open to everyone (legal-compliance-pages S2)", () => {
    it.each(["/privacidad", "/terminos"])(
      "%s without a session is served, not sent to /login",
      async (pathname) => {
        const response = await proxy(request(pathname));

        expect(response.status).toBe(200);
        expect(response.headers.get("location")).toBeNull();
        expect(response.headers.get("content-security-policy")).toContain(
          "nonce-",
        );
        // Legal pages read no session: neither auth entry point may be asked.
        expect(getUser).not.toHaveBeenCalled();
        expect(getClaims).not.toHaveBeenCalled();
      },
    );

    it.each(["/privacidad", "/terminos"])(
      "%s with a session is served, not sent to /dashboard",
      async (pathname) => {
        const response = await proxy(request(pathname));

        expect(response.status).toBe(200);
        expect(response.headers.get("location")).toBeNull();
        expect(getUser).not.toHaveBeenCalled();
        expect(getClaims).not.toHaveBeenCalled();
      },
    );
  });

  describe("public invoice PDF route is open to everyone (factura-pdf-qr T5, S9)", () => {
    const SEGMENTO = `v1.1.2.3.${"A".repeat(43)}`;

    it("/f/<segmento> without a session reaches the route: no redirect, no auth call, CSP nonce kept", async () => {
      const response = await proxy(request(`/f/${SEGMENTO}`));

      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("content-security-policy")).toContain("nonce-");
      expect(forwarded(response, "x-nonce")).toMatch(/\S+/);
      expect(mockPrepararRespuesta).not.toHaveBeenCalled();
      expect(getUser).not.toHaveBeenCalled();
      expect(getClaims).not.toHaveBeenCalled();
    });

    it("/f/<segmento> with a session is not redirected either, and sets no cookies", async () => {
      getUser.mockResolvedValue(SESION_OK_USER);
      getClaims.mockResolvedValue(SESION_OK_CLAIMS);

      const response = await proxy(request(`/f/${SEGMENTO}`));

      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(getUser).not.toHaveBeenCalled();
      expect(getClaims).not.toHaveBeenCalled();
    });

    it("a look-alike (/fx/..., /facturas) is still protected", async () => {
      getClaims.mockResolvedValue(SIN_SESION);

      for (const pathname of ["/fx/abc", "/facturas", "/f"]) {
        const response = await proxy(request(pathname));
        expect(response.status).toBe(307);
        expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
      }
    });

    it("neighbours keep their behavior: /privacidad is open and /dashboard needs a session", async () => {
      const legal = await proxy(request("/privacidad"));
      expect(legal.status).toBe(200);
      expect(getClaims).not.toHaveBeenCalled();

      getClaims.mockResolvedValue(SIN_SESION);
      const dashboard = await proxy(request("/dashboard"));
      expect(dashboard.status).toBe(307);
      expect(new URL(dashboard.headers.get("location")!).pathname).toBe("/login");
    });
  });

  describe("session check split by path (JD round 1: JD-A-001 / JD-B-001)", () => {
    it("protected routes verify with getClaims and never call getUser", async () => {
      getClaims.mockResolvedValue(SESION_OK_CLAIMS);

      const response = await proxy(request("/dashboard"));

      expect(response.status).toBe(200);
      expect(getClaims).toHaveBeenCalledTimes(1);
      expect(getUser).not.toHaveBeenCalled();
    });

    it("/login (and its subpaths) verifies with getUser and never calls getClaims", async () => {
      getUser.mockResolvedValue(SIN_USUARIO);

      const login = await proxy(request("/login"));
      expect(login.status).toBe(200);
      expect(getUser).toHaveBeenCalledTimes(1);
      expect(getClaims).not.toHaveBeenCalled();

      getUser.mockClear();
      const sub = await proxy(request("/login/ayuda"));
      expect(sub.status).toBe(200);
      expect(getUser).toHaveBeenCalledTimes(1);
      expect(getClaims).not.toHaveBeenCalled();
    });

    it("a look-alike of a public path is still protected (getClaims, never getUser)", async () => {
      getClaims.mockResolvedValue(SIN_SESION);

      const response = await proxy(request("/loginx"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
      expect(getClaims).toHaveBeenCalledTimes(1);
      expect(getUser).not.toHaveBeenCalled();
    });

    it("a revoked session cannot loop: /login serves the form and clears the stale cookie", async () => {
      // A revoked session: claims would say authenticated, Auth says no user.
      getClaims.mockResolvedValue(SESION_OK_CLAIMS);
      getUser.mockResolvedValue(SIN_USUARIO);
      simularRemocionDeSesion();

      const response = await proxy(request("/login"));

      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(getClaims).not.toHaveBeenCalled();
      expect(getUser).toHaveBeenCalledTimes(1);
      const cookies = response.headers.getSetCookie().join(";");
      expect(cookies).toContain("sb-access-token=;");
      expect(cookies.toLowerCase()).toContain("max-age=0");
      expect(response.headers.get("cache-control")).toBe("no-store");
    });

    it("a revoked session on a protected path is served to the handler, never decided by the proxy", async () => {
      // The layout's getUser rejects it and redirects to /login; the proxy must not
      // bounce it back to /dashboard (that bounce is what created the loop).
      getClaims.mockResolvedValue(SESION_OK_CLAIMS);
      getUser.mockResolvedValue(SIN_USUARIO);

      const response = await proxy(request("/dashboard"));

      expect(response.status).toBe(200);
      expect(getClaims).toHaveBeenCalledTimes(1);
      expect(getUser).not.toHaveBeenCalled();
    });

    it("a getClaims error result is treated as unauthenticated", async () => {
      getClaims.mockResolvedValue(SIN_SESION);

      const response = await proxy(request("/dashboard"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
    });

    it("a getClaims rejection is treated as unauthenticated (fail closed, no 500)", async () => {
      getClaims.mockRejectedValue(new Error("Invalid UTF-8 sequence"));

      const response = await proxy(request("/dashboard"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
    });
  });

  describe("existing behavior is unchanged", () => {
    it("a protected route without a session redirects to /login", async () => {
      getClaims.mockResolvedValue(SIN_SESION);

      const response = await proxy(request("/dashboard"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(
        "/login",
      );
    });

    it("a look-alike of a legal path is still protected", async () => {
      getClaims.mockResolvedValue(SIN_SESION);

      const response = await proxy(request("/privacidades"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(
        "/login",
      );
    });

    it("/login without a session is served", async () => {
      getUser.mockResolvedValue(SIN_USUARIO);

      const response = await proxy(request("/login"));

      expect(response.status).toBe(200);
    });

    it("/login with a session redirects to /dashboard", async () => {
      getUser.mockResolvedValue(SESION_OK_USER);

      const response = await proxy(request("/login"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(
        "/dashboard",
      );
    });
  });

  describe("request path for the terms gate (data-lifecycle S4)", () => {
    it("forwards pathname + search as a REQUEST header, next to the CSP nonce headers", async () => {
      getClaims.mockResolvedValue(SESION_OK_CLAIMS);

      const response = await proxy(request("/clientes?q=ana&page=2"));

      expect(forwarded(response, "x-sf-path")).toBe("/clientes?q=ana&page=2");
      expect(forwarded(response, "x-nonce")).toMatch(/\S+/);
      expect(forwarded(response, "content-security-policy")).toContain("nonce-");
      // never leaked to the browser
      expect(response.headers.get("x-sf-path")).toBeNull();
    });

    it("drops Next's _rsc cache-busting param from the forwarded path", async () => {
      getClaims.mockResolvedValue(SESION_OK_CLAIMS);

      const response = await proxy(request("/clientes?_rsc=abc&q=1"));

      expect(forwarded(response, "x-sf-path")).toBe("/clientes?q=1");
    });

    it("overwrites a forged client-supplied x-sf-path", async () => {
      getClaims.mockResolvedValue(SESION_OK_CLAIMS);

      const response = await proxy(
        request("/clientes", { "x-sf-path": "/aceptar-terminos" }),
      );

      expect(forwarded(response, "x-sf-path")).toBe("/clientes");
    });

    it("also overwrites a forged value on pages served without a session lookup", async () => {
      const response = await proxy(request("/terminos", { "x-sf-path": "/login" }));

      expect(forwarded(response, "x-sf-path")).toBe("/terminos");
    });
  });

  describe("redirect branches keep the refreshed session headers (X-8448819320)", () => {
    it.each([
      [
        "authenticated on /login -> /dashboard",
        "/login",
        { id: "u1" },
        "/dashboard",
      ],
      [
        "unauthenticated on protected /dashboard -> /login",
        "/dashboard",
        null,
        "/login",
      ],
    ])("carries Set-Cookie and cache headers onto the redirect: %s", async (_caso, ruta, user, destino) => {
      simularRefrescoDeSesion();

      if (ruta === "/login") {
        getUser.mockResolvedValue(
          user === null ? SIN_USUARIO : SESION_OK_USER,
        );
        getClaims.mockResolvedValue(SESION_OK_CLAIMS);
      } else {
        getClaims.mockResolvedValue(user === null ? SIN_SESION : SESION_OK_CLAIMS);
        getUser.mockResolvedValue(SESION_OK_USER);
      }

      const response = await proxy(request(ruta));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(destino);
      expect(response.headers.getSetCookie().join(";")).toContain(
        "sb-access-token=refreshed",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-security-policy")).toContain("nonce-");

      if (ruta === "/login") {
        expect(getUser).toHaveBeenCalledTimes(1);
        expect(getClaims).not.toHaveBeenCalled();
      } else {
        expect(getClaims).toHaveBeenCalledTimes(1);
        expect(getUser).not.toHaveBeenCalled();
      }
    });
  });
});
