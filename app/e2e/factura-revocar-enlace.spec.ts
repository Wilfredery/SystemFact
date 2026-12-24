/**
 * Journey E2E — admin revokes the PUBLIC PDF link of an invoice (factura-pdf-qr T7, S7/S12).
 *
 * Flow: login as the E2E admin -> open /venta/factura/{id} of a VIGENTE invoice of the
 * session's branch whose link is NOT yet revoked -> "Revocar enlace público" -> the confirm
 * step writes nothing -> "Sí, revocar" -> "Enlace público revocado" + the button disabled ->
 * a reload keeps the revoked state. Superuser DB probes (assertions only) prove the
 * FACTURA_ENLACE_REVOCADO row carries the invoice's own sucursalId and the acting admin, and
 * that exactly ONE audit row was appended.
 *
 * Only the authenticated flow is asserted: the CI E2E lane runs with NO public-link env
 * (flag OFF, no keys), so nothing here touches `/f/*`. The revocation table is insert-only
 * (no cleanup possible): each run consumes one not-yet-revoked invoice and FAILS loudly when
 * none is left, never skips (assert-no-skips.mjs).
 *
 * ENV: E2E_USER (Administrador)/E2E_PASSWORD, DIRECT_URL/DATABASE_URL (assertions only).
 */

import { test, expect } from "@playwright/test";
import "dotenv/config";
import { login } from "./utils/login";
import { openDb, usuarioPrecond, type UsuarioPrecond } from "./utils/db";
import { E2E_PASSWORD, E2E_USER } from "./utils/venta-pos";

const pool = openDb();

let precond: UsuarioPrecond;
let facturaId: number;

async function filasRevocadas(id: number) {
  const { rows } = await pool.query(
    `SELECT "empresaId", "sucursalId", "revocadoPorUsuarioId"
       FROM "FACTURA_ENLACE_REVOCADO" WHERE "facturaId" = $1`,
    [id],
  );
  return rows as { empresaId: number; sucursalId: number; revocadoPorUsuarioId: number }[];
}

async function contarAuditorias(id: number): Promise<number> {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM "MOVIMIENTO_AUDITORIA"
      WHERE "entidad" = 'FacturaEnlace' AND "idEntidad" = $1`,
    [String(id)],
  );
  return rows[0]!.n as number;
}

test.beforeAll(async () => {
  precond = await usuarioPrecond(pool, E2E_USER);
  if (precond.rol !== "Administrador") {
    throw new Error(`E2E_USER "${E2E_USER}" must be Administrador for the revoke flow (has ${precond.rol}).`);
  }
  const { rows } = await pool.query(
    `SELECT f."id"
       FROM "FACTURA" f
      WHERE f."estado" = 'VIGENTE'
        AND f."empresaId" = $1
        AND f."sucursalId" = $2
        AND NOT EXISTS (SELECT 1 FROM "FACTURA_ENLACE_REVOCADO" r WHERE r."facturaId" = f."id")
      ORDER BY f."id" DESC
      LIMIT 1`,
    [precond.empresaId, precond.sucursalId],
  );
  if (rows.length === 0) {
    throw new Error(
      "No VIGENTE FACTURA with a non-revoked public link exists for the E2E user's branch: " +
        "run the confirm-venta smoke first (e2e/confirm-venta.spec.ts) so there is an invoice to revoke.",
    );
  }
  facturaId = rows[0]!.id as number;
});

test.afterAll(async () => {
  await pool.end();
});

test.describe("revoke the public invoice link (factura-pdf-qr T7)", () => {
  test("admin confirms the revoke, sees the revoked state, and it survives a reload", async ({ page }) => {
    test.skip(E2E_PASSWORD === "", "Set E2E_USER/E2E_PASSWORD (Supabase Auth) to run.");
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });

    await page.goto(`/venta/factura/${facturaId}`);
    await page.getByTestId("factura-print").waitFor();

    const boton = page.getByRole("button", { name: "Revocar enlace público" });
    await expect(boton).toBeVisible();
    await expect(boton).toBeEnabled();
    expect(await filasRevocadas(facturaId)).toHaveLength(0);

    // Confirm step: opening it (and backing out) writes nothing.
    await boton.click();
    const dialogo = page.getByRole("dialog");
    await expect(dialogo).toBeVisible();
    await dialogo.getByRole("button", { name: "Volver" }).click();
    await expect(dialogo).toBeHidden();
    expect(await filasRevocadas(facturaId)).toHaveLength(0);

    await boton.click();
    await expect(dialogo).toBeVisible();
    await dialogo.getByRole("button", { name: "Sí, revocar" }).click();

    await expect(page.getByRole("status").filter({ hasText: "Enlace público revocado" })).toBeVisible();
    await expect(dialogo).toBeHidden();
    await expect(boton).toBeDisabled();

    // DB: one row with the invoice's own branch + the acting admin; ONE audit row.
    const filas = await filasRevocadas(facturaId);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toEqual({
      empresaId: precond.empresaId,
      sucursalId: precond.sucursalId,
      revocadoPorUsuarioId: precond.usuarioId,
    });
    expect(await contarAuditorias(facturaId)).toBe(1);

    // Reload: the revoked state is loaded from the server, not remembered by the page.
    await page.reload();
    await page.getByTestId("factura-print").waitFor();
    await expect(page.getByRole("status").filter({ hasText: "Enlace público revocado" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Revocar enlace público" })).toBeDisabled();
    expect(await filasRevocadas(facturaId)).toHaveLength(1);
    expect(await contarAuditorias(facturaId)).toBe(1);
  });
});
