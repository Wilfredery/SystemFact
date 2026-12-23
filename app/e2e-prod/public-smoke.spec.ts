/**
 * Production smoke — the anonymous half (odd/tasks/prod-smoke.md S1).
 *
 * These assertions need NO credentials and must ALWAYS run: they answer
 * "does the public surface of production answer correctly" using plain HTTP
 * (`request` from @playwright/test — no browser needed). They never write
 * anything.
 *
 * The baseline security headers are declared in `app/next.config.ts` and
 * asserted here BY NAME. A stale production build (older than v0.17.3) serves
 * only `Strict-Transport-Security`, so the header assertions are EXPECTED to
 * fail until production is redeployed — that failure is the finding, never a
 * reason to weaken an assertion.
 */

import { test, expect } from "@playwright/test";
import { expectNoCspViolations, watchCspViolations } from "./csp-violations";

const BASELINE_HEADERS = [
  "strict-transport-security",
  "x-content-type-options",
  "x-frame-options",
  "referrer-policy",
  "permissions-policy",
] as const;

test.describe("production public smoke", () => {
  // Legal pages (data-lifecycle follow-up): the CI unit suite no longer blocks placeholder legal-entity
  // values (owner decision 2026-12-05), so what visitors actually read is checked here, after each
  // deploy. A red result means a privacy notice without a real controller identity is LIVE.
  for (const ruta of ["/privacidad", "/terminos"]) {
    test(`${ruta} answers 200 and shows no placeholder legal-entity text`, async ({ request }) => {
      const response = await request.get(ruta, { maxRedirects: 0 });

      expect(response.status(), `GET ${ruta} should answer 200`).toBe(200);
      expect(
        await response.text(),
        `${ruta} must not show placeholder legal-entity values (set them in legal-documents.ts)`,
      ).not.toMatch(/PENDIENTE|NAMEUSERHERE|ADDRESSUSER|RNCCEDULAHERE/i);
    });
  }

  // factura-pdf-qr T5: the public invoice PDF route (`/f/<segmento>`). The flag
  // FACTURA_PDF_PUBLICO is OFF in production for now, so every request gets the generic
  // 404. Only the safe generic behavior is asserted: same 404 for garbage and for a
  // well-formed-but-unsigned segment, never cached, never indexed, and NEVER a redirect
  // to /login (the proxy lets /f/* through). Read-only: no valid link is needed.
  for (const segmento of ["garbage", `v1.1.1.1.${"A".repeat(43)}`]) {
    test(`/f/${segmento.slice(0, 12)}... answers the generic 404 with no-store and noindex, without redirecting`, async ({
      request,
    }) => {
      const response = await request.get(`/f/${segmento}`, { maxRedirects: 0 });

      expect(response.status(), "GET /f/<invalid> should answer 404 (never 3xx/5xx)").toBe(404);
      expect(response.headers()["location"], "no redirect to /login").toBeUndefined();
      expect(response.headers()["cache-control"], "the 404 must not be cached").toContain(
        "no-store",
      );
      expect(response.headers()["x-robots-tag"], "the 404 must not be indexed").toContain(
        "noindex",
      );
      expect(response.headers()["set-cookie"], "no cookies on the public route").toBeUndefined();
    });
  }

  test("the root path redirects unauthenticated visitors to the login page", async ({
    request,
  }) => {
    const response = await request.get("/", { maxRedirects: 0 });

    expect(response.status(), "GET / should answer 307").toBe(307);
    expect(
      response.headers()["location"],
      "the root redirect should point at /login",
    ).toContain("/login");
  });

  test("the login page answers 200 and carries the five baseline security headers", async ({
    request,
  }) => {
    const response = await request.get("/login", { maxRedirects: 0 });

    expect(response.status(), "GET /login should answer 200").toBe(200);

    for (const name of BASELINE_HEADERS) {
      // Soft assertions so a stale build reports EVERY missing header by name
      // (not just the first that fails) — the test still FAILS as a whole.
      expect.soft(
        response.headers()[name],
        `the login page must carry the ${name} header`,
      ).toBeTruthy();
    }
  });

  // docs/22 T1 stage 2 (S7): the policy is ENFORCING and no report-only header is
  // left. A deployment older than 0.19.5 still sends report-only: that failure is
  // the finding, never a reason to weaken the assertion.
  test("the login page carries the enforcing Content-Security-Policy and no report-only one", async ({
    request,
  }) => {
    const response = await request.get("/login", { maxRedirects: 0 });

    expect(
      response.headers()["content-security-policy"],
      "the login page must carry the enforcing content-security-policy header",
    ).toBeTruthy();
    expect(
      response.headers()["content-security-policy-report-only"],
      "no content-security-policy-report-only header may remain",
    ).toBeUndefined();
  });

  // The CSP is enforcing: a violation is a resource the browser blocked, and only
  // a real browser can see one. Zero violations on /login is the S5 exit criterion.
  test("the login page loads in a browser without a single CSP violation", async ({
    page,
  }) => {
    const violations = await watchCspViolations(page);

    await page.goto("/login");
    await page.waitForLoadState("networkidle");

    expectNoCspViolations(violations, "the login page");
  });

  test("an unauthenticated request to the dashboard redirects to the login page", async ({
    request,
  }) => {
    const response = await request.get("/dashboard", { maxRedirects: 0 });

    expect(response.status(), "GET /dashboard without a session should answer 307").toBe(
      307,
    );
    expect(
      response.headers()["location"],
      "the dashboard redirect should point at /login",
    ).toContain("/login");
  });
});
