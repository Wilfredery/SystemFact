import {
  CATALOGO_REPORTES,
  CATEGORIAS_REPORTE,
  categoriaDeReporte,
  esReporteImplementado,
  REPORTE_ID,
} from "./catalogo";
import { categoriasVisibles, ROL } from "./roles";

describe("CATEGORIAS_REPORTE (T3 / S4)", () => {
  it("puts every catalog id in exactly one category", () => {
    for (const { id } of CATALOGO_REPORTES) {
      const propietarias = CATEGORIAS_REPORTE.filter((c) => c.ids.includes(id));
      expect(propietarias).toHaveLength(1);
      expect(categoriaDeReporte(id)?.id).toBe(propietarias[0].id);
    }
    const todos = CATEGORIAS_REPORTE.flatMap((c) => c.ids);
    expect(todos).toHaveLength(CATALOGO_REPORTES.length);
  });

  it("only lists implemented reports (the 'próximamente' branches are dead code)", () => {
    for (const { id } of CATALOGO_REPORTES) {
      expect(esReporteImplementado(id)).toBe(true);
    }
  });

  it("keeps the designed grouping and a non-empty subtitle per category", () => {
    expect(CATEGORIAS_REPORTE.map((c) => c.id)).toEqual([
      "ventas-productos",
      "inventario",
      "cobros-pagos",
      "analisis",
      "fiscal",
    ]);
    for (const c of CATEGORIAS_REPORTE) {
      expect(c.etiqueta.length).toBeGreaterThan(0);
      expect(c.subtitulo.endsWith(".")).toBe(true);
    }
  });
});

describe("categoriasVisibles", () => {
  it("shows the Administrador all 14 reports in 5 categories", () => {
    const v = categoriasVisibles([ROL.ADMINISTRADOR]);
    expect(v).toHaveLength(5);
    expect(v.flatMap((c) => c.ids)).toHaveLength(14);
  });

  it("shows the Cobrador only Cobros y pagos with CxC", () => {
    const v = categoriasVisibles([ROL.COBRADOR]);
    expect(v.map((c) => c.id)).toEqual(["cobros-pagos"]);
    expect(v[0].ids).toEqual([REPORTE_ID.CXC]);
  });

  it("shows nothing to a role with no report access", () => {
    expect(categoriasVisibles([ROL.OPERADOR])).toEqual([]);
    expect(categoriasVisibles([])).toEqual([]);
  });
});
