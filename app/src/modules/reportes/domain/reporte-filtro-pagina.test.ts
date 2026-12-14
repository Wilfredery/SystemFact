/**
 * Unit — audit PR-7 S6: the reportes filter refuses a page above PAGINA_MAXIMA with the
 * stable REPORTE_VALIDACION before any query. No DB.
 */

import { PAGINA_MAXIMA } from "@/lib/paginacion";
import { REPORTE_VALIDACION, ReporteDomainError } from "./errors";
import { normalizarFiltro } from "./reporte-filtro";

describe("normalizarFiltro page ceiling (audit PR-7 S6)", () => {
  it("accepts the last allowed page", () => {
    expect(normalizarFiltro({ page: PAGINA_MAXIMA }).page).toBe(PAGINA_MAXIMA);
  });

  it("refuses the next page with REPORTE_VALIDACION on field page", () => {
    let error: unknown;
    try {
      normalizarFiltro({ page: PAGINA_MAXIMA + 1 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ReporteDomainError);
    expect((error as ReporteDomainError).code).toBe(REPORTE_VALIDACION);
    expect((error as ReporteDomainError).details).toEqual({ campo: "page" });
  });
});
