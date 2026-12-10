/**
 * /productos — the margin-based suggested price flow (odd/tasks/pricing-margin.md T4,
 * odd/tasks/pricing-e2e.md).
 *
 * The flow the owner asked to see covered end-to-end: an Administrador sets the
 * GLOBAL margin in Administración > Configuración (MARGEN_GLOBAL_PCT), opens a
 * product WITH cost, sees the suggested price in the edit dialog (net price +
 * ITBIS preview, origin "margen global"), applies it (the button only FILLS the
 * price input) and saves through the existing audited product update. A second
 * test proves a product's OWN margin overrides everything (origin "margen del
 * producto"), and a third proves the "Sin margen" no-suggestion state. The
 * suggested price is DERIVED ON READ — never stored — so every test RESTORES
 * the fixture product's original price (150.00) and clears the margins it set,
 * through the UI, not by SQL.
 *
 * Math basis (domain/precio-sugerido.ts): neto = costoPromedio × (1 + margen%),
 * HALF_UP 2 decimals; ITBIS preview added on top; fixture product has
 * costoPromedio 100.00 and tasaItbis 18.00 (.github/ci/e2e-fixture.sql:140-153).
 * So a 30% global margin suggests RD$ 130.00 net / RD$ 153.40 con ITBIS, and a
 * 40% product margin suggests RD$ 140.00 / RD$ 165.20.
 *
 * No test here may skip: a missing env var FAILS the test (assert-no-skips.mjs).
 *
 * ENV: E2E_USER (Administrador), E2E_PASSWORD, E2E_PRODUCT (default Arroz) and
 * DIRECT_URL/DATABASE_URL (superuser read of the product, ASSERTIONS ONLY).
 */

import { test, expect, type Page } from "@playwright/test";
import "dotenv/config";
import { login } from "./utils/login";
import { openDb, usuarioPrecond } from "./utils/db";
import { requireEnv } from "./utils/env";
import { E2E_PRODUCT } from "./utils/venta-pos";

const pool = openDb();

test.afterAll(async () => {
  await pool.end();
});

const MARGEN_GLOBAL = "30";
const MARGEN_PRODUCTO = "40";
/** The fixture product is shipped with precioVenta 150.00 and no own margin. */
const PRECIO_ORIGINAL = "150.00";

test.describe.configure({ mode: "serial" });

const codigo = E2E_PRODUCT;

/**
 * Defensive reset THROUGH THE UI (S3): a previous failed run may have left the
 * fixture product with an own margin (saved before the failure reached the
 * cleanup), so every test starts from the shipped state: no own margin, the
 * fixture price, and no active global margin row.
 */
test.beforeEach(async ({ page }) => {
  await login(page, { user: requireEnv("E2E_USER"), password: requireEnv("E2E_PASSWORD") });
  await abrirEdicion(page);
  const editar = page.getByRole("dialog");
  await editar.getByLabel("Margen de ganancia (%)").fill("");
  await editar.getByLabel("Precio de venta *").fill(PRECIO_ORIGINAL);
  await guardarProducto(page);

  await irAConfiguracion(page);
  const quitar = page.getByRole("button", { name: "Quitar margen" });
  if (await quitar.isEnabled()) {
    await quitar.click();
    await expect(page.getByRole("status")).toHaveText("Margen global quitado.");
  }
});

/** Configuración tab of /administracion, where the Margen global card lives. */
async function irAConfiguracion(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Administración", exact: true }).click();
  await page.waitForURL("**/administracion", { timeout: 20_000 });
  await page.getByRole("tab", { name: "Configuración" }).click();
  await expect(page).toHaveURL(/tab=configuracion/);
  await expect(
    page.getByRole("heading", { name: "Margen global", exact: true }),
  ).toBeVisible();
}

/** Opens the edit dialog of the fixture product from /productos. */
async function abrirEdicion(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Productos", exact: true }).click();
  await page.waitForURL("**/productos", { timeout: 20_000 });
  await expect(
    page.getByRole("heading", { name: "Productos", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: `Editar ${codigo}` }).click();
  const editar = page.getByRole("dialog");
  await expect(
    editar.getByRole("heading", { name: "Editar producto" }),
  ).toBeVisible();
}

async function precioYMargenEnDb(empresaId: number) {
  const res = await pool.query(
    `select "precioVenta"::text as precio, "margenPorcentaje"::text as margen
       from "PRODUCTO"
      where "empresaId" = $1 and "codigo" = $2`,
    [empresaId, codigo],
  );
  expect(res.rows, "the fixture product must exist").toHaveLength(1);
  return res.rows[0] as { precio: string; margen: string | null };
}

/** Saves the dialog and waits for the screen success status. */
async function guardarProducto(page: Page): Promise<void> {
  const editar = page.getByRole("dialog");
  await editar.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Producto actualizado.");
}

test("Administrador sets the global margin, sees the suggestion, applies it and saves", async ({
  page,
}) => {
  const { empresaId } = await usuarioPrecond(pool, requireEnv("E2E_USER"));

  // 1. The global margin is a DB parameter set from Administración (S3).
  await irAConfiguracion(page);
  await page.getByLabel("Margen global (%)").fill(MARGEN_GLOBAL);
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Margen global actualizado.");

  // 2. The dialog derives the suggestion ON READ: 100.00 x 1.30 = 130.00 net.
  await abrirEdicion(page);
  const editar = page.getByRole("dialog");
  await expect(
    editar.getByRole("heading", { name: "Precio sugerido" }),
  ).toBeVisible();
  await expect(
    editar.getByText(/Margen aplicado: 30(?:\.00)?% \(margen global\)/),
  ).toBeVisible();
  await expect(editar.getByText("Precio sin ITBIS: RD$ 130.00")).toBeVisible();
  await expect(editar.getByText(/ITBIS RD\$ 23\.40 · con ITBIS RD\$ 153\.40/)).toBeVisible();

  // 3. Apply only FILLS the input; the person still confirms (S4).
  const aplicar = editar.getByRole("button", { name: "Aplicar precio sugerido" });
  await expect(aplicar).toBeEnabled();
  await aplicar.click();
  await expect(editar.getByLabel("Precio de venta *")).toHaveValue("130.00");
  await expect(editar.getByText("El precio ya coincide con la sugerencia")).toBeVisible();
  await expect(aplicar).toBeDisabled();

  // 4. Saving goes through the existing audited update path (S5).
  await guardarProducto(page);
  const despues = await precioYMargenEnDb(empresaId);
  expect(Number(despues.precio), "PRODUCTO.precioVenta after applying").toBe(130);

  // 5. Restore the fixture price through the UI, then clear the global margin.
  await abrirEdicion(page);
  await page
    .getByRole("dialog")
    .getByLabel("Precio de venta *")
    .fill(PRECIO_ORIGINAL);
  await guardarProducto(page);
  expect(Number((await precioYMargenEnDb(empresaId)).precio), "restored price").toBe(150);

  await irAConfiguracion(page);
  await page.getByRole("button", { name: "Quitar margen" }).click();
  await expect(page.getByRole("status")).toHaveText("Margen global quitado.");
});

test("a product's own margin overrides and is saved with the product", async ({
  page,
}) => {
  const { empresaId } = await usuarioPrecond(pool, requireEnv("E2E_USER"));

  // 1. Save a 40% margin ON the product (no global margin involved here).
  await abrirEdicion(page);
  const editar = page.getByRole("dialog");
  await editar.getByLabel("Margen de ganancia (%)").fill(MARGEN_PRODUCTO);
  await guardarProducto(page);
  const despuesMargen = await precioYMargenEnDb(empresaId);
  expect(despuesMargen.margen, "PRODUCTO.margenPorcentaje saved").toBe("40.00");
  // The price is never changed by the margin itself (suggestion is read-only).
  expect(Number(despuesMargen.precio), "price untouched by the margin save").toBe(150);

  // 2. Reopening recomputes the suggestion from the OWN margin: 140.00 net.
  await abrirEdicion(page);
  await expect(
    page
      .getByRole("dialog")
      .getByText(/Margen aplicado: 40(?:\.00)?% \(margen del producto\)/),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog").getByText("Precio sin ITBIS: RD$ 140.00"),
  ).toBeVisible();

  // 3. Restore: clear the product margin and the price stays at the fixture value.
  await page.getByRole("dialog").getByLabel("Margen de ganancia (%)").fill("");
  await guardarProducto(page);
  const restaurado = await precioYMargenEnDb(empresaId);
  expect(restaurado.margen, "margin cleared").toBeNull();
  expect(Number(restaurado.precio), "price untouched after restore").toBe(150);
});

test("with no product margin and no global margin there is no suggestion", async ({
  page,
}) => {
  await usuarioPrecond(pool, requireEnv("E2E_USER"));

  await abrirEdicion(page);
  const editar = page.getByRole("dialog");
  await expect(
    editar.getByText(
      "Sin margen: defina el margen del producto o el margen global en Administración",
    ),
  ).toBeVisible();
  await expect(
    editar.getByRole("button", { name: "Aplicar precio sugerido" }),
  ).toHaveCount(0);
});
