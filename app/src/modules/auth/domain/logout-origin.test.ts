/**
 * D15 (S14, hardening slice C4) — unit tests for the logout origin gate.
 *
 * The rules are a mirror of Next's built-in Server Action cross-origin check
 * (`next/dist/server/app-render/action-handler.js`): BOTH `Origin` and
 * `Referer` absent is ALLOWED (a header-less same-origin POST must keep
 * working, exactly like the built-in `!originHost` branch), a literal
 * `Origin: null` is REJECTED (Next compares the string "null" to the host and
 * aborts), and any present value is compared by HOST against the request
 * host. An unparseable origin or a missing request host cannot be proven
 * same-origin, so both fail closed.
 */
import { origenPermiteLogout } from "./logout-origin";

describe("origenPermiteLogout — D15 logout origin gate (S14)", () => {
  it("allows a same-origin request (Origin host === request host)", () => {
    expect(
      origenPermiteLogout({
        origin: "https://app.example.test",
        referer: null,
        host: "app.example.test",
      }),
    ).toBe(true);
  });

  it("allows a same-origin request with a non-default port", () => {
    expect(
      origenPermiteLogout({
        origin: "http://localhost:3000",
        referer: null,
        host: "localhost:3000",
      }),
    ).toBe(true);
  });

  it("allows a same-origin request whose Origin carries a trailing slash", () => {
    expect(
      origenPermiteLogout({
        origin: "https://app.example.test/",
        referer: null,
        host: "app.example.test",
      }),
    ).toBe(true);
  });

  it("blocks a cross-origin request", () => {
    expect(
      origenPermiteLogout({
        origin: "https://evil.example",
        referer: null,
        host: "app.example.test",
      }),
    ).toBe(false);
  });

  it("blocks a same-host different-port request", () => {
    expect(
      origenPermiteLogout({
        origin: "http://localhost:4000",
        referer: null,
        host: "localhost:3000",
      }),
    ).toBe(false);
  });

  it("allows when BOTH Origin and Referer are absent (matches Next's built-in check)", () => {
    expect(
      origenPermiteLogout({ origin: null, referer: null, host: "app.example.test" }),
    ).toBe(true);
  });

  it("blocks a literal `Origin: null` (opaque origin, e.g. a sandboxed iframe)", () => {
    expect(
      origenPermiteLogout({ origin: "null", referer: null, host: "app.example.test" }),
    ).toBe(false);
  });

  it("blocks a `Origin: NULL` in any casing", () => {
    expect(
      origenPermiteLogout({ origin: "NULL", referer: null, host: "app.example.test" }),
    ).toBe(false);
  });

  it("falls back to Referer when Origin is absent, comparing by host", () => {
    expect(
      origenPermiteLogout({
        origin: null,
        referer: "https://app.example.test/dashboard",
        host: "app.example.test",
      }),
    ).toBe(true);
    expect(
      origenPermiteLogout({
        origin: null,
        referer: "https://evil.example/page",
        host: "app.example.test",
      }),
    ).toBe(false);
  });

  it("prefers Origin over Referer when both are present", () => {
    expect(
      origenPermiteLogout({
        origin: "https://evil.example",
        referer: "https://app.example.test/dashboard",
        host: "app.example.test",
      }),
    ).toBe(false);
  });

  it("fails closed when the request host is missing but an origin is present", () => {
    expect(
      origenPermiteLogout({ origin: "https://app.example.test", referer: null, host: null }),
    ).toBe(false);
  });

  it("fails closed on an unparseable origin value", () => {
    expect(
      origenPermiteLogout({ origin: "no-scheme-not-a-url", referer: null, host: "app.example.test" }),
    ).toBe(false);
  });

  it("compares the host case-insensitively", () => {
    expect(
      origenPermiteLogout({
        origin: "https://App.Example.TEST",
        referer: null,
        host: "app.example.test",
      }),
    ).toBe(true);
  });
});
