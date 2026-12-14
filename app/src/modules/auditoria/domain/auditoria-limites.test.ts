/**
 * Unit — audit PR-7 S6: the auditoria filter caps `page` (PAGINA_MAXIMA) and the free-text
 * term (100 characters), both with the module's stable AUDITORIA_VALIDACION. No DB.
 */

import { PAGINA_MAXIMA } from "@/lib/paginacion";
import { normalizarFiltro } from "./auditoria";
import { AUDITORIA_VALIDACION, AuditoriaDomainError } from "./errors";

function codigoDe(fn: () => unknown): { code: string; campo: unknown } | null {
  try {
    fn();
    return null;
  } catch (e) {
    if (e instanceof AuditoriaDomainError) return { code: e.code, campo: e.details?.campo };
    throw e;
  }
}

describe("normalizarFiltro limits (audit PR-7 S6)", () => {
  it("accepts the last allowed page and refuses the next one", () => {
    expect(normalizarFiltro({ page: PAGINA_MAXIMA }).page).toBe(PAGINA_MAXIMA);
    expect(codigoDe(() => normalizarFiltro({ page: PAGINA_MAXIMA + 1 }))).toEqual({
      code: AUDITORIA_VALIDACION,
      campo: "page",
    });
  });

  it("accepts a 100-character term and refuses 101", () => {
    expect(normalizarFiltro({ texto: "a".repeat(100) }).texto).toBe("a".repeat(100));
    expect(codigoDe(() => normalizarFiltro({ texto: "a".repeat(101) }))).toEqual({
      code: AUDITORIA_VALIDACION,
      campo: "texto",
    });
  });

  it("measures the term after trimming", () => {
    expect(normalizarFiltro({ texto: `  ${"a".repeat(100)}  ` }).texto).toBe("a".repeat(100));
  });

  it("keeps ordinary input untouched", () => {
    const f = normalizarFiltro({ texto: "venta", page: 3 });
    expect(f).toMatchObject({ texto: "venta", page: 3, pageSize: 25 });
  });
});
