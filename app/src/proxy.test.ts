import { NextRequest } from "next/server";

const getUser = jest.fn();

jest.mock("@/lib/env", () => ({
  serverEnv: {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  },
}));

jest.mock("@/lib/supabase/proxy", () => ({
  createProxyClient: () => ({ auth: { getUser } }),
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
});
