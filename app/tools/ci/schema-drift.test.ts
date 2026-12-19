import { DRIFT_ESPERADO, clasificarDrift } from "./schema-drift";

const PRODUCTO_DEFAULTS = `-- AlterTable
ALTER TABLE "PRODUCTO" ALTER COLUMN "descripcion" DROP DEFAULT,
ALTER COLUMN "itbisVigenteDesde" DROP DEFAULT;
`;

describe("clasificarDrift (migraciones vs schema.prisma)", () => {
  it("accepts a database with no drift at all", () => {
    expect(clasificarDrift("")).toEqual({ ok: true, inesperado: [] });
    expect(clasificarDrift("-- This is an empty migration.\n")).toEqual({
      ok: true,
      inesperado: [],
    });
  });

  it("accepts exactly the documented PRODUCTO defaults", () => {
    expect(DRIFT_ESPERADO).toHaveLength(1);
    expect(clasificarDrift(PRODUCTO_DEFAULTS)).toEqual({ ok: true, inesperado: [] });
  });

  it("ignores comments and whitespace differences", () => {
    const sql = `-- AlterTable\n\n  ALTER   TABLE "PRODUCTO"\n ALTER COLUMN "descripcion" DROP DEFAULT,\n  ALTER COLUMN "itbisVigenteDesde" DROP DEFAULT ;\n`;
    expect(clasificarDrift(sql).ok).toBe(true);
  });

  it("rejects a declared-but-unmigrated index and names it", () => {
    const sql = `-- CreateIndex\nCREATE INDEX "SUSCRIPCION_empresaId_closedAt_idx" ON "SUSCRIPCION"("empresaId", "closedAt");\n`;
    const r = clasificarDrift(sql);
    expect(r.ok).toBe(false);
    expect(r.inesperado).toEqual([
      'CREATE INDEX "SUSCRIPCION_empresaId_closedAt_idx" ON "SUSCRIPCION"("empresaId", "closedAt")',
    ]);
  });

  it("reports only the unexpected statement when the known drift is also present", () => {
    const sql = `${PRODUCTO_DEFAULTS}\nALTER TABLE "CLIENTE" ADD COLUMN "x" TEXT;\n`;
    const r = clasificarDrift(sql);
    expect(r.ok).toBe(false);
    expect(r.inesperado).toEqual(['ALTER TABLE "CLIENTE" ADD COLUMN "x" TEXT']);
  });

  it("rejects a partial match of the known drift (only one of the two defaults)", () => {
    const sql = `ALTER TABLE "PRODUCTO" ALTER COLUMN "descripcion" DROP DEFAULT;\n`;
    expect(clasificarDrift(sql).ok).toBe(false);
  });
});
