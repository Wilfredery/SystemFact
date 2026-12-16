/**
 * CSP guard for the AUTHENTICATED pages (docs/22 T1 stage 2, odd/tasks/csp-nonce.md S5/S7).
 *
 * The production smoke only sees /login and the dashboard, and the hosted E2E
 * identities are banned, so until this spec nothing measured the pages where the
 * app actually lives. It logs in with the seeded local admin and visits EVERY
 * `page.tsx` under `src/app/(app)/**` (the list is derived from the filesystem,
 * so a new page is covered — or fails loudly — without editing this file),
 * collecting `securitypolicyviolation` events from before the login.
 *
 * It fails on ANY violation and lists page + directive + host. The app now sends
 * the ENFORCING `Content-Security-Policy`, so a violation here is a page the
 * browser actually blocks. The event fires under both the enforcing and the
 * report-only header, which is how the same spec measured before the flip.
 *
 * Read-only by design: navigation only — no sale, no payment, no void. The only
 * writes are the ones the app makes itself on login (session cookies).
 *
 * ENV: E2E_BASE_URL (default http://localhost:3000), E2E_USER, E2E_PASSWORD and
 * DIRECT_URL/DATABASE_URL (superuser read of two ids, ASSERTIONS/ROUTING ONLY).
 * Measure on `next build` + `next start`, never `next dev` (dev needs
 * 'unsafe-eval', trap 3 of the inventory).
 */

import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import "dotenv/config";
import { login } from "./utils/login";
import { openDb, usuarioPrecond } from "./utils/db";
import { E2E_PASSWORD, E2E_USER } from "./utils/venta-pos";
import { describeViolation, watchCspViolations } from "./utils/csp-violations";

const APP_ROUTES_DIR = path.join(process.cwd(), "src", "app", "(app)");

/** Every `page.tsx` under `(app)` as a route pattern, e.g. `/cobros/recibo/[correlativo]`. */
function authenticatedRoutePatterns(dir: string = APP_ROUTES_DIR): string[] {
  const routes: string[] = [];
  const walk = (current: string, segments: string[]): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        // Route groups `(x)` add no URL segment.
        const isGroup = entry.name.startsWith("(") && entry.name.endsWith(")");
        walk(path.join(current, entry.name), isGroup ? segments : [...segments, entry.name]);
      } else if (entry.name === "page.tsx") {
        routes.push(`/${segments.join("/")}`);
      }
    }
  };
  walk(dir, []);
  return routes.sort();
}

const pool = openDb();

/**
 * List/table screens that must render FULL-WIDTH (fluid-layout S5): the caps on
 * these routes shipped the dead-space bug on 1920 monitors (measured 2026-12-11:
 * 896–1152px of content on a ~1856px area). Document/form views keep their
 * intentional reading caps and stay out of this set.
 */
const RUTAS_FLUIDAS = new Set([
  "/compras",
  "/inventario",
  "/inventario/movimientos",
  "/productos",
  "/proveedores",
  "/caja",
  "/clientes",
  "/administracion",
  "/reportes",
  "/auditoria",
]);

/**
 * Routes whose page.tsx is a DELIBERATE redirect stub, not a screen. The walker
 * derives its list from the filesystem, so a stub still looks like a page; the
 * "must render, not redirect" assertion would fail on it. For these, the walk
 * asserts the redirect instead: it lands on the mapped destination AND that
 * destination renders its <main> (content assertion — never a black screen).
 * The mapping itself is the contract being pinned, so it is explicit here and
 * updated in the same arc as the decision it mirrors (odd/tasks/ui-identity-arc.md
 * S1: /suscripcion is fully hidden this version; it returns with the Paddle arc).
 */
const RUTAS_REDIRECCION = new Map<string, string>([["/suscripcion", "/dashboard"]]);

/**
 * Settle window after `load` inside the screen walk. Hydration and the client
 * effects that inject what CSP actually blocks (late inline/eval injections,
 * RSC and Supabase fetches) land AFTER the load event, and
 * `securitypolicyviolation` is reported asynchronously. There is no honest
 * condition for "hydration finished": the app exposes no such signal, and
 * Playwright's `networkidle` would hang the whole walk on a page that keeps a
 * request open (the reason this spec never used it). So this ONE wait stays a
 * bounded window by design; everything the walk ASSERTS is condition-based
 * around it (`toHaveURL` / `not.toHaveCount` / `expect.poll`).
 */
const ASENTAR_VIOLACIONES_MS = 1_000;

test.afterAll(async () => {
  await pool.end();
});

test.describe("CSP across the authenticated pages (S5/S7)", () => {
  test.skip(E2E_USER === "", "Set E2E_USER/E2E_PASSWORD to run the guard.");

  test("no page under (app) reports a CSP violation", async ({ page }) => {
    test.setTimeout(120_000);
    // Dynamic segments resolve to ids that exist in the seeded tenant, so the
    // pages render their real UI instead of the not-found state.
    const { empresaId } = await usuarioPrecond(pool, E2E_USER);
    const cliente = await pool.query(
      `select min(id) as id from "CLIENTE" where "empresaId" = $1`,
      [empresaId],
    );
    const pago = await pool.query(
      `select min("correlativoRecibo") as correlativo from "PAGO" where "empresaId" = $1`,
      [empresaId],
    );
    const factura = await pool.query(
      `select max(id) as id from "FACTURA" where "empresaId" = $1`,
      [empresaId],
    );
    const dynamicSegments: Record<string, number | null> = {
      clienteId: cliente.rows[0].id,
      correlativo: pago.rows[0].correlativo,
      facturaId: factura.rows[0].id,
    };

    const violations = await watchCspViolations(page);
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });
    expect(
      violations.map(describeViolation),
      "the login itself reported CSP violations",
    ).toEqual([]);

    const visited: string[] = [];
    const findings: string[] = [];
    for (const pattern of authenticatedRoutePatterns()) {
      const url = pattern.replace(/\[(\w+)\]/g, (_, name: string) => {
        const id = dynamicSegments[name];
        if (id === undefined) {
          throw new Error(`No seeded id known for the dynamic segment [${name}] of ${pattern}.`);
        }
        if (id === null) {
          throw new Error(`The seeded tenant has no row for [${name}] (${pattern}): run the seeds.`);
        }
        return String(id);
      });

      // Redirect stubs pin the redirect contract, not a rendering screen (see
      // RUTAS_REDIRECCION): the landing must be the mapped route AND render <main>.
      const destinoRedireccion = RUTAS_REDIRECCION.get(pattern);
      if (destinoRedireccion !== undefined) {
        const antes = violations.length;
        await page.goto(url, { waitUntil: "load" });
        // CONDITION, not a delay: the redirect contract IS the URL. `goto`
        // already followed the server redirect, and `toHaveURL` keeps polling
        // through hydration so a late client-side hop still fails.
        await expect(
          page,
          `${pattern} must redirect to ${destinoRedireccion} (deliberate full-hide contract)`,
        ).toHaveURL((u) => u.pathname === destinoRedireccion);
        // CONTENT assertion, condition-based (polls the count instead of
        // reading it once after a sleep): a landing that hydrates into an EMPTY
        // root reports no CSP violations either, so "no violations" alone is
        // not coverage. No settle window here: the destination is walked as its
        // own route WITH the window, and a violation reported later still lands
        // in this walk's global `findings === []` assertion.
        await expect(
          page.locator("main"),
          `${pattern} must land on a rendered ${destinoRedireccion} <main> (an empty hydrated root = black screen)`,
        ).not.toHaveCount(0);
        visited.push(`${url} → ${destinoRedireccion}`);
        for (const violation of violations.slice(antes)) {
          findings.push(`${url}: ${describeViolation(violation)}`);
        }
        continue;
      }

      const before = violations.length;
      await page.goto(url, { waitUntil: "load" });
      // The ONE fixed wait left in this walk: the hydration window CSP
      // violations need (see ASENTAR_VIOLACIONES_MS for why it has no honest
      // condition). Every assertion below is condition-based.
      await page.waitForTimeout(ASENTAR_VIOLACIONES_MS);

      expect(new URL(page.url()).pathname, `${pattern} must render, not redirect`).toBe(url);
      // CONTENT assertion (the /aceptar-terminos black-screen regression): a page
      // that hydrates into an EMPTY root reports no CSP violations, so "no
      // violations" alone reads as coverage it does not have. Every `(app)` screen
      // wraps itself in <main> (the AuthShell has none) — the prod smoke pins the
      // same invariant on the pages it walks. Polls the count (auto-retry) rather
      // than reading it once after the settle window.
      await expect(
        page.locator("main"),
        `${pattern} must render its <main> (an empty hydrated root = black screen)`,
      ).not.toHaveCount(0);
      // FLUID-WIDTH assertion (fluid-layout, odd/tasks/fluid-layout.md S5): list
      // and table screens use the available width — a re-introduced max-w cap
      // (the dead-space bug the owner flagged on 1920 monitors) fails here.
      // Document/form views (facturas, recibos, ajuste, the terms page) keep
      // their intentional reading caps and are NOT in this set. Polled on the
      // computed style so a late stylesheet/chunk cannot decide the outcome.
      const ruta = new URL(page.url()).pathname;
      if (RUTAS_FLUIDAS.has(ruta)) {
        await expect
          .poll(
            () =>
              page
                .locator("main")
                .first()
                .evaluate((el) => getComputedStyle(el).maxWidth),
            {
              message: `${pattern} is a list screen and must render FULL-WIDTH`,
              timeout: 5_000,
            },
          )
          .toBe("none");
      }
      visited.push(url);
      for (const violation of violations.slice(before)) {
        findings.push(`${url}: ${describeViolation(violation)}`);
      }
    }

    test.info().annotations.push({ type: "pages visited", description: visited.join(", ") });
    console.log(`CSP guard visited ${visited.length} pages: ${visited.join(", ")}`);
    expect(
      findings,
      `${findings.length} CSP violation(s) across the authenticated pages`,
    ).toEqual([]);
  });
});
