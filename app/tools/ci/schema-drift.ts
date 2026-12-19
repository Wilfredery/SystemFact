/**
 * Schema drift guard — pure classification (refactor audit follow-up).
 *
 * `prisma migrate diff --script` prints the SQL that would turn the migrated
 * database into `schema.prisma`. A clean repo prints nothing. Three indexes once
 * drifted silently for ten days because nothing ran this comparison; the CI step
 * now fails on ANY statement that is not in the documented allowlist below.
 *
 * The one accepted drift: `PRODUCTO.descripcion` and `PRODUCTO.itbisVigenteDesde`
 * keep a database DEFAULT left by migration 20260902160000 (a backfill helper)
 * while `schema.prisma` declares no default. Harmless; removing it needs its own
 * reviewed migration. If you remove the DB defaults, delete this entry too.
 */

/** Normalized (comment-free, single-spaced, no trailing `;`) statements that are allowed. */
export const DRIFT_ESPERADO: readonly string[] = [
  'ALTER TABLE "PRODUCTO" ALTER COLUMN "descripcion" DROP DEFAULT, ALTER COLUMN "itbisVigenteDesde" DROP DEFAULT',
];

export interface ResultadoDrift {
  readonly ok: boolean;
  /** Statements present in the diff and absent from the allowlist. */
  readonly inesperado: string[];
}

function normalizarSentencias(sql: string): string[] {
  return sql
    .split(/\r?\n/)
    .filter((linea) => !linea.trim().startsWith("--"))
    .join(" ")
    .split(";")
    .map((sentencia) => sentencia.replace(/\s+/g, " ").replace(/\s+,/g, ",").trim())
    .filter((sentencia) => sentencia !== "");
}

export function clasificarDrift(sql: string): ResultadoDrift {
  const inesperado = normalizarSentencias(sql).filter(
    (sentencia) => !DRIFT_ESPERADO.includes(sentencia),
  );
  return { ok: inesperado.length === 0, inesperado };
}
