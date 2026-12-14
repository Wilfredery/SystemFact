/**
 * Unit — the production lanes' base-URL origin guard (S3, odd/tasks/ci-gate-hardening.md).
 *
 * The prod smoke and the prod demo lane log in with real credentials: a repo variable must never be
 * able to point them at another origin.
 */

import { PRODUCTION_ORIGIN, assertLaneOrigin } from "./assert-lane-origin";

describe("assertLaneOrigin", () => {
  it("accepts the production origin", () => {
    expect(assertLaneOrigin("https://systemfact.vercel.app", "PROD_BASE_URL")).toBe(PRODUCTION_ORIGIN);
    expect(PRODUCTION_ORIGIN).toBe("https://systemfact.vercel.app");
  });

  it("accepts the production origin with a trailing slash and normalizes it", () => {
    expect(assertLaneOrigin("https://systemfact.vercel.app/", "PROD_BASE_URL")).toBe(
      "https://systemfact.vercel.app",
    );
  });

  it.each(["http://localhost:3000", "http://localhost", "http://127.0.0.1:3100", "http://127.0.0.1"])(
    "accepts local run %s",
    (url) => {
      expect(assertLaneOrigin(url, "DEMO_BASE_URL")).toBe(new URL(url).origin);
    },
  );

  it.each([
    ["another host", "https://evil.test"],
    ["userinfo trick", "https://systemfact.vercel.app@evil.test"],
    ["userinfo on the real host", "https://user:pw@systemfact.vercel.app"],
    ["look-alike suffix", "https://systemfact.vercel.app.evil.test"],
    ["look-alike prefix", "https://evilsystemfact.vercel.app"],
    ["other vercel subdomain", "https://other.vercel.app"],
    ["plain http production", "http://systemfact.vercel.app"],
    ["non-default port on production", "https://systemfact.vercel.app:8443"],
    ["https localhost", "https://localhost:3000"],
    ["localhost look-alike", "http://localhost.evil.test"],
    ["localhost userinfo trick", "http://localhost@evil.test"],
    ["not a URL", "not a url"],
    ["empty string", ""],
    ["other scheme", "ftp://systemfact.vercel.app"],
  ])("rejects %s", (_case, url) => {
    expect(() => assertLaneOrigin(url, "PROD_BASE_URL")).toThrow(/PROD_BASE_URL/);
  });

  it("names the lane variable and never echoes the offending credentials", () => {
    let message = "";
    try {
      assertLaneOrigin("https://user:secret@evil.test", "DEMO_BASE_URL");
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("DEMO_BASE_URL");
    expect(message).not.toContain("secret");
  });
});
