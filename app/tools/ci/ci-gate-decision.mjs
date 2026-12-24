#!/usr/bin/env node
/**
 * Decisión del job `ci-gate` (S1, odd/tasks/ci-gate-hardening.md).
 *
 * Regla: TODO job requerido debe terminar en `success`. `skipped` nunca pasa el gate,
 * salvo para `commits` y `version-bump` cuando el evento NO es `pull_request`
 * (son `if: github.event_name == 'pull_request'`), o para los jobs pesados
 * (`DOCS_ONLY_SKIPPABLE_JOBS`) en un pull_request cuyo diff es SOLO documentación
 * (`changes` job → `docs_only=true`). La protección de master exige sólo "CI gate"
 * y 0 reviews: un job requerido salteado no puede contar como verde.
 *
 * CLI: lee `NEEDS_JSON` (`toJSON(needs)`), `EVENT_NAME` y `DOCS_ONLY` ("true");
 * sale 0 si pasa, 1 si no.
 * ESM plano, sin dependencias: el job `ci-gate` lo ejecuta sin instalar nada y,
 * en pull_request, desde una copia cargada de la ref BASE (fuera del checkout
 * del PR), igual que el guardián del version bump.
 */

import { pathToFileURL } from "node:url";

/** Jobs de los que depende el gate (debe coincidir con `needs` de ci-gate en ci.yml). */
export const REQUIRED_JOBS = [
  "changes",
  "quality",
  "unit",
  "integration",
  "build",
  "commits",
  "e2e",
  "audit",
  "version-bump",
  "dependency-review",
  "secret-scan",
];

/** Jobs que sólo corren en pull_request: `skipped` es válido fuera de un PR. */
export const PR_ONLY_JOBS = ["commits", "version-bump", "dependency-review"];

/**
 * Jobs pesados que un PR docs-only (diff solo docs/markdown) puede saltear.
 * `changes`, `commits`, `version-bump` y el gate nunca se saltean.
 */
export const DOCS_ONLY_SKIPPABLE_JOBS = [
  "quality",
  "unit",
  "integration",
  "build",
  "e2e",
  "audit",
  "dependency-review",
];

/**
 * @param {unknown} needs  `toJSON(needs)`: { <job>: { result } }
 * @param {string} eventName  `github.event_name`
 * @param {boolean} docsOnly  `true` sólo si el job `changes` reportó docs-only
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function decideGate(needs, eventName, docsOnly = false) {
  const problems = [];
  if (typeof needs !== "object" || needs === null || Array.isArray(needs)) {
    return { ok: false, problems: ["needs ilegible: no es un objeto"] };
  }
  if (typeof eventName !== "string" || eventName.length === 0) {
    return { ok: false, problems: ["EVENT_NAME vacío"] };
  }

  const skipDocsOnly = eventName === "pull_request" && docsOnly === true;
  const jobs = [...new Set([...REQUIRED_JOBS, ...Object.keys(needs)])];
  for (const job of jobs) {
    const result = needs[job]?.result;
    if (result === "success") continue;
    if (
      result === "skipped" &&
      PR_ONLY_JOBS.includes(job) &&
      eventName !== "pull_request"
    ) {
      continue;
    }
    if (
      result === "skipped" &&
      skipDocsOnly &&
      DOCS_ONLY_SKIPPABLE_JOBS.includes(job)
    ) {
      continue;
    }
    problems.push(`${job}: ${typeof result === "string" && result.length > 0 ? result : "sin resultado"}`);
  }
  return { ok: problems.length === 0, problems };
}

function main(env) {
  let needs;
  try {
    needs = JSON.parse(env.NEEDS_JSON ?? "");
  } catch {
    console.error("::error::NEEDS_JSON ausente o inválido: el gate no puede decidir.");
    return 1;
  }
  const decision = decideGate(needs, env.EVENT_NAME ?? "", env.DOCS_ONLY === "true");
  if (!decision.ok) {
    console.error("::error::CI gate: jobs requeridos sin success: " + decision.problems.join(", "));
    return 1;
  }
  console.log("OK: todos los jobs requeridos terminaron en success.");
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.env));
}
