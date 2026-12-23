/**
 * Sesión inválida (hardening slice C4, diseño D16 / S16) — el viaje que el bug
 * del loop dejaba descubierto:
 *
 * Un usuario AUTENTICADO pero NO activo ya no puede quedar atrapado en el ciclo
 * `/login` ↔ `/dashboard`: el layout `(app)` lo manda a `/sesion-invalida`
 * (ruta protegida: el proxy la sirve a una sesión válida), el handler GET cierra
 * la sesión, limpia las cookies `sb-*` y aterriza en `/login` en un solo salto.
 *
 * Casos (los dos estados "autenticado pero no activo" del diseño):
 *   (a) USUARIO mapeado INACTIVO → llega a /login y escribe UNA fila LOGOUT en
 *       MOVIMIENTO_AUDITORIA (el ancla existe: empresaId/usuarioId resueltos).
 *   (b) sesión de Auth SIN USUARIO mapeado (sub sin fila, p. ej. `authUserId`
 *       re-punteado a un sub inexistente) → llega a /login y NO escribe fila
 *       LOGOUT (no hay usuario atribuible, auth-service.ts:566-570).
 *
 * SEMILLA/LIMPIEZA (mismo patrón que `administracion.spec.ts`): SQL de superuser
 * sobre la fila USUARIO del identidad desechable `E2E-gestion-objetivo` — la
 * única identidad de la fixture que ninguna otra spec deja activa a mitad de
 * viaje. Cada test captura el valor previo y lo restaura en `finally` (y el
 * afterAll restaura otra vez por si el test muere a mitad). El trigger
 * `trg_usuario_auth_user_id_no_null` prohíbe NULL, pero sub→sub es legal, que es
 * exactamente lo que usa el caso (b). Ninguna DELETE.
 *
 * No test here may skip: a missing env var FAILS the test (assert-no-skips.mjs).
 *
 * ENV: E2E_GESTION_USER, E2E_PASSWORD, DIRECT_URL/DATABASE_URL (superuser).
 */

import { test, expect } from "@playwright/test";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { login } from "./utils/login";
import { openDb } from "./utils/db";
import { requireEnv } from "./utils/env";
import { describeViolation, watchCspViolations } from "./utils/csp-violations";

const pool = openDb();
const USUARIO = requireEnv("E2E_GESTION_USER");
const PASSWORD = requireEnv("E2E_PASSWORD");

type Fila = { id: number; authUserId: string | null; activo: boolean };

async function leerFila(): Promise<Fila> {
  const res = await pool.query(
    `select id, "authUserId"::text as "authUserId", activo
       from "USUARIO" where "nombreUsuario" = $1`,
    [USUARIO],
  );
  if (res.rowCount === 0) {
    throw new Error(`la fila USUARIO "${USUARIO}" no existe en la BD del stack E2E`);
  }
  return res.rows[0] as Fila;
}

async function restaurarFila(original: Fila): Promise<void> {
  await pool.query(
    `update "USUARIO" set activo = true, "authUserId" = $2 where "nombreUsuario" = $1`,
    [USUARIO, original.authUserId],
  );
}

async function ahoraDb(): Promise<string> {
  const res = await pool.query(`select now()::text as ahora`);
  return (res.rows[0] as { ahora: string }).ahora;
}

/** Filas LOGOUT de ese usuario escritas desde `desde` (aserción, nunca escritura). */
async function contarLogouts(usuarioId: number, desde: string): Promise<number> {
  const res = await pool.query(
    `select count(*)::int as n
       from "MOVIMIENTO_AUDITORIA"
      where "usuarioId" = $1 and accion = 'LOGOUT' and "fechaHora" >= $2`,
    [usuarioId, desde],
  );
  return (res.rows[0] as { n: number }).n;
}

test.afterAll(async () => {
  try {
    const fila = await leerFila();
    await restaurarFila(fila);
  } finally {
    await pool.end();
  }
});

test.describe("sesión autenticada no activa — sin ciclo /login ↔ /dashboard (D16)", () => {
  test("(a) usuario mapeado INACTIVO: aterriza en /login, limpia la cookie, escribe la fila LOGOUT", async ({
    page,
  }) => {
    const original = await leerFila();
    const violaciones = await watchCspViolations(page);

    try {
      await login(page, { user: USUARIO, password: PASSWORD });

      // Desactivar AL ESTILO de la app: `activo=false`, la fila nunca se borra.
      await pool.query(`update "USUARIO" set activo = false where "nombreUsuario" = $1`, [
        USUARIO,
      ]);
      const antes = await ahoraDb();

      const navegaciones: string[] = [];
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) navegaciones.push(new URL(frame.url()).pathname);
      });

      // Navegación directa (document) a /dashboard con la sesión aún vigente:
      // layout → /sesion-invalida (307) → /login (307). El ciclo histórico
      // (/login → proxy patea a /dashboard → layout patea a /login → …) se
      // manifestaría como navegaciones repetidas o un timeout sin formulario.
      await page.goto("/dashboard");
      await expect(page.getByLabel("Usuario")).toBeVisible({ timeout: 20_000 });
      expect(new URL(page.url()).pathname).toBe("/login");
      expect(
        navegaciones.length,
        `el viaje debe cerrar en /login sin ciclo; navegaciones: ${navegaciones.join(" → ")}`,
      ).toBeLessThanOrEqual(3);
      expect(navegaciones[navegaciones.length - 1]).toBe("/login");
      expect(navegaciones).not.toContain("/dashboard");

      // La cookie de sesión quedó limpiada de verdad (el bug original: el layout
      // no puede escribir cookies y la sesión sobrevivía).
      const vivas = (await page.context().cookies()).filter(
        (c) => /^sb-.*-auth-token/.test(c.name) && c.value !== "",
      );
      expect(vivas, "las cookies sb-* de sesión deben quedar limpiadas").toEqual([]);

      // Re-navegar a /dashboard (ahora sin sesión): el proxy manda a /login y el
      // formulario se mantiene — el loop está muerto en los dos sentidos.
      await page.goto("/dashboard");
      await expect(page.getByLabel("Usuario")).toBeVisible();
      expect(new URL(page.url()).pathname).toBe("/login");

      // El caso mapeado SÍ es atribuible: exactamente el ancla inactiva escribe
      // la fila LOGOUT por el path de auditoría existente.
      expect(await contarLogouts(original.id, antes)).toBeGreaterThanOrEqual(1);
      expect(violaciones.map(describeViolation)).toEqual([]);
    } finally {
      await restaurarFila(original);
    }
  });

  test("(b) sesión de Auth SIN USUARIO mapeado: aterriza en /login y NO escribe fila LOGOUT", async ({
    page,
  }) => {
    const original = await leerFila();
    expect(
      original.authUserId,
      "la identidad E2E del stack debe venir enlazada (authUserId no nulo) para este viaje",
    ).not.toBeNull();
    const violaciones = await watchCspViolations(page);

    try {
      await login(page, { user: USUARIO, password: PASSWORD });

      // Re-puntear el ancla a un sub que NO corresponde a ninguna fila: la
      // sesión vigente queda autenticada en Auth pero irresoluble en el tenant
      // (el mismo estado que una fila USUARIO inexistente, authUserId NULL o la
      // empresa apagada — `buscarUsuarioPorAuthSub` devuelve null).
      await pool.query(`update "USUARIO" set "authUserId" = $2 where "nombreUsuario" = $1`, [
        USUARIO,
        randomUUID(),
      ]);
      const antes = await ahoraDb();

      const navegaciones: string[] = [];
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) navegaciones.push(new URL(frame.url()).pathname);
      });

      await page.goto("/dashboard");
      await expect(page.getByLabel("Usuario")).toBeVisible({ timeout: 20_000 });
      expect(new URL(page.url()).pathname).toBe("/login");
      expect(
        navegaciones.length,
        `el viaje debe cerrar en /login sin ciclo; navegaciones: ${navegaciones.join(" → ")}`,
      ).toBeLessThanOrEqual(3);
      expect(navegaciones[navegaciones.length - 1]).toBe("/login");
      expect(navegaciones).not.toContain("/dashboard");

      const vivas = (await page.context().cookies()).filter(
        (c) => /^sb-.*-auth-token/.test(c.name) && c.value !== "",
      );
      expect(vivas, "las cookies sb-* de sesión deben quedar limpiadas").toEqual([]);

      // Sin usuario mapeado no hay a quién atribuir la salida: cero filas (D16).
      expect(await contarLogouts(original.id, antes)).toBe(0);
      expect(violaciones.map(describeViolation)).toEqual([]);
    } finally {
      await restaurarFila(original);
    }
  });
});
