/**
 * /ajustes journey E2E (odd/tasks/ui-identity-arc.md S2/S3, owner verify-loop
 * standing rule: every new manually-verified flow gets a journey E2E).
 *
 * Covers the admin journey — both sections render, theme toggle saves and
 * survives a reload (sf-tema cookie + .dark class pre-paint), company color
 * saves with the server-computed readout and the effective --accent CSS
 * variable changes, and "Restaurar valor predeterminado" brings it back — plus
 * the Operador branch: the page renders with "Tu cuenta" only and ZERO
 * company-color markup (server branch; the write actions still re-check).
 *
 * No test may skip: a missing env var FAILS the test (see utils/env.ts).
 *
 * ENV: E2E_USER (Administrador), E2E_OPERADOR_USER, E2E_PASSWORD.
 */

import { test, expect, type Page } from "@playwright/test";
import "dotenv/config";
import { login } from "./utils/login";
import { requireEnv } from "./utils/env";

async function alertaDePantalla(page: Page) {
  return page.locator('main [data-testid="ajustes-alert"]');
}

async function guardarTema(page: Page, tema: "claro" | "oscuro"): Promise<void> {
  await page.locator(`label[for="tema-${tema}"]`).click();
  await page.getByRole("button", { name: "Guardar tema" }).click();
  const alerta = await alertaDePantalla(page);
  await expect(alerta).toHaveCount(1);
  await expect(alerta).toHaveText("Guardado");
}

test.describe("/ajustes", () => {
  test("Administrador: sees both sections, toggles the theme and it survives a reload pre-paint", async ({
    page,
  }) => {
    await login(page, {
      user: requireEnv("E2E_USER"),
      password: requireEnv("E2E_PASSWORD"),
    });

    await expect(
      page
        .getByRole("navigation", { name: "Navegación principal" })
        .getByRole("link", { name: "Ajustes" }),
    ).toBeVisible();

    await page.goto("/ajustes");
    await expect(page.locator("main h1")).toHaveText("Ajustes");
    await expect(page.locator("section[aria-labelledby='titulo-cuenta']")).toBeVisible();
    await expect(page.locator("section[aria-labelledby='titulo-color']")).toBeVisible();
    // Zonas-primero: the zone cards are first-class, not a collapsed <details>.
    await expect(page.getByRole("heading", { name: "Zonas de la empresa" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Usar el color elegido en la zona del encabezado" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Usar el color elegido en la zona del sidebar" }),
    ).toBeVisible();
    await expect(page.getByText("Usuario", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Rol", { exact: true }).first()).toBeVisible();
    // ADR-014: the synthetic email is never displayed.
    await expect(page.locator("main")).not.toContainText("@users.systemfact.internal");

    // One single screen-level alert region, polite by default.
    const alerta = await alertaDePantalla(page);
    await expect(alerta).toHaveCount(1);
    await expect(alerta).toHaveAttribute("aria-live", "polite");

    await guardarTema(page, "oscuro");
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    const cookieOscuro = (await page.context().cookies()).find(
      (cookie) => cookie.name === "sf-tema",
    );
    expect(cookieOscuro?.value).toBe("OSCURO");
    expect(cookieOscuro?.httpOnly).toBe(true);
    expect(cookieOscuro?.sameSite).toBe("Lax");

    // Back to Claro so the seed identity is left on the default theme.
    await guardarTema(page, "claro");
    await page.reload();
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    await expect(page.locator("html")).toHaveClass(/\btema-claro\b/);
  });

  test("Administrador: saves a company color (server readout + computed CSS var) and restores the default", async ({
    page,
  }) => {
    await login(page, {
      user: requireEnv("E2E_USER"),
      password: requireEnv("E2E_PASSWORD"),
    });
    await page.goto("/ajustes");

    const colorInput = page.locator("#color-hex");
    await expect(colorInput).toBeVisible();
    await expect(page.getByText("Contraste verificado")).toBeVisible();

    // Zones must host ink text (>=4.5:1), so the journey applies a LIGHT hex
    // to the sidebar zone; the mid-dark accent stays the company accent.
    await colorInput.fill("#E3F2FD");
    await page
      .getByRole("button", { name: "Usar el color elegido en la zona del sidebar" })
      .click();
    await page.getByRole("button", { name: "Usar #1A6FB5" }).click();
    await expect(colorInput).toHaveValue("#1A6FB5");
    await page.getByRole("button", { name: "Guardar color" }).click();
    const alerta = await alertaDePantalla(page);
    await expect(alerta).toHaveText("Guardado");

    await expect
      .poll(async () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue("--accent")
            .trim()
            .toUpperCase(),
        ),
      )
      .toBe("#1A6FB5");
    await expect
      .poll(async () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue("--zone-sidebar")
            .trim()
            .toUpperCase(),
        ),
      )
      .toBe("#E3F2FD");
    await expect(page.getByText("Contraste verificado")).toBeVisible();

    await page.getByRole("button", { name: "Restaurar valor predeterminado" }).click();
    await expect(alerta).toHaveText("Guardado");
    await expect(colorInput).toHaveValue("#2E7D32");
    await expect
      .poll(async () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue("--accent")
            .trim()
            .toUpperCase(),
        ),
      )
      .toBe("#2E7D32");
    await expect
      .poll(async () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue("--zone-sidebar")
            .trim(),
        ),
      )
      // After restore no override is emitted; the ratified :root default
      // (globals.css, pinned by globals-token-registry.spec) answers.
      .toBe("transparent");
    await expect(page.getByText("Contraste verificado")).toBeVisible();
  });

  test("Operador: sees Ajustes with Tu cuenta only — zero company-color markup", async ({
    page,
  }) => {
    await login(page, {
      user: requireEnv("E2E_OPERADOR_USER"),
      password: requireEnv("E2E_PASSWORD"),
    });

    await expect(
      page
        .getByRole("navigation", { name: "Navegación principal" })
        .getByRole("link", { name: "Ajustes" }),
    ).toBeVisible();

    await page.goto("/ajustes");
    await expect(page.locator("main h1")).toHaveText("Ajustes");
    await expect(page.locator("section[aria-labelledby='titulo-cuenta']")).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: "Tema de la página" })).toBeVisible();
    await expect(page.locator("#titulo-color")).toHaveCount(0);
    await expect(page.locator("main details")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Guardar color" })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Restaurar valor predeterminado" }),
    ).toHaveCount(0);
  });
});
