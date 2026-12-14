/**
 * Integration — the username-only ceiling on the login throttle (real Postgres, RLS on).
 *
 * odd/tasks/login-throttle-username-ceiling.md (audit PR-6, S1 + R7). The pair counter is
 * best-effort per IP: rotate the address and the budget resets. The ceiling counts the
 * failures of ONE normalized username across ALL addresses. It is a SOFT bound by design
 * (no username-level lock), so the concurrent test never asserts how far a burst overshoots.
 */
import { prisma } from "@/lib/prisma";
import { almacenIntentosPrisma } from "@/modules/auth/infrastructure/login-attempt-repository";
import { intentarAccesoDeLogin } from "@/modules/auth/application/verificar-throttle-login";
import {
  ESPERA_BASE_MS,
  POLITICA_USUARIO,
  UMBRAL_INTENTOS,
  normalizarClaveUsuario,
} from "@/modules/auth/domain/login-throttle";
import { closeHarnessDb } from "./setup/fixtures";

const USUARIOS = ["ceiling-a", "ceiling-b", "ceiling-case", "ceiling-burst", "ceiling-u"];
const UMBRAL = POLITICA_USUARIO.umbral;

const ip = (n: number) => `203.0.113.${n}`;

async function filas(usuario: string): Promise<number> {
  return prisma.loginIntento.count({ where: { nombreUsuarioNormalizado: usuario } });
}

/** `cantidad` failures for one username, each from its own address, newest at `ahora`. */
async function fallarDesdeIpsDistintas(usuario: string, cantidad: number, ahora: number) {
  for (let i = 0; i < cantidad; i += 1) {
    const r = await almacenIntentosPrisma.intentar(ip(i + 1), usuario, ahora - i);
    expect(r.permitido).toBe(true);
  }
}

afterEach(async () => {
  await prisma.loginIntento.deleteMany({ where: { nombreUsuarioNormalizado: { in: USUARIOS } } });
});

afterAll(async () => {
  await closeHarnessDb();
});

describe("LOGIN_INTENTO — username-only ceiling on real SQL", () => {
  it("refuses the 21st attempt from a fresh address, with esperarMs, and inserts nothing", async () => {
    const ahora = Date.now();
    await fallarDesdeIpsDistintas("ceiling-a", UMBRAL, ahora);
    expect(await filas("ceiling-a")).toBe(UMBRAL);

    const r = await almacenIntentosPrisma.intentar(ip(200), "ceiling-a", ahora);

    expect(r).toEqual({ permitido: false, esperarMs: POLITICA_USUARIO.esperaBaseMs });
    expect(await filas("ceiling-a")).toBe(UMBRAL);
  });

  it("allows the attempt after 19 failures from 19 addresses", async () => {
    const ahora = Date.now();
    await fallarDesdeIpsDistintas("ceiling-a", UMBRAL - 1, ahora);

    const r = await almacenIntentosPrisma.intentar(ip(200), "ceiling-a", ahora);

    expect(r.permitido).toBe(true);
    expect(await filas("ceiling-a")).toBe(UMBRAL);
  });

  it("does not record refusals and lets the delay expire by elapsed time", async () => {
    const ahora = Date.now();
    await fallarDesdeIpsDistintas("ceiling-a", UMBRAL, ahora);

    for (let i = 0; i < 3; i += 1) {
      const r = await almacenIntentosPrisma.intentar(ip(210 + i), "ceiling-a", ahora + 1_000);
      expect(r.permitido).toBe(false);
    }
    expect(await filas("ceiling-a")).toBe(UMBRAL);

    const despues = await almacenIntentosPrisma.intentar(
      ip(220),
      "ceiling-a",
      ahora + POLITICA_USUARIO.esperaBaseMs + 1,
    );
    expect(despues.permitido).toBe(true);
  });

  it("is per username: other usernames are unaffected", async () => {
    const ahora = Date.now();
    await fallarDesdeIpsDistintas("ceiling-a", UMBRAL, ahora);

    await expect(almacenIntentosPrisma.intentar(ip(200), "ceiling-b", ahora)).resolves.toMatchObject({
      permitido: true,
    });
  });

  it("shares the ceiling between case variants of the same name", async () => {
    const ahora = Date.now();
    for (let i = 0; i < UMBRAL; i += 1) {
      const variante = i % 2 === 0 ? "Ceiling-Case" : " CEILING-case ";
      const r = await almacenIntentosPrisma.intentar(ip(i + 1), normalizarClaveUsuario(variante), ahora - i);
      expect(r.permitido).toBe(true);
    }

    const r = await almacenIntentosPrisma.intentar(ip(200), normalizarClaveUsuario("CEILING-CASE"), ahora);
    expect(r.permitido).toBe(false);
  });

  it("leaves the pair policy unchanged: 5 failures from one address refuse the 6th", async () => {
    const ahora = Date.now();
    for (let i = 0; i < UMBRAL_INTENTOS; i += 1) {
      const r = await almacenIntentosPrisma.intentar(ip(1), "ceiling-a", ahora - i);
      expect(r.permitido).toBe(true);
    }

    const sexto = await almacenIntentosPrisma.intentar(ip(1), "ceiling-a", ahora);
    expect(sexto).toEqual({ permitido: false, esperarMs: ESPERA_BASE_MS });
    expect(await filas("ceiling-a")).toBe(UMBRAL_INTENTOS);
  });

  it("a success clears only its own pair; other addresses keep counting toward the ceiling", async () => {
    const ahora = Date.now();
    await fallarDesdeIpsDistintas("ceiling-a", UMBRAL, ahora);

    await almacenIntentosPrisma.limpiar(ip(1), "ceiling-a");
    expect(await filas("ceiling-a")).toBe(UMBRAL - 1);

    // 19 rows remain: one more failure is allowed and brings the count back to the ceiling.
    const permitido = await almacenIntentosPrisma.intentar(ip(200), "ceiling-a", ahora);
    expect(permitido.permitido).toBe(true);
    const refusado = await almacenIntentosPrisma.intentar(ip(201), "ceiling-a", ahora);
    expect(refusado.permitido).toBe(false);
  });

  it("does not mix a pair keyed on ip 'u' with an ip crafted like a user key", async () => {
    const ahora = Date.now();
    for (let i = 0; i < UMBRAL_INTENTOS; i += 1) {
      await almacenIntentosPrisma.intentar("u", "ceiling-u", ahora - i);
    }
    expect((await almacenIntentosPrisma.intentar("u", "ceiling-u", ahora)).permitido).toBe(false);

    // A different pair on the same username is decided by its own rows (the ceiling is far).
    await expect(almacenIntentosPrisma.intentar("u|ceiling-u", "ceiling-u", ahora)).resolves.toMatchObject({
      permitido: true,
    });
  });

  it("returns a real decision for every attempt of a concurrent burst, then refuses the next", async () => {
    const ahora = Date.now();
    const espia = jest.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const decisiones = await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          intentarAccesoDeLogin("ceiling-burst", ip(i + 1), ahora, almacenIntentosPrisma),
        ),
      );

      // No attempt threw (Promise.all would reject) and none fell into the fail-open path,
      // which reports a permit with `intentoId: null`. The overshoot size is NOT asserted:
      // the ceiling is soft under concurrency by design.
      expect(espia).not.toHaveBeenCalled();
      for (const d of decisiones) {
        if (d.permitido) expect(typeof d.intentoId).toBe("number");
        else expect(d.esperarMs).toBeGreaterThan(0);
      }

      const siguiente = await intentarAccesoDeLogin("ceiling-burst", ip(250), ahora, almacenIntentosPrisma);
      expect(siguiente.permitido).toBe(false);
    } finally {
      espia.mockRestore();
    }
  }, 60_000);
});
