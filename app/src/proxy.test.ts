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

function request(pathname: string): NextRequest {
  return new NextRequest(`https://app.example.test${pathname}`);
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
});
