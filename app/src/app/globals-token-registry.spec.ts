/**
 * Locks the ONLY ratified token registry (ui-identity-arc JD-B-001, CRITICAL):
 * the semantic variables in globals.css must stay byte-equal to the ratified
 * values, the S3 per-zone hooks must default to transparent (no-op), and the
 * serif token must map to the bundled next/font variable. A design artboard or
 * refactor that re-tunes these values fails here instead of forking the palette
 * (whose dark AA pairs were calibrated for exactly these values).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const RATIFICADO_LIGHT: ReadonlyArray<readonly [string, string]> = [
  ["--ink", "#2b2b2b"],
  ["--ink-muted", "#666666"],
  ["--surface", "#ffffff"],
  ["--surface-muted", "#f2f2f2"],
  ["--surface-raised", "#e8e8e8"],
  ["--line", "#e0e0e0"],
  ["--accent", "#2e7d32"],
  ["--accent-fg", "#ffffff"],
  ["--warn", "#856404"],
  ["--warn-bg", "#fff3cd"],
  ["--link", "#0066cc"],
  ["--danger", "#8b0000"],
  ["--danger-fg", "#ffffff"],
  ["--success-bg", "#e8f5e9"],
  ["--success-fg", "#1b5e20"],
];

const RATIFICADO_DARK: ReadonlyArray<readonly [string, string]> = [
  ["--ink", "#e8e8e8"],
  ["--ink-muted", "#a3a3a3"],
  ["--surface", "#1a1a1a"],
  ["--surface-muted", "#242424"],
  ["--surface-raised", "#2e2e2e"],
  ["--line", "#3d3d3d"],
  ["--accent", "#66bb6a"],
  ["--accent-fg", "#1a1a1a"],
  ["--warn", "#ffd54f"],
  ["--warn-bg", "#3a3020"],
  ["--link", "#7fb8ff"],
  ["--danger", "#ff6e6e"],
  ["--danger-fg", "#1a1a1a"],
  ["--success-bg", "#17331d"],
  ["--success-fg", "#a5d6a7"],
];

/** Extracts `--name: value;` pairs from a CSS block. */
function extraerVariables(bloque: string): Map<string, string> {
  return new Map(
    [...bloque.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [
      m[1],
      m[2].trim().toLowerCase(),
    ]),
  );
}

function leerBloque(css: string, marca: string): string {
  const inicio = css.indexOf(marca);
  if (inicio === -1) throw new Error(`Block marker not found in globals.css: ${marca}`);
  const apertura = css.indexOf("{", inicio);
  let profundidad = 0;
  for (let i = apertura; i < css.length; i++) {
    if (css[i] === "{") profundidad++;
    if (css[i] === "}") {
      profundidad--;
      if (profundidad === 0) return css.slice(apertura + 1, i);
    }
  }
  throw new Error(`Unterminated block after ${marca}`);
}

const css = readFileSync(join(__dirname, "globals.css"), "utf8");

describe("globals.css ratified token registry (JD-B-001 lock)", () => {
  it("the :root light registry keeps the 15 ratified values byte-equal", () => {
    const actuales = extraerVariables(leerBloque(css, ":root {"));
    for (const [nombre, valor] of RATIFICADO_LIGHT) {
      expect(actuales.get(nombre)).toBe(valor);
    }
  });

  it("the .dark class registry keeps the 15 ratified dark values byte-equal", () => {
    const actuales = extraerVariables(leerBloque(css, ".dark {"));
    for (const [nombre, valor] of RATIFICADO_DARK) {
      expect(actuales.get(nombre)).toBe(valor);
    }
  });

  it("the prefers-color-scheme dark registry matches the .dark hook (the two triggers never disagree)", () => {
    const media = extraerVariables(leerBloque(css, "@media (prefers-color-scheme: dark)"));
    const clase = extraerVariables(leerBloque(css, ".dark {"));
    expect([...media.entries()]).toEqual([...clase.entries()]);
  });

  it("the S3 per-zone override hooks default to transparent (visual no-op)", () => {
    const actuales = extraerVariables(leerBloque(css, ":root {"));
    expect(actuales.get("--zone-header")).toBe("transparent");
    expect(actuales.get("--zone-body")).toBe("transparent");
    expect(actuales.get("--zone-sidebar")).toBe("transparent");
  });

  it("the serif token maps to the bundled next/font variable", () => {
    expect(css).toContain("--font-serif: var(--font-source-serif)");
  });
});
