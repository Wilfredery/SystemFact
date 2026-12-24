/**
 * Durable invariants of the CI/CD workflows (odd/tasks/ci-cd-hardening.md, S2–S4).
 *
 * Text-level probes over `.github/workflows/*.yml` and the judge module: they pin
 * the hardening/perf decisions that are easy to silently lose in later workflow
 * edits. Runner: `node --test` (plain ESM, no dependencies), same as the gate
 * decision tests; the unit job runs both files.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import {
  DOCS_ONLY_SKIPPABLE_JOBS,
  PR_ONLY_JOBS,
  REQUIRED_JOBS,
  decideGate,
} from "./ci-gate-decision.mjs";

const WORKFLOWS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../.github/workflows");
const read = (rel) => readFileSync(join(WORKFLOWS, rel), "utf8").replace(/\r\n?/g, "\n");
const CI = read("ci.yml");
const PROD_SMOKE = read("prod-smoke.yml");
const PROD_DEMO = read("prod-demo.yml");
const SETUP = read("../actions/setup-project/action.yml");

const CACHE_SHA = "55cc8345863c7cc4c66a329aec7e433d2d1c52a9";

/** Top-level `jobs:` entries with their full block text. */
function jobBlocks(source) {
  const lines = source.split("\n");
  const blocks = new Map();
  let inJobs = false;
  let current = null;
  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    if (/^\S/.test(line)) break;
    const match = /^ {2}([A-Za-z][\w-]*):\s*$/.exec(line);
    if (match) {
      current = { name: match[1], lines: [line] };
      blocks.set(current.name, current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return new Map([...blocks].map(([name, block]) => [name, block.lines.join("\n")]));
}

describe("CI hardening invariants (S2)", () => {
  const EXPECTED = {
    e2e: 30,
    integration: 25,
    "ci-gate": 10,
    changes: 10,
    "dependency-review": 10,
    "secret-scan": 10,
  };

  for (const [file, source] of [
    ["ci.yml", CI],
    ["prod-smoke.yml", PROD_SMOKE],
    ["prod-demo.yml", PROD_DEMO],
  ]) {
    it(`${file}: every job has an explicit timeout-minutes`, () => {
      const jobs = jobBlocks(source);
      assert.ok(jobs.size > 0, `${file}: no jobs parsed`);
      for (const [name, block] of jobs) {
        const match = /^ {4}timeout-minutes: (\d+)$/m.exec(block);
        assert.ok(match, `${file}:${name} lacks timeout-minutes`);
        const expected = file === "ci.yml" ? (EXPECTED[name] ?? 15) : 15;
        assert.equal(Number(match[1]), expected, `${file}:${name} timeout`);
      }
    });

    it(`${file}: every actions/checkout has persist-credentials: false`, () => {
      const checkouts = (source.match(/uses: actions\/checkout@/g) ?? []).length;
      const persist = (source.match(/persist-credentials: false/g) ?? []).length;
      assert.ok(checkouts > 0, `${file}: no checkouts found`);
      assert.equal(persist, checkouts, `${file}: ${persist} persist vs ${checkouts} checkouts`);
    });
  }

  it("prod-smoke: issues: write stays scoped to the job, not the workflow", () => {
    const head = PROD_SMOKE.split(/\njobs:/)[0];
    assert.doesNotMatch(head, /issues:/, "workflow-level permissions must not grant issues: write");
    const job = jobBlocks(PROD_SMOKE).get("prod-smoke");
    assert.match(job, /permissions:\n {6}contents: read\n {6}issues: write/);
  });

  it("every external action is pinned to a full 40-hex commit SHA", () => {
    for (const [file, source] of [
      ["ci.yml", CI],
      ["prod-smoke.yml", PROD_SMOKE],
      ["prod-demo.yml", PROD_DEMO],
      ["actions/setup-project/action.yml", SETUP],
    ]) {
      for (const match of source.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)) {
        const ref = match[1];
        if (ref.startsWith("./")) continue;
        assert.match(ref, /^[^@]+@[0-9a-f]{40}$/, `${file}: unpinned action ${ref}`);
        assert.doesNotMatch(ref, /@v\d+/, `${file}: mutable tag ${ref}`);
      }
    }
  });
});

describe("CI performance and caches (S3)", () => {
  it("every actions/cache use is pinned to actions/cache v6.1.0", () => {
    for (const [file, source] of [
      ["ci.yml", CI],
      ["prod-smoke.yml", PROD_SMOKE],
      ["prod-demo.yml", PROD_DEMO],
    ]) {
      for (const match of source.matchAll(/uses:\s*actions\/cache@(\S+)/g)) {
        assert.equal(match[1], CACHE_SHA, `${file}: cache pin drift`);
      }
    }
  });

  it("caches Playwright browsers in e2e, prod-smoke and prod-demo", () => {
    for (const [file, source] of [
      ["ci.yml", CI],
      ["prod-smoke.yml", PROD_SMOKE],
      ["prod-demo.yml", PROD_DEMO],
    ]) {
      assert.match(source, /path: ~\/\.cache\/ms-playwright/, `${file}: missing Playwright cache path`);
      assert.match(source, /hashFiles\('app\/pnpm-lock\.yaml'\)/, `${file}: cache key must use the lockfile`);
    }
  });

  it("caches Next's build cache in the build and e2e jobs", () => {
    const build = jobBlocks(CI).get("build");
    const e2e = jobBlocks(CI).get("e2e");
    for (const [name, job] of [["build", build], ["e2e", e2e]]) {
      assert.match(job, /path: app\/\.next\/cache/, `${name}: missing .next/cache`);
    }
  });

  it("heavy jobs skip only through the changes job and its docs_only output", () => {
    const jobs = jobBlocks(CI);
    for (const name of DOCS_ONLY_SKIPPABLE_JOBS) {
      const job = jobs.get(name);
      assert.ok(job, `job ${name} missing from ci.yml`);
      assert.match(job, /needs: changes/, `${name}: must need changes`);
      assert.match(job, /needs\.changes\.outputs\.docs_only != 'true'/, `${name}: must gate on docs_only`);
    }
    for (const name of ["changes", "commits", "version-bump", "ci-gate"]) {
      const job = jobs.get(name);
      assert.ok(job, `job ${name} missing from ci.yml`);
      assert.doesNotMatch(job, /docs_only != 'true'/, `${name}: must never be docs-only skipped`);
    }
  });
});

describe("CI gate decision wiring (S3–S4)", () => {
  it("the judge requires changes and dependency-review alongside the heavy jobs", () => {
    assert.ok(REQUIRED_JOBS.includes("changes"));
    assert.ok(REQUIRED_JOBS.includes("dependency-review"));
    assert.deepEqual([...PR_ONLY_JOBS].sort(), ["commits", "dependency-review", "version-bump"]);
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

  it("docs-only skip applies to pull_request only", () => {
    const needs = Object.fromEntries(REQUIRED_JOBS.map((job) => [job, { result: "success" }]));
    needs.e2e = { result: "skipped" };
    assert.equal(decideGate(needs, "pull_request", true).ok, true);
    assert.equal(decideGate(needs, "pull_request", false).ok, false);
    assert.equal(decideGate(needs, "push", true).ok, false);
  });

  it("ci-gate passes DOCS_ONLY from the changes job output", () => {
    assert.match(CI, /DOCS_ONLY: \$\{\{ needs\.changes\.outputs\.docs_only \}\}/);
    assert.match(CI, /needs: \[changes, quality, unit, integration, build, commits, e2e, audit, version-bump, dependency-review, secret-scan\]/);
  });

  it("dependency-review is PR-only, docs-skipped and high-severity gated", () => {
    const job = jobBlocks(CI).get("dependency-review");
    assert.match(job, /github\.event_name == 'pull_request'/);
    assert.match(job, /needs\.changes\.outputs\.docs_only != 'true'/);
    assert.match(job, /fail-on-severity: high/);
    assert.match(job, /actions\/dependency-review-action@[0-9a-f]{40}/);
  });
});
