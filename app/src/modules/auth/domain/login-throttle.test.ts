import {
  ESPERA_BASE_MS,
  ESPERA_MAXIMA_MS,
  POLITICA_PAR,
  POLITICA_USUARIO,
  UMBRAL_INTENTOS,
  VENTANA_INTENTOS_MS,
  esperaParaIntentos,
  evaluarThrottle,
  evaluarThrottleUsuario,
  normalizarClaveUsuario,
  normalizarIp,
} from "./login-throttle";

/**
 * docs/22 T3 / odd/tasks/login-brute-force.md S3 + S6.
 *
 * The acceptance criterion is behavioral, not structural: "a test proving N failures
 * lock out that (ip, username) pair and that other users/IPs are unaffected". The
 * pair separation lives in the key, so it is proven once here (pure policy) and once
 * at the service seam with a fake repository — never by inspecting the table.
 */
describe("evaluarThrottle — sliding window (S6)", () => {
  const ahora = 1_800_000_000_000;

  it("does not block a pair below the threshold", () => {
    const intentos = Array.from({ length: UMBRAL_INTENTOS - 1 }, (_, i) => ahora - i * 1_000);
    expect(evaluarThrottle(intentos, ahora)).toEqual({
      bloqueado: false,
      intentosFallidos: UMBRAL_INTENTOS - 1,
    });
  });

  it("blocks the pair once the threshold is reached, for the base delay", () => {
    const intentos = Array.from({ length: UMBRAL_INTENTOS }, (_, i) => ahora - i * 1_000);
    expect(evaluarThrottle(intentos, ahora)).toEqual({
      bloqueado: true,
      intentosFallidos: UMBRAL_INTENTOS,
      esperarMs: ESPERA_BASE_MS,
    });
  });

  it("escalates exponentially with each further failure and never locks permanently", () => {
    const espera = (cantidad: number) =>
      evaluarThrottle(
        Array.from({ length: cantidad }, (_, i) => ahora - i * 1_000),
        ahora,
      );

    expect(espera(UMBRAL_INTENTOS + 1)).toEqual({
      bloqueado: true,
      intentosFallidos: UMBRAL_INTENTOS + 1,
      esperarMs: ESPERA_BASE_MS * 2,
    });
    expect(espera(UMBRAL_INTENTOS + 2)).toEqual({
      bloqueado: true,
      intentosFallidos: UMBRAL_INTENTOS + 2,
      esperarMs: ESPERA_BASE_MS * 4,
    });

    // 200 failures is an attacker, not a user: the answer is still a delay that
    // expires, capped far below any "permanent lockout" the spec forbids.
    const salvaje = espera(200);
    expect(salvaje).toEqual({
      bloqueado: true,
      intentosFallidos: 200,
      esperarMs: ESPERA_MAXIMA_MS,
    });
  });

  it("ignores attempts that already left the window", () => {
    // The threshold is met, but every attempt is older than the window: the pair
    // is free again, which is what makes the delay expire instead of accumulating.
    const viejos = Array.from(
      { length: UMBRAL_INTENTOS + 3 },
      (_, i) => ahora - VENTANA_INTENTOS_MS - 1 - i * 1_000,
    );
    expect(evaluarThrottle(viejos, ahora)).toEqual({
      bloqueado: false,
      intentosFallidos: 0,
    });
  });

  it("counts only the attempts inside the window when both kinds are present", () => {
    const mezcla = [
      ahora - 1_000,
      ahora - 2_000,
      ahora - VENTANA_INTENTOS_MS - 1,
      ahora - VENTANA_INTENTOS_MS - 2,
      ahora - VENTANA_INTENTOS_MS - 3,
      ahora - VENTANA_INTENTOS_MS - 4,
    ];
    expect(evaluarThrottle(mezcla, ahora)).toEqual({
      bloqueado: false,
      intentosFallidos: 2,
    });
  });

  it("is order-independent: timestamps need not arrive sorted", () => {
    const desordenados = [ahora - 5_000, ahora - 1_000, ahora - 3_000, ahora - 2_000, ahora];
    expect(evaluarThrottle(desordenados, ahora)).toEqual({
      bloqueado: true,
      intentosFallidos: 5,
      esperarMs: ESPERA_BASE_MS,
    });
  });

  it("lets the attempt through once the delay elapsed, even with the count over the threshold", () => {
    // BLOCKER R3-throttle-delay-not-enforced: without this comparison the pair stays
    // refused until the attempts age out of the window — a 15-minute lockout, which the
    // policy forbids and which five honest typos would trigger.
    const intentos = Array.from(
      { length: UMBRAL_INTENTOS },
      (_, i) => ahora - ESPERA_BASE_MS - 1_000 - i * 1_000,
    );
    expect(evaluarThrottle(intentos, ahora)).toEqual({
      bloqueado: false,
      intentosFallidos: UMBRAL_INTENTOS,
    });
  });

  it("reports the REMAINING wait while the delay runs out, not the whole delay", () => {
    const transcurrido = 10_000;
    const intentos = Array.from(
      { length: UMBRAL_INTENTOS },
      (_, i) => ahora - transcurrido - i * 1_000,
    );
    expect(evaluarThrottle(intentos, ahora)).toEqual({
      bloqueado: true,
      intentosFallidos: UMBRAL_INTENTOS,
      esperarMs: ESPERA_BASE_MS - transcurrido,
    });
  });
});

describe("normalizarClaveUsuario — the counter cannot be reset by typing", () => {
  it("folds case, tabs and surrounding spaces into one key", () => {
    expect(normalizarClaveUsuario("  Admin ")).toBe("admin");
    expect(normalizarClaveUsuario("ADMIN")).toBe("admin");
    expect(normalizarClaveUsuario("\tadmin\n")).toBe("admin");
  });

  it("keeps distinct usernames distinct", () => {
    expect(normalizarClaveUsuario("admin")).not.toBe(normalizarClaveUsuario("admin2"));
  });
});

describe("normalizarIp — x-forwarded-for is attacker-controlled text", () => {
  it("trusts the LAST hop, because the leftmost entries are client-supplied", () => {
    // The attacker writes everything to the left of the hop their request came from. Behind a
    // proxy that appends, the rightmost entry is the one added by the platform; behind one
    // that overwrites, there is only one entry and last == first.
    expect(normalizarIp("203.0.113.7:51234, 10.0.0.1")).toBe("10.0.0.1");
  });

  it("keeps an IPv6 address and strips its brackets", () => {
    expect(normalizarIp("[2001:db8::1]:443")).toBe("2001:db8::1");
  });

  it("preserves a bare IPv6 address instead of cutting it at the first colon", () => {
    // CRITICAL R4-002: splitting a non-bracketed address on ':' turned 2001:db8::1 into
    // "2001", so every IPv6 client in one hextet shared a throttle bucket.
    expect(normalizarIp("2001:db8::1")).toBe("2001:db8::1");
  });

  it("keeps two IPv6 clients in the same hextet apart", () => {
    expect(normalizarIp("2001:db8::1")).not.toBe(normalizarIp("2001:db8::2"));
  });

  it("still strips the port from an IPv4 address", () => {
    expect(normalizarIp("203.0.113.7:51234")).toBe("203.0.113.7");
  });

  it("falls back to a sentinel instead of inserting an unbounded value", () => {
    expect(normalizarIp(null)).toBe("desconocida");
    expect(normalizarIp("   ")).toBe("desconocida");
  });

  it("never returns more than the column can hold", () => {
    const enorme = "9".repeat(500);
    expect(normalizarIp(enorme).length).toBeLessThanOrEqual(45);
  });
});

describe("policy objects — both curves pinned (R6)", () => {
  it("pins the pair policy to the historical constants", () => {
    expect(POLITICA_PAR).toEqual({ umbral: 5, esperaBaseMs: 30_000, esperaMaximaMs: 900_000 });
    expect(POLITICA_PAR.umbral).toBe(UMBRAL_INTENTOS);
    expect(POLITICA_PAR.esperaBaseMs).toBe(ESPERA_BASE_MS);
    expect(POLITICA_PAR.esperaMaximaMs).toBe(ESPERA_MAXIMA_MS);
  });

  it("pins the username policy", () => {
    expect(POLITICA_USUARIO).toEqual({ umbral: 20, esperaBaseMs: 60_000, esperaMaximaMs: 300_000 });
  });

  it("esperaParaIntentos defaults to the pair curve and takes a policy", () => {
    expect(esperaParaIntentos(4)).toBe(0);
    expect(esperaParaIntentos(5)).toBe(30_000);
    expect(esperaParaIntentos(6)).toBe(60_000);
    expect(esperaParaIntentos(5, POLITICA_PAR)).toBe(30_000);
    expect(esperaParaIntentos(500)).toBe(900_000);

    expect(esperaParaIntentos(19, POLITICA_USUARIO)).toBe(0);
    expect(esperaParaIntentos(20, POLITICA_USUARIO)).toBe(60_000);
    expect(esperaParaIntentos(21, POLITICA_USUARIO)).toBe(120_000);
    expect(esperaParaIntentos(22, POLITICA_USUARIO)).toBe(240_000);
    expect(esperaParaIntentos(23, POLITICA_USUARIO)).toBe(300_000);
    expect(esperaParaIntentos(500, POLITICA_USUARIO)).toBe(300_000);
  });
});

describe("evaluarThrottleUsuario — the username-only ceiling", () => {
  const ahora = 1_800_000_000_000;
  const falloresHace = (cantidad: number, paso = 1_000) =>
    Array.from({ length: cantidad }, (_, i) => ahora - i * paso);

  it("allows below the ceiling", () => {
    expect(evaluarThrottleUsuario(falloresHace(19), ahora)).toEqual({
      bloqueado: false,
      intentosFallidos: 19,
    });
  });

  it("refuses at the threshold with the base delay", () => {
    expect(evaluarThrottleUsuario(falloresHace(20), ahora)).toEqual({
      bloqueado: true,
      intentosFallidos: 20,
      esperarMs: 60_000,
    });
  });

  it("doubles per extra failure and caps at five minutes", () => {
    expect(evaluarThrottleUsuario(falloresHace(21), ahora)).toMatchObject({ esperarMs: 120_000 });
    expect(evaluarThrottleUsuario(falloresHace(22), ahora)).toMatchObject({ esperarMs: 240_000 });
    expect(evaluarThrottleUsuario(falloresHace(40), ahora)).toMatchObject({ esperarMs: 300_000 });
  });

  it("expires by elapsed time since the newest failure, not by count", () => {
    const viejos = falloresHace(20).map((t) => t - 61_000);
    expect(evaluarThrottleUsuario(viejos, ahora)).toEqual({ bloqueado: false, intentosFallidos: 20 });

    const aun = falloresHace(20).map((t) => t - 30_000);
    expect(evaluarThrottleUsuario(aun, ahora)).toEqual({
      bloqueado: true,
      intentosFallidos: 20,
      esperarMs: 30_000,
    });
  });

  it("ignores failures outside the 15 minute window", () => {
    const fuera = Array.from({ length: 30 }, () => ahora - VENTANA_INTENTOS_MS - 1);
    expect(evaluarThrottleUsuario(fuera, ahora)).toEqual({ bloqueado: false, intentosFallidos: 0 });
  });

  it("evaluarThrottle with the default policy is the pair policy", () => {
    const cinco = falloresHace(5);
    expect(evaluarThrottle(cinco, ahora)).toEqual(evaluarThrottle(cinco, ahora, POLITICA_PAR));
    expect(evaluarThrottle(cinco, ahora, POLITICA_USUARIO)).toEqual({
      bloqueado: false,
      intentosFallidos: 5,
    });
  });
});

describe("normalizarClaveUsuario — non-ASCII names share one bucket (R5)", () => {
  it("keeps ASCII behavior: trim and lower-case", () => {
    expect(normalizarClaveUsuario("  Admin ")).toBe("admin");
    expect(normalizarClaveUsuario("Ana.Perez_9")).toBe("ana.perez_9");
  });

  it.each([
    ["Kelvin sign U+212A", "\u212Aevin"],
    ["dotted capital I U+0130", "adm\u0130n"],
    ["no-break space inside", "ad\u00A0min"],
    ["zero-width space inside", "ad\u200Bmin"],
    ["fullwidth letters", "\uFF41\uFF44\uFF4D\uFF49\uFF4E"],
  ])("%s lands in the constant bucket", (_nombre, entrada) => {
    expect(normalizarClaveUsuario(entrada)).toBe("~no-ascii");
  });

  it("never collapses a non-ASCII spelling onto a real ASCII account key", () => {
    expect(normalizarClaveUsuario("\u212Aevin")).not.toBe(normalizarClaveUsuario("kevin"));
    expect(normalizarClaveUsuario("adm\u0130n")).not.toBe(normalizarClaveUsuario("admin"));
  });
});
