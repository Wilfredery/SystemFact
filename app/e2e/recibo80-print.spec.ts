/**
 * 80mm thermal receipt E2E (factura-print-80mm.md, L11 verify-loop) — local lane.
 *
 * Flow: login (nombreUsuario, ADR-014) → pick the newest VIGENTE B02 FACTURA of
 * the session user's company (with lines) straight from the local DB → open
 * /venta/recibo80/{id} → assert the classic-NCF receipt renders real content
 * (emisor, NCF + expiry, denomination, item, TOTAL A PAGAR, ITBIS summary,
 * non-fiscal QR + caption, Le Atendió) → assert no e-CF artifacts (S-scope
 * JD-A-001) and the 80mm `@page` isolation → sentinel negative (unknown id).
 *
 * ENV: E2E_USER/E2E_PASSWORD (Supabase Auth), DATABASE_URL or DIRECT_URL for
 * the invoice lookup. Skips are NOT allowed downstream (assert-no-skips.mjs), so
 * the invoice precondition FAILS loudly. The CANCELADA banner case is
 * data-dependent: it asserts only when the seed holds such an invoice and
 * records an annotation otherwise (the unit suite recibo80-print.spec.tsx
 * covers the banner rows).
 */

import { test, expect } from "@playwright/test";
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

interface FacturaFila {
  id: number;
  ncf: string;
  total: string;
  empresa: string;
  usuarioNombre: string;
  producto: string;
}

let factura: FacturaFila;
let cancelada: { id: number } | null = null;

const SELECT_BASE = `
  SELECT f."id", f."ncf", f."total"::text AS total,
         e."nombreComercial" AS empresa, u."nombre" AS "usuarioNombre",
         (SELECT p."nombre"
            FROM "DETALLE_VENTA" d JOIN "PRODUCTO" p ON p."id" = d."productoId"
           WHERE d."ventaId" = f."ventaId"
           ORDER BY d."id" LIMIT 1) AS producto
    FROM "FACTURA" f
    JOIN "EMPRESA" e ON e."id" = f."empresaId"
    JOIN "USUARIO" u ON u."id" = f."usuarioId"
   WHERE f."empresaId" = (SELECT "empresaId" FROM "USUARIO" WHERE lower("nombreUsuario") = lower($1))`;

test.beforeAll(async () => {
  const { rows } = await pool.query(
    `${SELECT_BASE}
       AND f."estado" = 'VIGENTE' AND f."tipoNcf"::text = 'B02'
       AND EXISTS (SELECT 1 FROM "DETALLE_VENTA" d WHERE d."ventaId" = f."ventaId")
     ORDER BY f."id" DESC
     LIMIT 1`,
    [E2E_USER],
  );
  if (rows.length === 0) {
    throw new Error(
      "No VIGENTE B02 FACTURA with lines exists for the E2E user's company in the local DB: " +
        "run the confirm-venta smoke first (e2e/confirm-venta.spec.ts) so the receipt has a real invoice.",
    );
  }
  factura = rows[0]!;

  const c = await pool.query(
    `SELECT f."id" FROM "FACTURA" f
      WHERE f."empresaId" = (SELECT "empresaId" FROM "USUARIO" WHERE lower("nombreUsuario") = lower($1))
        AND f."estado"::text = 'CANCELADA'
      ORDER BY f."id" DESC LIMIT 1`,
    [E2E_USER],
  );
  cancelada = c.rows[0] ?? null;
});

test.afterAll(async () => {
  await pool.end();
});

test.describe("80mm thermal receipt (factura-print-80mm.md)", () => {
  test("renders the classic-NCF receipt for a real invoice, with no e-CF artifacts and 80mm isolation", async ({
    page,
  }) => {
    test.skip(E2E_PASSWORD === "", "Set E2E_USER/E2E_PASSWORD (Supabase Auth) to run.");
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });

    await page.goto(`/venta/recibo80/${factura.id}`);
    const doc = page.getByTestId("recibo80-print");
    await doc.waitFor();
    const text = (await doc.textContent()) ?? "";

    // Header / fiscal identity from persisted data.
    expect(text).toContain(factura.empresa);
    expect(text).toContain(`NCF: ${factura.ncf}`);
    expect(text).toMatch(/Vence: \d{4}-\d{2}-\d{2}/);
    expect(text).toContain("Factura de Consumo");

    // Items and money.
    expect(text).toContain(factura.producto);
    expect(text).toContain("DESCRIPCION");
    expect(text).toMatch(new RegExp(`TOTAL A PAGAR\\s*${factura.total.replace(".", "\\.")}`));
    expect(text).toMatch(/TOTAL ITBIS/);
    expect(text).toMatch(/Items \S+ (grabados con \d+\.\d{2}% ITBIS|exentos)/);
    expect(text).toContain("INCLUYE ITBIS");

    // Non-fiscal QR + caption, atendió.
    await expect(page.getByTestId("recibo80-qr")).toBeVisible();
    expect(text).toContain("Ver esta factura en la app:");
    expect(text).toContain(`/venta/factura/${factura.id}`);
    expect(text).toContain(`Le Atendió: ${factura.usuarioNombre}`);

    // VIGENTE: no state banner.
    await expect(page.getByTestId("recibo80-banner-estado")).toHaveCount(0);

    // Fiscal truthfulness (JD-A-001): classic NCF, never e-CF claims.
    const pageText = (await page.locator("body").textContent()) ?? "";
    for (const prohibido of [
      "AUTORIZADO POR DGII",
      "e-NCF",
      "Código de Seguridad",
      "Fecha de Firma Digital",
    ]) {
      expect(pageText).not.toContain(prohibido);
    }

    // Print isolation: the island's own inline CSS sets the 80mm paper.
    const css = await page
      .locator("style")
      .evaluateAll((els) => els.map((e) => e.textContent ?? "").join("\n"));
    expect(css).toMatch(/@page\s*\{[^}]*size:\s*80mm/);
  });

  test("a CANCELADA invoice shows the state banner (when the seed holds one)", async ({ page }) => {
    test.skip(E2E_PASSWORD === "", "Set E2E_USER/E2E_PASSWORD (Supabase Auth) to run.");
    if (cancelada === null) {
      test.info().annotations.push({
        type: "banner-case",
        description: "No CANCELADA invoice in the local seed; banner rows covered by the unit suite.",
      });
      return;
    }
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });
    await page.goto(`/venta/recibo80/${cancelada.id}`);
    await page.getByTestId("recibo80-print").waitFor();
    await expect(page.getByTestId("recibo80-banner-estado")).toBeVisible();
    expect(await page.getByTestId("recibo80-banner-estado").textContent()).toContain("CANCELADO");
  });

  test("an unknown invoice id surfaces the typed error and renders no receipt or QR", async ({
    page,
  }) => {
    test.skip(E2E_PASSWORD === "", "Set E2E_USER/E2E_PASSWORD (Supabase Auth) to run.");
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });

    await page.goto("/venta/recibo80/999999999");
    // The app shell carries its own empty alert/live region — wait for THIS
    // island's typed error, not for any alert node.
    const alert = page.getByRole("alert").filter({ hasText: "Factura no encontrada" });
    await alert.waitFor();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(1);
    expect(await alert.textContent()).toBe("Factura no encontrada");
    await expect(page.getByTestId("recibo80-print")).toHaveCount(0);
    await expect(page.getByTestId("recibo80-qr")).toHaveCount(0);
  });
});
