/**
 * @jest-environment jsdom
 *
 * Reportes — tinta y sello identity (odd/tasks/ui-identity-arc.md S4, T4 PR #4;
 * design/ui-identity/03-tinta-sello.html).
 *
 * The report family contract:
 *   • restrained panel hierarchy by section role (no identical `rounded-lg p-5`
 *     clones): result table panels, fiscal summary panels and DGII export cards
 *     take distinct surface tones on `border-line`, and KPI tiles step up to the
 *     inner `bg-surface` against a muted result panel;
 *   • every monetary/numeric figure uses tabular numerals;
 *   • middle-dot joins are swept into structural separations;
 *   • pagination links carry plain labels (no appended arrows);
 *   • the page renders its sans h1 "Reportes" and keeps the fluid full-width
 *     invariant (no max-width cap).
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import "@testing-library/jest-dom";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { PanelRentabilidad } from "../rentabilidad-panel";
import { PanelFinanciero } from "../financiero-panel";
import { PanelOperativo } from "../operacional-panel";
import { PanelResumenITBIS, PanelCasillasIT1, PanelDgiiTxt } from "../fiscal-panel";
import { ReportSelector } from "../report-selector";
import type { Pagina } from "../../domain/reporte-resultado";
import type { RentabilidadFila } from "../../domain/margen";
import type { ComparativaFila, CxpFila } from "../../domain/financiero";
import type { CxcAgingFila } from "../../domain/aging";
import type {
  EstadoFacturaCelda,
  InventarioValorizadoFila,
  ProductoVendidoFila,
  VentasPeriodoFila,
} from "../../domain/operacional";
import { construirResumenITBIS, construirCasillasIT1 } from "../../domain/fiscal";
import type { ResumenITBIS } from "../../domain/fiscal";
import type { SeleccionReporte } from "../url";
import { REPORTE_ID } from "../../domain/catalogo";

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { readonly href?: string; readonly children?: ReactNode }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require("react");
    return React.createElement("a", { href: href ?? "#", ...rest }, children);
  },
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

afterEach(cleanup);

const sel = (reporte: SeleccionReporte["reporte"]): SeleccionReporte => ({
  reporte,
  filtro: {},
});

function pagina<T>(
  filas: readonly T[],
  resumen: Readonly<Record<string, string>>,
  over: Partial<Pagina<T>> = {},
): Pagina<T> {
  return {
    filas,
    total: filas.length,
    page: 1,
    pageSize: 25,
    totalPages: 1,
    resumen,
    ...over,
  };
}

const FILA_RENTABILIDAD: RentabilidadFila = {
  productoId: 7,
  nombre: "Arroz",
  precioCosto: "60.00",
  precioSalida: "92.00",
  unidadesVendidas: "50.000",
  unidadesCompradas: "50.000",
  ventas: "4600.00",
  costo: "3000.00",
  inversion: "2600.00",
  capital: "300.00",
  margen: "1600.00",
  margenPorciento: "34.78",
};

function paginaRentabilidad(over: Partial<Pagina<RentabilidadFila>> = {}): Pagina<RentabilidadFila> {
  return pagina(
    [FILA_RENTABILIDAD],
    {
      productos: "1",
      unidadesVendidas: "50.000",
      unidadesCompradas: "50.000",
      ventas: "4600.00",
      costo: "3000.00",
      inversion: "2600.00",
      capital: "300.00",
      margen: "1600.00",
      margenPorciento: "34.78",
    },
    over,
  );
}

const FILA_COMPARATIVA: ComparativaFila = { fechaSD: "2026-07-15", monto: "2200.00" };
function paginaComparativa(): Pagina<ComparativaFila> {
  return pagina([FILA_COMPARATIVA], {
    montoActual: "4500.00",
    montoAnterior: "3900.00",
    variacionMonto: "600.00",
    variacionPorciento: "15.38",
  });
}

const RESUMEN_ITBIS: ResumenITBIS = construirResumenITBIS({
  itbisVentas: "1800.00",
  baseGravadaVentas: "10000.00",
  itbisComprasFacturado: "700.00",
  itbisComprasAdelantar: "650.00",
  itbisRetenidoCompras: "120.00",
  isrRetenidoCompras: "300.00",
});

const CASILLAS_IT1 = construirCasillasIT1(RESUMEN_ITBIS);

const TONO_RE = /\bbg-surface(?:-(?:muted|raised))?\b/;
function tonoDe(elemento: Element | null): string {
  const clase = elemento?.getAttribute("class") ?? "";
  return TONO_RE.exec(clase)?.[0] ?? "";
}

describe("Reportes — panel hierarchy by section role (S4, T4 PR #4)", () => {
  it("uses rounded-md panels with distinct surface tones instead of identical rounded-lg clones", () => {
    const { container: rentab } = render(
      <PanelRentabilidad pagina={paginaRentabilidad()} seleccion={sel(REPORTE_ID.RENTABILIDAD)} />,
    );
    const panelRentab = rentab.querySelector('section[aria-label="Rentabilidad por producto"]');
    expect(panelRentab?.className).toContain("rounded-md");
    expect(panelRentab?.className).toContain("border-line");
    expect(panelRentab?.className).not.toContain("rounded-lg");
    expect(panelRentab?.className).toContain("bg-surface-muted");

    cleanup();
    const { container: itbis } = render(
      <PanelResumenITBIS resumen={RESUMEN_ITBIS} seleccion={sel(REPORTE_ID.ITBIS)} />,
    );
    const panelItbis = itbis.querySelector('section[aria-label="Resumen ITBIS"]');
    expect(panelItbis?.className).toContain("rounded-md");
    expect(panelItbis?.className).toContain("border-line");
    expect(panelItbis?.className).not.toContain("rounded-lg");
    expect(panelItbis?.className).toContain("bg-surface-raised");

    cleanup();
    const { container: it1 } = render(
      <PanelCasillasIT1 casillas={CASILLAS_IT1} seleccion={sel(REPORTE_ID.IT1)} />,
    );
    const panelIt1 = it1.querySelector('section[aria-label="IT-1 casillas"]');
    expect(panelIt1?.className).toContain("rounded-md");
    expect(panelIt1?.className).not.toContain("rounded-lg");
    expect(panelIt1?.className).toContain("bg-surface-raised");

    cleanup();
    const { container: dgii } = render(
      <PanelDgiiTxt reporte={REPORTE_ID.DGII_607} seleccion={sel(REPORTE_ID.DGII_607)} />,
    );
    const panelDgii = dgii.querySelector('section[aria-label="Formato 607 — Ventas e ingresos"]');
    expect(panelDgii?.className).toContain("rounded-md");
    expect(panelDgii?.className).toContain("border-line");
    expect(panelDgii?.className).not.toContain("rounded-lg");
    expect(panelDgii?.className).toContain("bg-surface");

    const tonos = new Set([
      tonoDe(panelRentab),
      tonoDe(panelItbis),
      tonoDe(panelDgii),
    ]);
    expect(tonos.size).toBe(3);
  });

  it("operational and financial result panels share the muted result role and no rounded-lg clone", () => {
    const { container: op } = render(
      <PanelOperativo
        reporte="ventas"
        pagina={pagina<VentasPeriodoFila>(
          [{ fechaSD: "2026-07-15", neto: "1234.50", operaciones: 3 }],
          { totalNeto: "1234.50", totalOperaciones: "3" },
        )}
        seleccion={sel(REPORTE_ID.VENTAS)}
      />,
    );
    const panelOp = op.querySelector('section[aria-label="Ventas por período"]');
    expect(panelOp?.className).toContain("rounded-md");
    expect(panelOp?.className).toContain("bg-surface-muted");
    expect(panelOp?.className).not.toContain("rounded-lg");

    cleanup();
    const { container: fin } = render(
      <PanelFinanciero
        reporte="comparativa"
        pagina={paginaComparativa()}
        seleccion={sel(REPORTE_ID.COMPARATIVA)}
      />,
    );
    const panelFin = fin.querySelector('section[aria-label="Analítico comparativo"]');
    expect(panelFin?.className).toContain("rounded-md");
    expect(panelFin?.className).toContain("bg-surface-muted");
    expect(panelFin?.className).not.toContain("rounded-lg");
  });

  it("nested KPI tiles step up to the inner surface on rounded-md with no shadow", () => {
    render(<PanelRentabilidad pagina={paginaRentabilidad()} seleccion={sel(REPORTE_ID.RENTABILIDAD)} />);
    const tile = screen.getByTestId("r07a-kpi-inversion").parentElement;
    expect(tile?.className).toContain("rounded-md");
    expect(tile?.className).toContain("bg-surface");
    expect(tile?.className).toContain("border-line");
    expect(tile?.className).not.toContain("shadow");
  });

  it("sweeps rounded-lg panel clones and raw hex out of the reportes UI sources", () => {
    const RAIZ = path.join(__dirname, "..");
    const archivos = [
      "fiscal-panel.tsx",
      "financiero-panel.tsx",
      "operacional-panel.tsx",
      "rentabilidad-panel.tsx",
      "report-selector.tsx",
    ];
    const ofensas = archivos.flatMap((archivo) => {
      const fuente = readFileSync(path.join(RAIZ, archivo), "utf8");
      const clones = fuente.match(/rounded-lg border border-line bg-surface p-5/g) ?? [];
      const hex = fuente.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
      return [...clones, ...hex].map((c) => `${archivo}: ${c}`);
    });
    expect(ofensas).toEqual([]);
  });
});

describe("Reportes — tabular numerals on every figure (S4, T4 PR #4)", () => {
  it("fiscal summary amounts render in tabular numerals", () => {
    render(<PanelResumenITBIS resumen={RESUMEN_ITBIS} seleccion={sel(REPORTE_ID.ITBIS)} />);
    const monto = screen.getByText("RD$ 1,800.00");
    expect(monto.className).toContain("tabular-nums");
  });

  it("rentabilidad KPI values render in tabular numerals", () => {
    render(<PanelRentabilidad pagina={paginaRentabilidad()} seleccion={sel(REPORTE_ID.RENTABILIDAD)} />);
    expect(screen.getByTestId("r07a-kpi-inversion").className).toContain("tabular-nums");
    expect(screen.getByTestId("r07a-kpi-capital").className).toContain("tabular-nums");
  });

  it("comparativa KPI values and summary figures render in tabular numerals", () => {
    render(
      <PanelFinanciero
        reporte="comparativa"
        pagina={paginaComparativa()}
        seleccion={sel(REPORTE_ID.COMPARATIVA)}
      />,
    );
    expect(screen.getByTestId("r07b-kpi-actual").className).toContain("tabular-nums");
    expect(screen.getByTestId("r07b-kpi-variacion-pct").className).toContain("tabular-nums");
  });

  it("operational summary figures and CxC totals render in tabular numerals", () => {
    const { container: op } = render(
      <PanelOperativo
        reporte="ventas"
        pagina={pagina<VentasPeriodoFila>(
          [{ fechaSD: "2026-07-15", neto: "1234.50", operaciones: 3 }],
          { totalNeto: "1234.50", totalOperaciones: "3" },
        )}
        seleccion={sel(REPORTE_ID.VENTAS)}
      />,
    );
    const panelOp = op.querySelector('section[aria-label="Ventas por período"]');
    const cifras = [...(panelOp?.querySelectorAll("p, span") ?? [])].filter((el) =>
      /RD\$|operaciones/.test(el.textContent ?? ""),
    );
    expect(cifras.length).toBeGreaterThan(0);
    for (const cifra of cifras) {
      expect(cifra.className).toContain("tabular-nums");
    }

    cleanup();
    const filaCxc: CxcAgingFila = {
      facturaId: 1,
      clienteId: 2,
      saldoPendiente: "100.00",
      vencimiento: "2026-07-10",
      diasVencido: 5,
      bucket: "VENCIDO_1_30",
    };
    render(
      <PanelFinanciero
        reporte="cxc"
        pagina={pagina<CxcAgingFila>([filaCxc], {
          saldoTotal: "100.00",
          AL_DIA: "0.00",
          VENCIDO_1_30: "100.00",
          VENCIDO_31_60: "0.00",
          MAYOR_60: "0.00",
        })}
        seleccion={sel(REPORTE_ID.CXC)}
      />,
    );
    expect(screen.getByText(/Total CxC:/).className).toContain("tabular-nums");
  });
});

describe("Reportes — middle dots swept into structural separations (S4, T4 PR #4)", () => {
  it("leaves no middle dot in any reportes UI source", () => {
    const RAIZ = path.join(__dirname, "..");
    const archivos = [
      "dashboard-kpis.tsx",
      "fiscal-panel.tsx",
      "financiero-panel.tsx",
      "operacional-panel.tsx",
      "rentabilidad-panel.tsx",
      "report-selector.tsx",
    ];
    const ofensas = archivos.filter((archivo) =>
      readFileSync(path.join(RAIZ, archivo), "utf8").includes("·"),
    );
    expect(ofensas).toEqual([]);
  });

  it("operational summaries use dotted figure separators instead of middle-dot joins", () => {
    const variantes = [
      <PanelOperativo
        key="ventas"
        reporte="ventas"
        pagina={pagina<VentasPeriodoFila>(
          [{ fechaSD: "2026-07-15", neto: "1234.50", operaciones: 3 }],
          { totalNeto: "1234.50", totalOperaciones: "3" },
        )}
        seleccion={sel(REPORTE_ID.VENTAS)}
      />,
      <PanelOperativo
        key="productos"
        reporte="productos"
        pagina={pagina<ProductoVendidoFila>(
          [{ productoId: 1, nombre: "Arroz", unidades: "2.500", monto: "100.00" }],
          { totalUnidades: "2.500", totalMonto: "100.00" },
        )}
        seleccion={sel(REPORTE_ID.PRODUCTOS)}
      />,
      <PanelOperativo
        key="inventario"
        reporte="inventario"
        pagina={pagina<InventarioValorizadoFila>(
          [
            {
              inventarioId: 1,
              sucursalId: 1,
              sucursalNombre: "Central",
              productoId: 1,
              productoNombre: "Arroz",
              cantidad: "5.000",
              costoPromedio: "10.00",
              valor: "50.00",
              stockMinimo: 2,
              estadoStock: "NORMAL",
            },
          ],
          { valor: "50.00", unidades: "5.000", bajoStock: "1", agotados: "0" },
        )}
        seleccion={sel(REPORTE_ID.INVENTARIO)}
      />,
      <PanelOperativo
        key="facturas"
        reporte="facturas"
        pagina={pagina<EstadoFacturaCelda>(
          [
            {
              estado: "VIGENTE",
              tipoNcf: "B01",
              facturas: 2,
              monto: "200.00",
              pendientes: 1,
              parciales: 1,
              pagadas: 0,
            },
          ],
          {
            totalFacturas: "2",
            totalMonto: "200.00",
            pendientes: "1",
            parciales: "1",
            pagadas: "0",
          },
        )}
        seleccion={sel(REPORTE_ID.FACTURAS)}
      />,
    ];
    for (const variante of variantes) {
      const { container } = render(variante);
      const panel = container.querySelector("section");
      expect(panel?.textContent ?? "").not.toContain("·");
      expect(panel?.querySelectorAll('[class*="border-l"]').length).toBeGreaterThan(0);
      expect(panel?.querySelectorAll('[class*="border-dotted"]').length).toBeGreaterThan(0);
      cleanup();
    }
  });

  it("financial and rentabilidad pagination summaries carry no middle dot", () => {
    const filaCxp: CxpFila = {
      compraId: 1,
      proveedorId: 2,
      proveedorNombre: "Proveedor",
      sucursalId: 1,
      sucursalNombre: "Central",
      fechaSD: "2026-07-01",
      estado: "RECIBIDA",
      total: "500.00",
      pagado: "200.00",
      saldoPendiente: "300.00",
    };
    const { container: fin } = render(
      <PanelFinanciero
        reporte="cxp"
        pagina={pagina<CxpFila>([filaCxp], { saldoTotal: "300.00", comprasAbiertas: "1" }, {
          page: 2,
          total: 40,
          totalPages: 3,
        })}
        seleccion={sel(REPORTE_ID.CXP)}
      />,
    );
    expect(fin.textContent ?? "").not.toContain("·");

    cleanup();
    const { container: rentab } = render(
      <PanelRentabilidad
        pagina={paginaRentabilidad({ page: 2, total: 40, totalPages: 3 })}
        seleccion={sel(REPORTE_ID.RENTABILIDAD)}
      />,
    );
    expect(rentab.textContent ?? "").not.toContain("·");
  });

  it("selector labels separate family and report structurally", () => {
    const { container } = render(
      <ReportSelector seleccionInicial={sel(REPORTE_ID.VENTAS)} rolesUsuario={["Administrador"]} />,
    );
    expect(container.textContent ?? "").not.toContain("·");
    expect(container.textContent ?? "").toContain("Operacionales");
    expect(container.textContent ?? "").toContain("Ventas por período");
  });
});

describe("Reportes — arrows swept and page h1 (S4, T4 PR #4)", () => {
  it("pagination links use plain labels with no appended arrows", () => {
    const { container: op } = render(
      <PanelOperativo
        reporte="ventas"
        pagina={pagina<VentasPeriodoFila>(
          [{ fechaSD: "2026-07-15", neto: "1234.50", operaciones: 3 }],
          { totalNeto: "1234.50", totalOperaciones: "3" },
          { page: 2, total: 50, totalPages: 3 },
        )}
        seleccion={sel(REPORTE_ID.VENTAS)}
      />,
    );
    expect(screen.getByRole("link", { name: "Anterior" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Siguiente" })).toBeInTheDocument();
    expect(op.textContent ?? "").not.toMatch(/[←→]/);

    cleanup();
    render(
      <PanelFinanciero
        reporte="comparativa"
        pagina={paginaComparativa()}
        seleccion={sel(REPORTE_ID.COMPARATIVA)}
      />,
    );
    // Comparativa has no pagination footer; the arrow sweep is pinned at source too.
    expect(document.body.textContent ?? "").not.toMatch(/[←→]/);

    cleanup();
    render(
      <PanelRentabilidad
        pagina={paginaRentabilidad({ page: 2, total: 40, totalPages: 3 })}
        seleccion={sel(REPORTE_ID.RENTABILIDAD)}
      />,
    );
    expect(screen.getByRole("link", { name: "Anterior" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Siguiente" })).toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toMatch(/[←→]/);
  });

  it("sweeps all arrow characters out of the reportes UI sources", () => {
    const RAIZ = path.join(__dirname, "..");
    const archivos = [
      "fiscal-panel.tsx",
      "financiero-panel.tsx",
      "operacional-panel.tsx",
      "rentabilidad-panel.tsx",
      "report-selector.tsx",
    ];
    const ofensas = archivos.filter((archivo) =>
      /[←→]/.test(readFileSync(path.join(RAIZ, archivo), "utf8")),
    );
    expect(ofensas).toEqual([]);
  });

  it("the /reportes page renders its sans h1 and keeps the full-width fluid shell", () => {
    const pagina = readFileSync(
      path.join(__dirname, "..", "..", "..", "..", "app", "(app)", "reportes", "page.tsx"),
      "utf8",
    );
    const h1 = /<h1\b[^>]*>\s*Reportes\s*<\/h1>/.exec(pagina);
    expect(h1).not.toBeNull();
    expect(h1?.[0]).not.toContain("font-serif");
    const main = /<main\b[^>]*className="([^"]*)"/.exec(pagina);
    expect(main?.[1]).toContain("w-full");
    expect(main?.[1]).not.toContain("max-w-");
  });
});
