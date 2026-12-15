import { NextRequest } from "next/server";

const getUser = jest.fn();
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
    return { auth: { getUser } };
  },
}));

import { proxy } from "./proxy";

function request(pathname: string, headers?: Record<string, string>): NextRequest {
  return new NextRequest(`https://app.example.test${pathname}`, { headers });
}

/** Request headers Next forwards downstream, listed in `x-middleware-override-headers`. */
function forwarded(response: Response, name: string): string | null {
  const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
  return overridden.includes(name) ? response.headers.get(`x-middleware-request-${name}`) : null;
}

describe("proxy auth gate", () => {
  beforeEach(() => {
    getUser.mockReset();
    mockPrepararRespuesta.mockReset();
  });

  describe("legal pages are open to everyone (legal-compliance-pages S2)", () => {
    it.each(["/privacidad", "/terminos"])(
      "%s without a session is served, not sent to /login",
      async (pathname) => {
        getUser.mockResolvedValue({ data: { user: null } });

        const response = await proxy(request(pathname));

        expect(response.status).toBe(200);
        expect(response.headers.get("location")).toBeNull();
        expect(response.headers.get("content-security-policy")).toContain(
          "nonce-",
        );
        // Legal pages read no session: the gate must not even ask for one.
        expect(getUser).not.toHaveBeenCalled();
      },
    );

    it.each(["/privacidad", "/terminos"])(
      "%s with a session is served, not sent to /dashboard",
      async (pathname) => {
        getUser.mockResolvedValue({ data: { user: { id: "u1" } } });

        const response = await proxy(request(pathname));

        expect(response.status).toBe(200);
        expect(response.headers.get("location")).toBeNull();
        expect(getUser).not.toHaveBeenCalled();
      },
    );
  });

  describe("existing behavior is unchanged", () => {
    it("a protected route without a session redirects to /login", async () => {
      getUser.mockResolvedValue({ data: { user: null } });

      const response = await proxy(request("/dashboard"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(
        "/login",
      );
    });

    it("a look-alike of a legal path is still protected", async () => {
      getUser.mockResolvedValue({ data: { user: null } });

      const response = await proxy(request("/privacidades"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(
        "/login",
      );
    });

    it("/login without a session is served", async () => {
      getUser.mockResolvedValue({ data: { user: null } });

      const response = await proxy(request("/login"));

      expect(response.status).toBe(200);
    });

    it("/login with a session redirects to /dashboard", async () => {
      getUser.mockResolvedValue({ data: { user: { id: "u1" } } });

      const response = await proxy(request("/login"));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(
        "/dashboard",
      );
    });
  });

  describe("request path for the terms gate (data-lifecycle S4)", () => {
    it("forwards pathname + search as a REQUEST header, next to the CSP nonce headers", async () => {
      getUser.mockResolvedValue({ data: { user: { id: "u1" } } });

      const response = await proxy(request("/clientes?q=ana&page=2"));

      expect(forwarded(response, "x-sf-path")).toBe("/clientes?q=ana&page=2");
      expect(forwarded(response, "x-nonce")).toMatch(/\S+/);
      expect(forwarded(response, "content-security-policy")).toContain("nonce-");
      // never leaked to the browser
      expect(response.headers.get("x-sf-path")).toBeNull();
    });

    it("drops Next's _rsc cache-busting param from the forwarded path", async () => {
      getUser.mockResolvedValue({ data: { user: { id: "u1" } } });

      const response = await proxy(request("/clientes?_rsc=abc&q=1"));

      expect(forwarded(response, "x-sf-path")).toBe("/clientes?q=1");
    });

    it("overwrites a forged client-supplied x-sf-path", async () => {
      getUser.mockResolvedValue({ data: { user: { id: "u1" } } });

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
    type RespuestaMutable = {
      cookies: {
        set: (name: string, value: string, options: Record<string, unknown>) => void;
      };
      headers: { set: (name: string, value: string) => void };
    };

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

    it.each([
      ["authenticated on /login -> /dashboard", "/login", { id: "u1" }, "/dashboard"],
      ["unauthenticated on protected /dashboard -> /login", "/dashboard", null, "/login"],
    ])("carries Set-Cookie and cache headers onto the redirect: %s", async (_caso, ruta, user, destino) => {
      simularRefrescoDeSesion();
      getUser.mockResolvedValue({ data: { user } });

      const response = await proxy(request(ruta));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(destino);
      expect(response.headers.getSetCookie().join(";")).toContain(
        "sb-access-token=refreshed",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-security-policy")).toContain("nonce-");
    });
  });
});
