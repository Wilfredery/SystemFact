/**
 * Environment contract and empresa guard of the production DEMO lane
 * (odd/tasks/prod-demo-lane.md S4/S5).
 *
 * Pure TypeScript on purpose (no Playwright import): the decision "is this
 * session inside the demo company?" is unit-tested without a browser in
 * `tools/config/prod-demo-guard.test.ts`.
 *
 * Messages name VARIABLES, never values: this lane logs into live production
 * and the repository is public, so a credential (or a real company's name) must
 * never reach a log line.
 */

export type DemoEnv = {
  user: string;
  password: string;
  /** The empresa name the UI must show before any write (`DEMO_EMPRESA_NAME`). */
  empresaName: string;
};

const REQUIRED = ["DEMO_USER", "DEMO_PASSWORD", "DEMO_EMPRESA_NAME"] as const;

/** Throws (so the lane FAILS, never skips) when any required variable is missing or blank. */
export function leerEntornoDemo(env: Record<string, string | undefined>): DemoEnv {
  const missing = REQUIRED.filter((name) => (env[name] ?? "").trim() === "");
  if (missing.length > 0) {
    throw new Error(
      `The production demo lane requires ${missing.join(", ")}. ` +
        "Without the demo identity and the expected empresa name it cannot prove it is writing " +
        "only into the demo company, so it FAILS instead of skipping.",
    );
  }
  return {
    user: env.DEMO_USER as string,
    password: env.DEMO_PASSWORD as string,
    empresaName: (env.DEMO_EMPRESA_NAME as string).trim(),
  };
}

function normalizar(texto: string): string {
  return texto.replace(/\s+/g, " ").trim();
}

/**
 * True when the empresa name shown in the app-shell header's dedicated
 * `empresa-nombre` element (rendered for every role on every `(app)` page,
 * tinta-y-sello S4 structural header) is EXACTLY the expected demo empresa.
 *
 * Historia: the guard used to match the concatenated text
 * `<empresa> · Sucursal <sucursal>` (startswith). The S4 identity header
 * (PR #404) replaced that middle-dot string with structural elements, so the
 * concatenated match went stale and the guard aborted the lane. The exact
 * match on the dedicated element is STRONGER than the old startsWith.
 */
export function empresaEsLaEsperada(nombreEnPantalla: string, esperada: string): boolean {
  const nombre = normalizar(esperada);
  if (nombre === "") return false;
  return normalizar(nombreEnPantalla) === nombre;
}
