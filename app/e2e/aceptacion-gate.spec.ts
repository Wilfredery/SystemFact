/**
 * The terms-acceptance gate journey (data-lifecycle S4) — the flow every real user
 * hits on first login and every automated lane previously masked:
 *
 * A user who owes legal documents logs in → the landing is the acceptance page
 * (/aceptar-terminos), fully rendered (heading, copy, "Acepto" button), a reload
 * renders it again, and accepting once lands the user on the real destination
 * (dashboard/selector) with rendered content.
 *
 * This pins the post-login landing as a SINGLE redirect: the login action decides
 * the destination (terms page when documents are owed). The historical bug this
 * guards: the login action redirected to /dashboard and the `(app)` layout gate
 * redirected AGAIN to /aceptar-terminos inside the same client transition — that
 * double redirect raced the Next.js client router into an empty hydrated root
 * (a black /aceptar-terminos). Direct navigations were never affected, and the
 * shared login helper masked the race with a hard reload, so no lane caught it.
 *
 * IDENTITY: `E2E-gestion-objetivo` — the dedicated throwaway user NO other spec
 * logs in as, so its acceptance ledger stays clean and this journey is
 * deterministic on a fresh CI stack (the fixture seeds it without acceptance
 * rows). It runs the whole journey, so its ledger ends accepted; the reset only
 * ever appends (the table is append-only by design).
 *
 * No test here may skip: a missing env var FAILS the test (assert-no-skips.mjs).
 *
 * ENV: E2E_GESTION_USER, E2E_PASSWORD (written by .github/ci/provision-local-e2e.sh).
 */

import { test, expect } from "@playwright/test";
import "dotenv/config";
import { requireEnv } from "./utils/env";

const E2E_GESTION_USER = requireEnv("E2E_GESTION_USER");
const E2E_PASSWORD = requireEnv("E2E_PASSWORD");

const DESTINO_TRAS_LOGIN = /^\/(dashboard|selector-empresa-sucursal)/;

test.describe("Terms-acceptance gate journey", () => {
  test("login with pending documents lands on a fully rendered acceptance page; accepting lands on the dashboard", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel("Usuario").fill(E2E_GESTION_USER);
    await page.getByLabel("Contraseña").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();

    // The acceptance page IS the landing. Assert its CONTENT, not just the URL —
    // an empty hydrated root (the historical black-screen bug) must fail here.
    await page.waitForURL(/\/aceptar-terminos/, { timeout: 20_000 });
    const h1 = page.getByRole("heading", { name: "Antes de continuar" });
    await expect(h1).toBeVisible();
    const acepto = page.getByRole("button", { name: "Acepto", exact: true });
    await expect(acepto).toBeVisible();

    // A hard reload renders the page too — the page itself is never the broken
    // state; only the login transition used to be.
    await page.goto("/aceptar-terminos");
    await expect(h1).toBeVisible();

    // Accepting once completes the journey to the real landing, also rendered.
    await acepto.click();
    await page.waitForURL(
      (url) => DESTINO_TRAS_LOGIN.test(url.pathname),
      { timeout: 20_000 },
    );
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // No loop: a further navigation does NOT bounce back to the terms page.
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(
      page.getByRole("heading", { name: "Antes de continuar" }),
    ).toHaveCount(0);
  });
});
