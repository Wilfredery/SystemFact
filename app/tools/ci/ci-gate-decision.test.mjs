/**
 * Tests de la decisión del `ci-gate` (S1, odd/tasks/ci-gate-hardening.md).
 * Runner: `node --test` (el script es ESM plano).
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { DOCS_ONLY_SKIPPABLE_JOBS, PR_ONLY_JOBS, REQUIRED_JOBS, decideGate } from "./ci-gate-decision.mjs";

function needs(overrides = {}) {
  const base = Object.fromEntries(REQUIRED_JOBS.map((job) => [job, { result: "success" }]));
  for (const [job, result] of Object.entries(overrides)) {
    base[job] = result === undefined ? undefined : { result };
  }
  return base;
}

describe("decideGate", () => {
  it("pasa con todos los jobs en success (pull_request)", () => {
    assert.deepEqual(decideGate(needs(), "pull_request"), { ok: true, problems: [] });
  });

  it("pasa con todos los jobs en success (push)", () => {
    assert.equal(decideGate(needs(), "push").ok, true);
  });

  for (const result of ["failure", "cancelled"]) {
    it(`falla si un job termina en ${result}`, () => {
      const decision = decideGate(needs({ unit: result }), "pull_request");
      assert.equal(decision.ok, false);
      assert.match(decision.problems.join("\n"), /unit/);
    });
  }

  for (const job of REQUIRED_JOBS.filter((j) => !PR_ONLY_JOBS.includes(j))) {
    it(`falla si ${job} se saltea (skipped) en pull_request y en push`, () => {
      assert.equal(decideGate(needs({ [job]: "skipped" }), "pull_request").ok, false);
      assert.equal(decideGate(needs({ [job]: "skipped" }), "push").ok, false);
    });
  }

  it("los jobs solo-PR son exactamente commits, version-bump y dependency-review", () => {
    assert.deepEqual([...PR_ONLY_JOBS].sort(), ["commits", "dependency-review", "version-bump"]);
  });

  for (const job of PR_ONLY_JOBS) {
    it(`falla si ${job} se saltea en pull_request`, () => {
      const decision = decideGate(needs({ [job]: "skipped" }), "pull_request");
      assert.equal(decision.ok, false);
      assert.match(decision.problems.join("\n"), new RegExp(job));
    });

    it(`acepta que ${job} se saltee en push`, () => {
      assert.equal(decideGate(needs({ [job]: "skipped" }), "push").ok, true);
    });

    it(`falla si ${job} falla en push`, () => {
      assert.equal(decideGate(needs({ [job]: "failure" }), "push").ok, false);
    });
  }

  it("falla si falta un job requerido en needs", () => {
    assert.equal(decideGate(needs({ audit: undefined }), "push").ok, false);
  });

  it("falla con un resultado desconocido o vacío", () => {
    assert.equal(decideGate(needs({ build: "weird" }), "push").ok, false);
    assert.equal(decideGate(needs({ build: "" }), "push").ok, false);
  });

  it("falla con needs ilegible o evento vacío", () => {
    assert.equal(decideGate(null, "push").ok, false);
    assert.equal(decideGate(needs(), "").ok, false);
  });

  it("un job extra en needs también debe estar en success", () => {
    assert.equal(decideGate({ ...needs(), extra: { result: "skipped" } }, "push").ok, false);
  });
});

describe("docs-only PR fast path", () => {
  it("allows skipped only for the docs-only skippable heavy jobs", () => {
    assert.deepEqual([...DOCS_ONLY_SKIPPABLE_JOBS].sort(), [
      "audit",
      "build",
      "dependency-review",
      "e2e",
      "integration",
      "quality",
      "unit",
    ]);
  });

  for (const job of DOCS_ONLY_SKIPPABLE_JOBS) {
    it(`docs-only pull_request: ${job} skipped is ok`, () => {
      assert.equal(decideGate(needs({ [job]: "skipped" }), "pull_request", true).ok, true);
    });
  }

  it("docs-only does not excuse commits, version-bump or changes skipped", () => {
    for (const job of ["commits", "version-bump", "changes"]) {
      const decision = decideGate(needs({ changes: "skipped", [job]: "skipped" }), "pull_request", true);
      assert.equal(decision.ok, false, job);
      assert.match(decision.problems.join("\n"), new RegExp(job));
    }
  });

  it("a skipped heavy job is not excused without docs-only (PR or push)", () => {
    assert.equal(decideGate(needs({ e2e: "skipped" }), "pull_request", false).ok, false);
    assert.equal(decideGate(needs({ e2e: "skipped" }), "push", true).ok, false);
    assert.equal(decideGate(needs({ e2e: "skipped" }), "workflow_dispatch", true).ok, false);
  });

  it("docs-only still fails when a heavy job actually fails", () => {
    assert.equal(decideGate(needs({ integration: "failure" }), "pull_request", true).ok, false);
  });

  it("docs-only requires the changes job itself to succeed", () => {
    assert.equal(decideGate(needs({ changes: "failure" }), "pull_request", true).ok, false);
  });
});

describe("CLI", () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), "ci-gate-decision.mjs");
  function run(env) {
    return spawnSync(process.execPath, [script], {
      env: { PATH: process.env.PATH, ...env },
      encoding: "utf8",
    });
  }

  it("sale 0 cuando todo está en success", () => {
    const result = run({ NEEDS_JSON: JSON.stringify(needs()), EVENT_NAME: "pull_request" });
    assert.equal(result.status, 0, result.stderr);
  });

  it("sale 1 y nombra el job cuando uno se saltea", () => {
    const result = run({ NEEDS_JSON: JSON.stringify(needs({ e2e: "skipped" })), EVENT_NAME: "push" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /e2e/);
  });

  it("sale 1 con NEEDS_JSON inválido o ausente", () => {
    assert.equal(run({ NEEDS_JSON: "{no", EVENT_NAME: "push" }).status, 1);
    assert.equal(run({ EVENT_NAME: "push" }).status, 1);
  });

  it("sale 0 en un PR docs-only con jobs pesados skipped", () => {
    const result = run({
      NEEDS_JSON: JSON.stringify(needs({ e2e: "skipped", build: "skipped", audit: "skipped" })),
      EVENT_NAME: "pull_request",
      DOCS_ONLY: "true",
    });
    assert.equal(result.status, 0, result.stderr);
  });

  it("sale 1 con un job pesado skipped cuando DOCS_ONLY no es true", () => {
    const result = run({
      NEEDS_JSON: JSON.stringify(needs({ e2e: "skipped" })),
      EVENT_NAME: "pull_request",
      DOCS_ONLY: "false",
    });
    assert.equal(result.status, 1);
  });
});
