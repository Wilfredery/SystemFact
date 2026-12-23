/**
 * D15 (S14, hardening slice C4) — `logoutAction` origin gate wiring.
 *
 * Pins the four design cases at the action boundary (follows the mock pattern
 * of `actions.login.test.ts`): a same-origin request behaves exactly as today
 * (session closed, redirect to /login); a cross-origin request and a literal
 * `Origin: null` perform NO state change (the service `logout` is never
 * reached) and still redirect to /login; both headers absent keeps working.
 */
import { logoutAction } from "./actions.logout";

jest.mock("@/lib/supabase/client", () => ({
  createClient: jest.fn().mockResolvedValue({ auth: {} }),
}));

jest.mock("@/modules/auth/infrastructure/auth-service", () => ({
  logout: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("next/navigation", () => ({
  redirect: jest.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT:${destino}`);
  }),
}));

jest.mock("next/headers", () => ({
  headers: jest.fn(),
}));

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { logout } from "@/modules/auth/infrastructure/auth-service";
import { createClient } from "@/lib/supabase/client";

const logoutMock = logout as unknown as jest.Mock;
const redirectMock = redirect as unknown as jest.Mock;
const headersMock = headers as unknown as jest.Mock;
const createClientMock = createClient as unknown as jest.Mock;

function conCabeceras(cabeceras: Record<string, string>): void {
  headersMock.mockResolvedValue(new Headers(cabeceras));
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("logoutAction — origen (D15, S14)", () => {
  it("same-origin: closes the session exactly as today and redirects to /login", async () => {
    conCabeceras({
      origin: "https://app.example.test",
      host: "app.example.test",
    });

    await expect(logoutAction()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(logoutMock).toHaveBeenCalledTimes(1);
    expect(createClientMock).toHaveBeenCalledTimes(1);
  });

  it("cross-origin: NO state change (logout never runs) and redirects to /login", async () => {
    conCabeceras({
      origin: "https://evil.example",
      host: "app.example.test",
    });

    await expect(logoutAction()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(logoutMock).not.toHaveBeenCalled();
    expect(createClientMock).not.toHaveBeenCalled();
    // The redirect is the ONLY effect, and it fires before any session touch.
    expect(redirectMock).toHaveBeenCalledWith("/login");
  });

  it("literal `Origin: null`: blocked, no state change", async () => {
    conCabeceras({ origin: "null", host: "app.example.test" });

    await expect(logoutAction()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(logoutMock).not.toHaveBeenCalled();
  });

  it("Origin and Referer both absent: allowed (matches Next's built-in action check)", async () => {
    conCabeceras({ host: "app.example.test" });

    await expect(logoutAction()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(logoutMock).toHaveBeenCalledTimes(1);
  });

  it("Referer fallback same-origin: allowed", async () => {
    conCabeceras({ referer: "https://app.example.test/dashboard", host: "app.example.test" });

    await expect(logoutAction()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(logoutMock).toHaveBeenCalledTimes(1);
  });

  it("Referer fallback cross-origin: blocked, no state change", async () => {
    conCabeceras({ referer: "https://evil.example/page", host: "app.example.test" });

    await expect(logoutAction()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(logoutMock).not.toHaveBeenCalled();
  });
});
