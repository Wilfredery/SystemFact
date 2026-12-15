/**
 * Unit — audit PR-7 S6: `page` has a ceiling (PAGINA_MAXIMA) at every list transport schema
 * of the touched modules, so a huge page cannot become a deep OFFSET scan. No DB.
 */

import { PAGINA_MAXIMA } from "./paginacion";
import { zConsultarAuditoriaInput } from "@/modules/auditoria/http/validations";
import { zListarCategoriasQuery } from "@/modules/categoria/http/validations";
import { zListarVentasQuery } from "@/modules/venta/http/validations";
import { zListarComprasQuery } from "@/modules/compra/http/validations";
import { zListarInventarioQuery } from "@/modules/inventario/http/validations";
import { zListarProveedoresQuery } from "@/modules/proveedor/http/validations";
import { zConsultarSaldoCxcInput } from "@/modules/cobros/http/validations";
import { zListarProductosQuery, zConsultarProductosQuery } from "@/modules/producto/http/validations";
import { zReporteFiltroInput } from "@/modules/reportes/http/validations";

describe("PAGINA_MAXIMA", () => {
  it("is a sane integer ceiling", () => {
    expect(Number.isInteger(PAGINA_MAXIMA)).toBe(true);
    expect(PAGINA_MAXIMA).toBeGreaterThanOrEqual(100);
    expect(PAGINA_MAXIMA).toBeLessThanOrEqual(10_000);
  });
});

describe.each([
  ["auditoria", zConsultarAuditoriaInput],
  ["categoria", zListarCategoriasQuery],
  ["venta listar", zListarVentasQuery],
  ["compra listar", zListarComprasQuery],
  ["inventario listar", zListarInventarioQuery],
  ["proveedor listar", zListarProveedoresQuery],
  ["cobros saldo CxC", zConsultarSaldoCxcInput],
  ["producto listar", zListarProductosQuery],
  ["producto consultar", zConsultarProductosQuery],
  ["reportes", zReporteFiltroInput],
])("%s transport schema", (_nombre, esquema) => {
  it("accepts the last allowed page", () => {
    expect(esquema.safeParse({ page: PAGINA_MAXIMA }).success).toBe(true);
    expect(esquema.safeParse({ page: 1 }).success).toBe(true);
  });

  it("rejects a page above the ceiling", () => {
    expect(esquema.safeParse({ page: PAGINA_MAXIMA + 1 }).success).toBe(false);
    expect(esquema.safeParse({ page: 99_999_999 }).success).toBe(false);
  });
});
