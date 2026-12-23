/**
 * Gate de autenticación — que el proxy REALMENTE corra (0.18.1).
 *
 * Por qué existe esta spec: `security-headers.spec.ts` ya pide `/dashboard` sin
 * sesión y espera 307, pero eso NO prueba el proxy. El layout de `(app)` también
 * redirige por su cuenta, así que la aserción pasa igual aunque el proxy no se
 * ejecute nunca. Eso es exactamente lo que pasó entre #132 y 0.18.0: `proxy.ts`
 * quedó en la raíz del proyecto y, con un directorio `src/`, Next no lo detecta
 * (el build no imprime `ƒ Proxy (Middleware)`), de modo que el gate desapareció
 * de producción sin que ninguna prueba se pusiera roja.
 *
 * Los dos casos anónimos de aquí sólo pueden pasar si el proxy corre:
 *   1. `/` no tiene guard propio (es una página estática): sin proxy responde
 *      200 con el scaffold de Next; con proxy responde 307 a `/login`.
 *   2. una ruta INEXISTENTE tampoco tiene guard propio: sin proxy da 404; con
 *      proxy da 307 a `/login`, porque todo lo que no es público está protegido
 *      por defecto.
 *
 * El caso de sesión revocada (JD round 1, odd/tasks/proxy-getclaims-jd-ledger.md)
 * pinnea el viaje que antes quedaba descubierto: una sesión revocada en Auth con
 * un access token aún vigente debe terminar en el formulario de login, sin ciclo
 * `/login` ↔ `/dashboard`, con la cookie de sesión limpiada y sin violaciones CSP.
 *
 * ENV: E2E_BASE_URL (default http://localhost:3000), E2E_USER/E2E_PASSWORD y
 * NEXT_PUBLIC_SUPABASE_URL/NEXT_PUBLIC_SUPABASE_ANON_KEY (stack local).
 */

import { test, expect } from "@playwright/test";
import "dotenv/config";
import { requireEnv } from "./utils/env";
import { login } from "./utils/login";
import { describeViolation, watchCspViolations } from "./utils/csp-violations";

test.describe("gate de autenticación (proxy)", () => {
  test("una visita anónima a la raíz termina en el login", async ({ request }) => {
    const response = await request.get("/", { maxRedirects: 0 });

    // 200 acá significa que se sirvió el scaffold de Next a un visitante
    // anónimo: el gate no está corriendo.
    expect(
      response.status(),
      "GET / sin sesión debe redirigir al login, no servir la página",
    ).toBe(307);
    expect(response.headers()["location"]).toContain("/login");
  });

  test("una ruta inexistente también pasa por el gate", async ({ request }) => {
    const response = await request.get("/ruta-que-no-existe-proxy-check", {
      maxRedirects: 0,
    });

    // 404 significa que Next resolvió la ruta sin pasar por el proxy. Con el
    // gate activo, lo no público se protege por defecto y nunca se llega a 404.
    expect(
      response.status(),
      "una ruta desconocida sin sesión debe redirigir al login antes de 404",
    ).toBe(307);
    expect(response.headers()["location"]).toContain("/login");
  });
});

test.describe("sesión revocada (JD round 1: JD-A-001 / JD-B-001)", () => {
  test("una sesión revocada no cicla: /login sirve el formulario y limpia la cookie", async ({
    page,
  }) => {
    const password = requireEnv("E2E_PASSWORD");
    const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
    const anonKey = requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    const user = process.env.E2E_USER ?? "E2E-automation";

    const violaciones = await watchCspViolations(page);

    // Sesión real del navegador (cookies de auth-ssr).
    await login(page, { user, password });

    // Revocar TODAS las sesiones del usuario por Auth (logout global) sin tocar
    // la base de datos: el helper de DB es de sólo lectura por contrato.
    const email = `${user}@users.systemfact.internal`;
    const tokenResponse = await fetch(
      `${supabaseUrl}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers: { apikey: anonKey, "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      },
    );
    expect(
      tokenResponse.ok,
      "el password grant del stack local debe emitir un access token a revocar",
    ).toBe(true);
    const { access_token } = (await tokenResponse.json()) as {
      access_token: string;
    };
    const logoutResponse = await fetch(`${supabaseUrl}/auth/v1/logout?scope=global`, {
      method: "POST",
      headers: { apikey: anonKey, authorization: `Bearer ${access_token}` },
    });
    expect([200, 204]).toContain(logoutResponse.status);

    const navegaciones: string[] = [];
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) {
        navegaciones.push(new URL(frame.url()).pathname);
      }
    });

    // Con la cookie revocada: /dashboard pasa el proxy (claims locales), el layout
    // hace getUser() y falla → /login; /login hace getUser() en el proxy, Auth
    // rechaza la sesión, se limpian las cookies y se sirve el formulario.
    await page.goto("/dashboard");
    await expect(page.getByLabel("Usuario")).toBeVisible();

    // Sin ciclo: el viaje completo dura a lo sumo dos navegaciones y termina en /login.
    expect(navegaciones.length).toBeGreaterThan(0);
    expect(navegaciones.length).toBeLessThanOrEqual(2);
    expect(navegaciones[navegaciones.length - 1]).toBe("/login");

    const cookiesDeSesion = (await page.context().cookies()).filter(
      (cookie) => /^sb-.*-auth-token/.test(cookie.name) && cookie.value !== "",
    );
    expect(
      cookiesDeSesion,
      "la cookie de sesión revocada debe quedar limpiada",
    ).toEqual([]);

    expect(violaciones.map(describeViolation)).toEqual([]);
  });
});
