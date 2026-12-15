/**
 * Tests del guardián mecánico del version bump (S3).
 *
 * Runner: `node --test` (Node 24), no Jest. El script es ESM plano y el
 * `transform`/`testMatch` de app/jest.config.js no transforma `.mjs`, así que
 * una suite Jest no puede importarlo sin tocar esa config.
 *
 * Todo lo que se prueba acá es lógica pura: globs, clasificación de rutas y la
 * decisión (¿hace falta el bump?). El shell-out a `git` no necesita un repo
 * real con historia: sólo se cubre el camino de error (base sha ilegible), que
 * corre en un directorio temporal sin git.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

import {
  EXEMPT_GLOBS,
  EXIT_USAGE,
  GUARD_FILES,
  VERSION_FILES,
  evaluateVersionBump,
  exitCodeFor,
  globToRegExp,
  isExempt,
  parseChangedPaths,
} from "./check-version-bump.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "check-version-bump.mjs");

describe("globToRegExp", () => {
  it("ancla el patrón: no acepta coincidencias parciales", () => {
    assert.equal(globToRegExp("docs/**").test("xdocs/a.ts"), false);
    assert.equal(globToRegExp("docs/**").test("docs/a.ts"), true);
  });

  it("'**/X' exime también en la raíz del repo (cero directorios)", () => {
    const md = globToRegExp("**/*.md");
    assert.equal(md.test("README.md"), true);
    assert.equal(md.test("docs/a.md"), true);
    assert.equal(md.test("app/src/deep/dir/notes.md"), true);
    assert.equal(md.test("docs/a.ts"), false);
    assert.equal(md.test("docs/a.md.bak"), false);
  });

  it("'dir/**' cubre todo lo que está debajo del directorio, no el directorio", () => {
    const docs = globToRegExp("docs/**");
    assert.equal(docs.test("docs/a.ts"), true);
    assert.equal(docs.test("docs/a/b/c.ts"), true);
    assert.equal(docs.test("docs-other/a.ts"), false);
    assert.equal(docs.test("app/docs/a.ts"), false);
  });

  it("'*' no cruza separadores de directorio", () => {
    const star = globToRegExp("*");
    assert.equal(star.test("README.md"), true);
    assert.equal(star.test("app/README.md"), false);
    const readme = globToRegExp("README*");
    assert.equal(readme.test("README.md"), true);
    assert.equal(readme.test("README"), true);
    assert.equal(readme.test("app/README.md"), false);
    assert.equal(readme.test("READMEs/x.md"), false);
  });

  it("'?' coincide con exactamente un carácter", () => {
    const q = globToRegExp("LICENSE?");
    assert.equal(q.test("LICENSE2"), true);
    assert.equal(q.test("LICENSE"), false);
    assert.equal(q.test("LICENSE22"), false);
  });

  it("escapa los metacaracteres de regex del patrón", () => {
    const dotted = globToRegExp("a.b");
    assert.equal(dotted.test("a.b"), true);
    assert.equal(dotted.test("axb"), false);
    const plus = globToRegExp("a+b");
    assert.equal(plus.test("a+b"), true);
    assert.equal(plus.test("aab"), false);
  });

  it("los estilos de test se eximen en las cuatro extensiones", () => {
    const cases = [
      { pattern: "**/*.test.ts", matches: ["a.test.ts", "app/src/deep/a.test.ts"], rejects: ["a.spec.ts", "a.test.tsx", "a.testXts"] },
      { pattern: "**/*.test.tsx", matches: ["a.test.tsx", "app/a.test.tsx"], rejects: ["a.test.ts", "a.spec.tsx"] },
      { pattern: "**/*.spec.ts", matches: ["a.spec.ts", "app/src/a.spec.ts"], rejects: ["a.test.ts", "a.spec.tsx"] },
      { pattern: "**/*.spec.tsx", matches: ["a.spec.tsx", "app/src/a.spec.tsx"], rejects: ["a.spec.ts", "a.test.tsx"] },
    ];
    for (const { pattern, matches, rejects } of cases) {
      const re = globToRegExp(pattern);
      for (const path of matches) {
        assert.equal(re.test(path), true, `${pattern} coincide con ${path}`);
      }
      for (const path of rejects) {
        assert.equal(re.test(path), false, `${pattern} no coincide con ${path}`);
      }
    }
  });
});

describe("isExempt (S3: los globs exentos de AGENTS.md)", () => {
  const exempt = [
    "README.md",
    "LICENSE",
    "LICENSE-CODE",
    "docs/19-directivas_desarrollo.md",
    "docs/deep/nested/plan.yml",
    "odd/tasks/csp-reporting-and-bump-guard.md",
    "app/CHANGELOG.md",
    "app/README.md",
    "app/src/modules/venta/domain/venta.test.ts",
    "app/src/app/(app)/page.spec.tsx",
    // app/tools/** sigue exento salvo los jueces de GUARD_FILES.
    "app/tools/scripts/seed-ncf.ts",
    // Enmienda 2026-11-19: helpers de los carriles de navegador.
    "app/e2e/utils/venta-pos.ts",
    // Enmienda 2026-12-12: artboards/designos de gentle-design (no tocan el build).
    "design/table-ux/01-quiet-zebra.html",
    "design/table-ux/design.json",
    "app/e2e-prod/session-smoke.spec.ts",
    "app/e2e-prod-demo/pos.ts",
    "app/e2e-prod-demo/fixtures.ts",
  ];

  const notExempt = [
    ".github/workflows/ci.yml",
    ".github/actions/setup-project/action.yml",
    "app/src/proxy.ts",
    "app/src/app/(app)/page.tsx",
    "app/prisma/schema.prisma",
    "app/package.json",
    // S2 (ci-gate-hardening): el guardián y su test ya no son exentos, aunque vivan en app/tools/**.
    "app/tools/scripts/check-version-bump.mjs",
    "app/tools/scripts/check-version-bump.test.mjs",
    // Run-5: jueces ejecutados desde la ref BASE; aunque vivan en app/tools/** o app/e2e/**,
    // debilitarlos exige bump (X-8b545dfdf9 / X-09f7ecc310).
    "app/tools/ci/check-conventional-commits.ts",
    "app/tools/ci/conventional-commits.ts",
    "app/e2e/assert-no-skips.mjs",
    "app/pnpm-lock.yaml",
    ".release-please-manifest.json",
    "README.not-md/x.ts",
  ];

  for (const path of exempt) {
    it(`exime ${path}`, () => {
      assert.equal(isExempt(path), true);
    });
  }

  for (const path of notExempt) {
    it(`NO exime ${path}`, () => {
      assert.equal(isExempt(path), false);
    });
  }

  it("los globs exentos son exactamente los de la spec (S3)", () => {
    assert.deepEqual(EXEMPT_GLOBS, [
      "docs/**",
      "odd/**",
      "**/*.md",
      "README*",
      "LICENSE*",
      "**/*.test.ts",
      "**/*.test.tsx",
      "**/*.spec.ts",
      "**/*.spec.tsx",
      "app/tools/**",
      "design/**",
      "app/e2e/**",
      "app/e2e-prod/**",
      "app/e2e-prod-demo/**",
    ]);
  });

  it("los archivos de versión son exactamente los tres de AGENTS.md", () => {
    assert.deepEqual(VERSION_FILES, [
      "app/package.json",
      ".release-please-manifest.json",
      "app/CHANGELOG.md",
    ]);
  });
});

describe("evaluateVersionBump (S3: la decisión)", () => {
  const BUMP = {
    pkgBase: "0.36.1",
    pkgHead: "0.36.2",
    manifestBase: "0.36.1",
    manifestHead: "0.36.2",
  };

  it("deja pasar un PR que sólo cambia rutas exentas (provable por test)", () => {
    const result = evaluateVersionBump([
      "docs/19-directivas_desarrollo.md",
      "odd/tasks/csp-reporting-and-bump-guard.md",
      "README.md",
      "app/tools/scripts/seed-ncf.ts",
      "app/src/modules/venta/domain/venta.test.ts",
    ], BUMP);
    assert.equal(result.ok, true);
    assert.deepEqual(result.releaseAffectingPaths, []);
    assert.deepEqual(result.versionFilesChanged, []);
    assert.equal(exitCodeFor(result), 0);
    assert.match(result.message, /exent/i);
    assert.equal(result.message.includes("\n"), false, "el mensaje de éxito es una sola línea");
  });

  it("exige bump cuando el PR sólo toca el guardián o su test (S2)", () => {
    const NO_BUMP = { pkgBase: "0.36.1", pkgHead: "0.36.1", manifestBase: "0.36.1", manifestHead: "0.36.1" };
    for (const path of GUARD_FILES) {
      const result = evaluateVersionBump([path], NO_BUMP);
      assert.equal(result.ok, false, path);
      assert.deepEqual(result.releaseAffectingPaths, [path]);
      assert.equal(exitCodeFor(result), 1);
      assert.equal(evaluateVersionBump([path], BUMP).ok, true, path);
    }
  });

  it("exige bump cuando el PR toca un juez ejecutado desde la BASE (run-5)", () => {
    const NO_BUMP = { pkgBase: "0.36.1", pkgHead: "0.36.1", manifestBase: "0.36.1", manifestHead: "0.36.1" };
    const judges = [
      "app/tools/ci/check-conventional-commits.ts",
      "app/tools/ci/conventional-commits.ts",
      "app/e2e/assert-no-skips.mjs",
    ];
    for (const path of judges) {
      assert.equal(isExempt(path), false, path);
      const result = evaluateVersionBump([path], NO_BUMP);
      assert.equal(result.ok, false, path);
      assert.deepEqual(result.releaseAffectingPaths, [path]);
      assert.equal(exitCodeFor(result), 1);
      assert.equal(evaluateVersionBump([path], BUMP).ok, true, path);
    }
  });

  it("deja pasar un PR sin cambios", () => {
    const result = evaluateVersionBump([], BUMP);
    assert.equal(result.ok, true);
    assert.equal(exitCodeFor(result), 0);
  });

  it("falla cuando cambia una ruta no exenta y la versión no aumentó", () => {
    const result = evaluateVersionBump(
      [
        ".github/workflows/ci.yml",
        "app/src/proxy.ts",
        "docs/plan.md",
      ],
      { ...BUMP, pkgHead: "0.36.1", manifestHead: "0.36.1" },
    );
    assert.equal(result.ok, false);
    assert.equal(exitCodeFor(result), 1);
    assert.deepEqual(result.releaseAffectingPaths, [
      ".github/workflows/ci.yml",
      "app/src/proxy.ts",
    ]);
  });

  it("el mensaje de fallo nombra cada ruta ofensora y el requisito de versión", () => {
    const result = evaluateVersionBump(
      [".github/workflows/ci.yml", "app/src/proxy.ts", "docs/plan.md"],
      { ...BUMP, pkgHead: "0.36.1", manifestHead: "0.36.1" },
    );
    assert.match(result.message, /\.github\/workflows\/ci\.yml/);
    assert.match(result.message, /app\/src\/proxy\.ts/);
    assert.equal(result.message.includes("docs/plan.md"), false, "no nombra rutas exentas");
    assert.match(result.message, /app\/package\.json/);
    assert.match(result.message, /release-please-manifest/);
  });

  it("exige que la versión AUMENTE, no que un archivo se toque (findings 1+2 del JD)", () => {
    // A one-byte whitespace edit to the CHANGELOG no longer satisfies the
    // guard: the version must strictly increase.
    const presenceOnly = evaluateVersionBump(
      ["app/src/proxy.ts", "app/CHANGELOG.md"],
      { ...BUMP, pkgHead: "0.36.1", manifestHead: "0.36.1" },
    );
    assert.equal(presenceOnly.ok, false);
    assert.equal(exitCodeFor(presenceOnly), 1);
  });

  it("falla cuando sólo cambia app/package.json y la versión NO aumentó (runtime fields)", () => {
    // A dependency/engines-only change cannot ship untagged.
    const result = evaluateVersionBump(["app/package.json"], {
      ...BUMP,
      pkgHead: "0.36.1",
      manifestHead: "0.36.1",
    });
    assert.equal(result.ok, false);
    assert.equal(exitCodeFor(result), 1);
    assert.match(result.message, /app\/package\.json/);
  });

  it("falla cuando la versión aumenta pero el manifest no coincide", () => {
    const result = evaluateVersionBump(["app/src/proxy.ts"], {
      ...BUMP,
      manifestHead: "0.99.9",
    });
    assert.equal(result.ok, false);
    assert.equal(exitCodeFor(result), 1);
    assert.match(result.message, /release-please-manifest/);
  });

  it("falla cuando la versión baja", () => {
    const result = evaluateVersionBump(["app/src/proxy.ts"], {
      ...BUMP,
      pkgHead: "0.36.0",
      manifestHead: "0.36.0",
    });
    assert.equal(result.ok, false);
    assert.equal(exitCodeFor(result), 1);
  });

  it("deja pasar el bump real: versión aumentó y manifest coincide", () => {
    const result = evaluateVersionBump(
      ["app/src/proxy.ts", "app/package.json", ".release-please-manifest.json", "app/CHANGELOG.md"],
      BUMP,
    );
    assert.equal(result.ok, true);
    assert.equal(exitCodeFor(result), 0);
    assert.deepEqual(result.versionFilesChanged, VERSION_FILES);
  });

  it("los archivos de versión solos siguen pasando cuando la versión aumentó", () => {
    const result = evaluateVersionBump(["app/CHANGELOG.md"], BUMP);
    assert.equal(result.ok, true);
    assert.equal(exitCodeFor(result), 0);
  });

  it("sin evidencia de versión no decide: pide los cuatro valores", () => {
    assert.throws(() => evaluateVersionBump(["app/src/proxy.ts"]), /version/i);
    assert.throws(() => evaluateVersionBump(["app/src/proxy.ts"], { pkgBase: "0.36.1" }), /version/i);
  });

  it("reporta cada archivo de versión tocado, no sólo el primero", () => {
    const result = evaluateVersionBump(
      ["app/package.json", ".release-please-manifest.json", "app/CHANGELOG.md", "app/src/proxy.ts"],
      BUMP,
    );
    assert.equal(result.ok, true);
    assert.deepEqual(result.versionFilesChanged, VERSION_FILES);
  });

  it("preserva el orden de las rutas tal como las entrega git", () => {
    const changed = ["app/src/b.ts", "app/src/a.ts"];
    const result = evaluateVersionBump(changed, { ...BUMP, pkgHead: "0.36.1", manifestHead: "0.36.1" });
    assert.deepEqual(result.releaseAffectingPaths, changed);
  });
});

describe("parseChangedPaths (la salida `-z` de git, probable sin repo)", () => {
  it("separa por NUL y no des-escapa ni recorta nombres reales", () => {
    // Con `--name-only -z` git separa con NUL y NO escapa comillas/backslashes:
    // un nombre con comillas llega íntegro, y SIN `.trim()` los espacios reales
    // de un nombre sobreviven (advisory del JD round 1).
    const raw = "docs/a\"b.md\0app/src/con espacio final.ts \0docs/plan.md\0";
    assert.deepEqual(parseChangedPaths(raw), ["docs/a\"b.md", "app/src/con espacio final.ts ", "docs/plan.md"]);
  });

  it("devuelve [] para una salida vacía", () => {
    assert.deepEqual(parseChangedPaths(""), []);
  });
});

describe("CLI", () => {
  const sandbox = mkdtempSync(join(tmpdir(), "version-bump-guard-"));
  after(() => {
    rmSync(sandbox, { recursive: true, force: true });
  });

  it("sale con código de uso (2) y explica el uso cuando falta el base sha", () => {
    const run = spawnSync(process.execPath, [SCRIPT], { cwd: sandbox, encoding: "utf8" });
    assert.equal(run.status, EXIT_USAGE);
    assert.match(run.stderr, /<base-ref>/);
    assert.equal(run.stdout, "");
  });

  it("sale con código de uso (2) cuando git no puede leer la base sha", () => {
    // El sandbox es un directorio temporal fuera del repo: git falla sin
    // necesidad de una historia real (ni de un repo real).
    const run = spawnSync(process.execPath, [SCRIPT, "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"], {
      cwd: sandbox,
      encoding: "utf8",
    });
    assert.equal(run.status, EXIT_USAGE);
    assert.match(run.stderr, /git/i);
  });
});
