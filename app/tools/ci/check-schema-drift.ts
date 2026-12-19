/**
 * Schema drift guard — CLI for CI and local use.
 *
 * Usage (needs DATABASE_URL and DIRECT_URL pointing at a database that already
 * ran `prisma migrate deploy`):
 *   pnpm check:schema-drift
 *
 * Exit codes: 0 = no unexpected drift, 1 = unexpected drift (statements printed),
 * 2 = the diff itself could not run.
 */

import { spawnSync } from "node:child_process";

import { clasificarDrift } from "./schema-drift";

const resultado = spawnSync(
  "pnpm",
  [
    "exec",
    "prisma",
    "migrate",
    "diff",
    "--from-config-datasource",
    "--to-schema=prisma/schema.prisma",
    "--script",
  ],
  { encoding: "utf8", shell: process.platform === "win32" },
);

if (resultado.status !== 0) {
  console.error("check-schema-drift: `prisma migrate diff` failed to run.");
  console.error(resultado.stderr);
  process.exit(2);
}

const { ok, inesperado } = clasificarDrift(resultado.stdout);
if (ok) {
  console.log("check-schema-drift: OK (only the documented PRODUCTO defaults, if any).");
  process.exit(0);
}

console.error(
  "check-schema-drift: schema.prisma and the migrations disagree. Add a migration (own commit) for:",
);
for (const sentencia of inesperado) console.error(`  - ${sentencia}`);
process.exit(1);
