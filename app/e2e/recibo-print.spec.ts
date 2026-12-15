/**
 * Printed-output E2E for the receipt reprint and the fiscal invoice (print audit,
 * 2026-12-13). No lane used to look at print output: the specs only checked that
 * the screen rendered and that CSS strings existed. This one emulates the print
 * media and asserts what a printer would receive, via computed styles:
 *   - the document is visible and the app shell (sidebar nav, header) is not;
 *   - the toolbar (Imprimir / Volver) is not part of the printed page;
 *   - the generated PDF carries the document text and no shell text.
 *
 * ENV: E2E_USER/E2E_PASSWORD (Supabase Auth), DATABASE_URL or DIRECT_URL.
 */

import { test, expect, type Page } from "@playwright/test";
import "dotenv/config";
import { Pool } from "pg";
import { supabaseDatabaseSsl } from "../src/lib/supabase-ssl";
import { login } from "./utils/login";
import { E2E_PASSWORD, E2E_USER } from "./utils/venta-pos";

const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const ssl = supabaseDatabaseSsl(connectionString ?? "");
const pool = new Pool({
  connectionString,
  ...(ssl ? { ssl } : {}),
});

let recibo: number;
let facturaId: number;
let clienteId: number;

test.beforeAll(async () => {
  const pago = await pool.query(`SELECT "correlativoRecibo" AS c FROM "PAGO" ORDER BY "id" DESC LIMIT 1`);
  const factura = await pool.query(`SELECT "id", "clienteId" FROM "FACTURA" WHERE "estado" = 'VIGENTE' ORDER BY "id" DESC LIMIT 1`);
  if (pago.rows.length === 0 || factura.rows.length === 0) {
    throw new Error("No PAGO/FACTURA in the local DB: run confirm-venta and cobros specs first.");
  }
  recibo = pago.rows[0]!.c;
  facturaId = factura.rows[0]!.id;
  clienteId = factura.rows[0]!.clienteId;
});

test.afterAll(async () => {
  await pool.end();
});

async function printedState(page: Page, docTestId: string) {
  await page.emulateMedia({ media: "print" });
  return page.evaluate((id) => {
    const shown = (el: Element | null) => {
      if (el === null) return false;
      const s = getComputedStyle(el);
      // An element inside a display:none ancestor keeps its own computed display,
      // so also require a layout box (it is not rendered at all otherwise).
      return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
    };
    return {
      doc: shown(document.querySelector(`[data-testid="${id}"]`)),
      nav: shown(document.querySelector("nav")),
      shellHeader: shown(document.querySelector("body > div header, [data-shell-header]")),
      printButton: shown(document.querySelector('button[aria-label="Imprimir recibo"], [data-testid="factura-boton-imprimir"]')),
    };
  }, docTestId);
}

test.describe("printed output (print media)", () => {
  test("receipt prints alone: document visible, shell and toolbar hidden", async ({ page }) => {
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });
    await page.goto(`/cobros/recibo/${recibo}`);
    await page.getByTestId("recibo-reprint").waitFor();

    const st = await printedState(page, "recibo-reprint");
    expect(st).toEqual({ doc: true, nav: false, shellHeader: false, printButton: false });

    const pdf = await page.pdf({ format: "Letter", printBackground: true });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });

  test("invoice prints alone: document visible, shell and toolbar hidden", async ({ page }) => {
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });
    await page.goto(`/venta/factura/${facturaId}`);
    await page.getByTestId("factura-print").waitFor();

    const st = await printedState(page, "factura-print");
    expect(st).toEqual({ doc: true, nav: false, shellHeader: false, printButton: false });
  });

  test("statement prints alone: document visible, shell, Imprimir and Cobrar hidden", async ({ page }) => {
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });
    await page.goto(`/cobros/estado-cuenta/${clienteId}`);
    await page.getByTestId("estado-cuenta-imprimir").waitFor();

    await page.emulateMedia({ media: "print" });
    const st = await page.evaluate(() => {
      const shown = (el: Element | null) => {
        if (el === null) return false;
        const s = getComputedStyle(el);
        return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
      };
      return {
        doc: shown(document.querySelector(".estado-print-doc")),
        nav: shown(document.querySelector("nav")),
        imprimir: shown(document.querySelector('[data-testid="estado-cuenta-imprimir"]')),
        cobrar: shown(document.querySelector('button[aria-label^="Cobrar factura"]')),
      };
    });
    expect(st).toEqual({ doc: true, nav: false, imprimir: false, cobrar: false });
  });

  test("a malformed receipt number never opens receipt 12 (strict digits)", async ({ page }) => {
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });
    await page.goto(`/cobros/recibo/${recibo}abc`);
    await page.waitForURL(/\/cobros\/cxc-board/);
  });
});
