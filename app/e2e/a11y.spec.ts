/**
 * a11y-ci (S3, S4) — automated accessibility check of the public /login page.
 *
 * Runs axe-core with the WCAG 2.0/2.1 A and AA rule sets and FAILS on any
 * violation, listing rule id, impact and the offending node selectors.
 * No login and no database: /login is public and renders without hitting the DB.
 * It is never skipped (e2e/assert-no-skips.mjs fails a job that skips).
 *
 * ENV: E2E_BASE_URL (default http://localhost:3000).
 */

import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";

// The enforcing nonce-based CSP blocks the script axe injects into the page.
// `bypassCSP` is scoped to THIS spec only (test.use applies to this file).
// The CSP guard specs (security-headers.spec.ts, csp-authenticated.spec.ts) must
// NEVER use it: they exist to prove the policy is enforced.
test.use({ bypassCSP: true });

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

test.describe("accessibility (axe, WCAG 2.1 A/AA)", () => {
  test("/login has no axe violations", async ({ page }) => {
    await page.goto("/login");
    await page.locator("form").first().waitFor();

    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

    const report = violations
      .map((v) => {
        const nodes = v.nodes.map((n) => `    - ${n.target.join(" ")}`).join("\n");
        return `${v.id} (impact: ${v.impact ?? "n/a"}): ${v.help}\n${nodes}`;
      })
      .join("\n");

    expect(violations, `axe violations on /login:\n${report}`).toEqual([]);
  });
});
