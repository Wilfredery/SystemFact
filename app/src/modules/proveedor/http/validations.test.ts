/**
 * HTTP transport unit tests — the proveedor Zod listing schema (no DB).
 * Pins the page ceiling (PAGINA_MAXIMA) and the pre-existing pagination defaults.
 */

import { PAGINA_MAXIMA } from "@/lib/paginacion";
import { zListarProveedoresQuery } from "./validations";

describe("zListarProveedoresQuery — page ceiling (PAGINA_MAXIMA)", () => {
  it("accepts page 1 and PAGINA_MAXIMA", () => {
    expect(zListarProveedoresQuery.safeParse({ page: 1 }).success).toBe(true);
    expect(zListarProveedoresQuery.safeParse({ page: PAGINA_MAXIMA }).success).toBe(true);
  });

  it("rejects a page above PAGINA_MAXIMA", () => {
    expect(zListarProveedoresQuery.safeParse({ page: PAGINA_MAXIMA + 1 }).success).toBe(false);
    expect(zListarProveedoresQuery.safeParse({ page: 99_999_999 }).success).toBe(false);
  });

  it("preserves the previous defaults and limit ceiling", () => {
    const r = zListarProveedoresQuery.safeParse({});
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.page).toBe(1);
      expect(r.data.limit).toBe(25);
      expect(r.data.incluirInactivos).toBe(false);
    }
    expect(zListarProveedoresQuery.safeParse({ limit: 101 }).success).toBe(false);
  });
});
