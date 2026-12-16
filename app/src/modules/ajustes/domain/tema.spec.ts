import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  NOMBRE_COOKIE_TEMA,
  TEMAS,
  TOKENS_CLAROS,
  normalizarTema,
  temaDesdeCookie,
  construirCssTemaExplicito,
} from "./tema";

describe("tema — per-user dark/light preference (S2)", () => {
  it("accepts only CLARO/OSCURO and normalizes case", () => {
    expect(TEMAS).toEqual(["CLARO", "OSCURO"]);
    expect(normalizarTema("CLARO")).toBe("CLARO");
    expect(normalizarTema("oscuro")).toBe("OSCURO");
    expect(normalizarTema(" Oscuro ")).toBe("OSCURO");
  });

  it.each([null, undefined, "", "AZUL", 1, {}, "dark", "oscuro;color:red"])(
    "rejects invalid theme %p",
    (valor) => {
      expect(normalizarTema(valor)).toBeNull();
    },
  );

  it("cookie name is the stable sf-tema contract", () => {
    expect(NOMBRE_COOKIE_TEMA).toBe("sf-tema");
    expect(temaDesdeCookie("OSCURO")).toBe("OSCURO");
    expect(temaDesdeCookie("nope")).toBeNull();
    expect(temaDesdeCookie(undefined)).toBeNull();
  });

  it("explicit CLARO wins over the dark media query when the OS prefers dark", () => {
    const css = construirCssTemaExplicito("CLARO");
    expect(css).toContain(":root.tema-claro");
    // All 15 ratified light tokens are restored on the explicit selector.
    expect(css).toContain("--ink: #2B2B2B");
    expect(css).toContain("--surface: #FFFFFF");
    expect(css).toContain("--accent: #2E7D32");
    expect(css).toContain("--success-fg: #1B5E20");
  });

  it("no extra CSS is emitted for OSCURO (the .dark class already owns it) or no preference", () => {
    expect(construirCssTemaExplicito("OSCURO")).toBe("");
    expect(construirCssTemaExplicito(null)).toBe("");
  });

  it("TOKENS_CLAROS stays byte-equal to the ratified :root registry in globals.css", () => {
    const css = readFileSync(
      join(__dirname, "..", "..", "..", "app", "globals.css"),
      "utf8",
    );
    const inicio = css.indexOf(":root {");
    const apertura = css.indexOf("{", inicio);
    const cierre = css.indexOf("}", apertura);
    const bloque = css.slice(apertura + 1, cierre);
    const actuales = new Map(
      [...bloque.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [
        m[1],
        m[2].trim().toLowerCase(),
      ]),
    );
    for (const [nombre, valor] of Object.entries(TOKENS_CLAROS)) {
      expect(actuales.get(nombre)).toBe(valor.toLowerCase());
    }
  });
});
