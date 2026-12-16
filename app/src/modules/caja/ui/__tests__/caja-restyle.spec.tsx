/**
 * @jest-environment jsdom
 *
 * Caja — tinta y sello identity (odd/tasks/ui-identity-arc.md S4, T4 PR #5;
 * design/ui-identity/03-tinta-sello.html).
 *
 * The Caja family contract:
 *   • the two boards step apart by role instead of the identical `rounded-lg`
 *     clone: the close (table + corte) sits on the muted result surface with
 *     inner-surface KPI tiles, the day summary on the raised summary surface;
 *   • every KPI figure renders in tabular numerals (the negative Diferencia
 *     keeps its danger token pair);
 *   • the back-to-close link carries plain text (no appended arrow);
 *   • the page renders its sans h1 "Caja" and keeps the full-width fluid shell;
 *   • no raw hex, rounded-lg clone, arrow or new ALL-CAPS enters the module UI.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import "@testing-library/jest-dom";
import { cleanup, render, screen, within } from "@testing-library/react";
import { CajaScreen } from "../CajaScreen";
import type { CierreDiarioDto, ResumenDiaDto } from "@/modules/caja/http/shared";

const CIERRE: CierreDiarioDto = {
  fechaSD: "2026-11-11",
  totalFacturado: "2000.00",
  totalCobrado: "1500.50",
  efectivoEsperado: "1000.25",
  diferencia: "-499.50",
  metodos: [{ metodo: "EFECTIVO", cobros: "1500.50", cantidad: 3 }],
  corte: { cobros: "1500.50", devoluciones: "500.25" },
};

const RESUMEN: ResumenDiaDto = {
  fechaSD: "2026-11-11",
  ventas: "2000.00",
  costoVendido: "1348.00",
  margenBruto: "652.00",
  margenPorcentaje: "32.6",
};

const TONO_RE = /\bbg-surface(?:-(?:muted|raised))?\b/;
function tonoDe(elemento: Element | null): string {
  const clase = elemento?.getAttribute("class") ?? "";
  return TONO_RE.exec(clase)?.[0] ?? "";
}

function renderizar() {
  return render(
    <CajaScreen
      cierre={CIERRE}
      resumen={RESUMEN}
      alcanceNombre="Empresa Demo · Sucursal Central"
    />,
  );
}

afterEach(cleanup);

describe("Caja — panel hierarchy by role (S4, T4 PR #5)", () => {
  it("differentiates the two boards by role surface instead of identical rounded-lg clones", () => {
    renderizar();

    const cierre = screen.getByTestId("caja-cierre");
    const resumen = screen.getByTestId("caja-resumen");
    for (const panel of [cierre, resumen]) {
      expect(panel.className).toContain("rounded-md");
      expect(panel.className).toContain("border-line");
      expect(panel.className).not.toContain("rounded-lg");
    }
    // The result board (table + corte) is the muted sheet; the compact
    // sales/cost/margin rollup is the raised summary panel.
    expect(cierre.className).toContain("bg-surface-muted");
    expect(resumen.className).toContain("bg-surface-raised");
    expect(tonoDe(cierre)).not.toBe(tonoDe(resumen));

    // KPI tiles step forward to the inner surface on rounded-md, no shadow.
    const kpi = screen.getByTestId("caja-kpi-total-facturado").parentElement;
    expect(kpi?.className).toContain("rounded-md");
    expect(kpi?.className).toContain("border-line");
    expect(kpi?.className).toContain("bg-surface");
    expect(kpi?.className).not.toContain("shadow");

    // The corte sub-panel steps forward from the muted close sheet too.
    const corte = screen.getByTestId("caja-corte");
    expect(corte.className).toContain("rounded-md");
    expect(corte.className).toContain("bg-surface");
  });

  it("sweeps rounded-lg clones, raw hex, arrows and new ALL-CAPS out of the caja UI sources", () => {
    const RAIZ = path.join(__dirname, "..");
    const archivos = readdirSync(RAIZ)
      .filter((archivo) => /\.(ts|tsx)$/.test(archivo))
      .sort();
    const ofensas = archivos.flatMap((archivo) => {
      const fuente = readFileSync(path.join(RAIZ, archivo), "utf8");
      const problemas = [
        ...(fuente.match(/rounded-lg\b/g) ?? []),
        ...(fuente.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []),
        ...(fuente.match(/[←→]/g) ?? []),
        ...(fuente.match(/\buppercase\b/g) ?? []),
      ];
      return problemas.map((problema) => `${archivo}: ${problema}`);
    });
    expect(ofensas).toEqual([]);
  });
});

describe("Caja — tabular numerals on every figure (S4, T4 PR #5)", () => {
  it("renders every KPI figure in tabular numerals, including the negative danger variant", () => {
    renderizar();

    for (const testid of [
      "caja-kpi-total-facturado",
      "caja-kpi-total-cobrado",
      "caja-kpi-efectivo-esperado",
      "caja-resumen-ventas",
      "caja-resumen-costo",
      "caja-resumen-margen",
      "caja-resumen-margen-pct",
    ]) {
      expect(screen.getByTestId(testid).className).toContain("tabular-nums");
    }

    const diferencia = screen.getByTestId("caja-kpi-diferencia");
    expect(diferencia.className).toContain("tabular-nums");
    expect(diferencia.className).toContain("text-danger");
    expect(diferencia.className).not.toContain("text-ink");

    const fila = screen.getByTestId("caja-metodo-EFECTIVO");
    for (const celda of within(fila).getAllByRole("cell").slice(1)) {
      expect(celda.className).toContain("tabular-nums");
    }
  });
});

describe("Caja — arrows swept and page h1 (S4, T4 PR #5)", () => {
  it("anchors back to the close with plain text and no appended arrow", () => {
    const { container } = renderizar();

    const enlace = screen.getByRole("link", { name: "Ver cierre de caja" });
    expect(enlace).toHaveAttribute("href", "#caja-cierre");
    expect(container.textContent ?? "").not.toMatch(/[←→]/);
  });

  it("the /caja page renders its sans h1 and keeps the full-width fluid shell", () => {
    const pagina = readFileSync(
      path.join(__dirname, "..", "..", "..", "..", "app", "(app)", "caja", "page.tsx"),
      "utf8",
    );
    const h1 = /<h1\b[^>]*>\s*Caja\s*<\/h1>/.exec(pagina);
    expect(h1).not.toBeNull();
    expect(h1?.[0]).not.toContain("font-serif");
    const main = /<main\b[^>]*className="([^"]*)"/.exec(pagina);
    expect(main?.[1]).toContain("w-full");
    expect(main?.[1]).not.toContain("max-w-");
  });
});
