/**
 * Shared E2E login (design D8, task 5.2).
 *
 * Body moved verbatim from the fase-5c/5d/6 specs: the access identifier is
 * `nombreUsuario` (ADR-014 — email is never a credential) and the landing
 * tolerance accepts EITHER /dashboard or /selector-empresa-sucursal because a
 * multi-branch admin lands on the selector (auth-tenant-selector, design D2).
 */

import type { Page } from "@playwright/test";

export type LoginUser = { user: string; password: string };

export type LoginOptions = {
  /**
   * When the user has not accepted the current terms, `(app)` redirects to
   * /aceptar-terminos. `true` (default) clicks "Acepto" once. `false` is for
   * read-only lanes (production smoke): it throws instead of writing.
   */
  aceptarTerminos?: boolean;
};

const DESTINO_TRAS_LOGIN = /^\/(dashboard|selector-empresa-sucursal)/;
const PAGINA_TERMINOS = /^\/aceptar-terminos/;

export async function login(
  page: Page,
  creds: LoginUser,
  opts: LoginOptions = {},
): Promise<void> {
  const aceptarTerminos = opts.aceptarTerminos ?? true;
  await page.goto("/login");
  await page.getByLabel("Usuario").fill(creds.user);
  await page.getByLabel("Contraseña").fill(creds.password);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  // LANDING AUDIT (auth-tenant-selector, design D2): a multi-branch admin now
  // lands on /selector-empresa-sucursal; a single-branch admin (current E2E seed,
  // single branch) keeps /dashboard. Accept EITHER so the helper pins no wrong landing.
  // The terms gate (data-lifecycle S4) may intercept with /aceptar-terminos first.
  await page.waitForURL(
    (url) => DESTINO_TRAS_LOGIN.test(url.pathname) || PAGINA_TERMINOS.test(url.pathname),
    { timeout: 20_000 },
  );

  // The post-login navigation can pass through /dashboard before the gate's redirect to the
  // terms page lands, so the URL above is not final. One hard load settles it: the server gate
  // resolves it in a single step (terms page when documents are owed, the landing otherwise).
  await page.goto("/dashboard");

  if (!PAGINA_TERMINOS.test(new URL(page.url()).pathname)) return;

  if (!aceptarTerminos) {
    throw new Error(
      "The test user has not accepted the current terms (redirected to /aceptar-terminos). " +
        "This read-only lane must never write: the user must accept the current terms once by hand.",
    );
  }

  await page.getByRole("button", { name: "Acepto", exact: true }).click();
  await page.waitForURL(
    (url) => DESTINO_TRAS_LOGIN.test(url.pathname),
    { timeout: 20_000 },
  );
}
