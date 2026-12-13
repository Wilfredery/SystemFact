/**
 * @jest-environment jsdom
 *
 * DGII TXT panel — every split part is reachable (audit PR-1). The panel promises "descargue cada
 * parte desde aquí"; a period over the format cap (607 65,000 / 606 10,000 / 608 4,999 rows) splits into
 * several files, so the panel must render one link per part and part 1 must keep its old href.
 */
import "@testing-library/jest-dom";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { PanelDgiiTxt } from "@/modules/reportes/ui/fiscal-panel";
import type { SeleccionReporte } from "@/modules/reportes/ui/url";
import { REPORTE_ID } from "@/modules/reportes/domain/catalogo";

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children }: { readonly href?: string; readonly children?: ReactNode }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require("react");
    return React.createElement("a", { href: href ?? "#" }, children);
  },
}));

afterEach(cleanup);

const seleccion: SeleccionReporte = {
  reporte: REPORTE_ID.DGII_608,
  filtro: { desde: "2026-11-01", hasta: "2026-11-30", preset: null, sucursalId: null, page: 1, pageSize: 25 },
} as unknown as SeleccionReporte;

describe("PanelDgiiTxt parts", () => {
  it("renders one link per part, part 1 without the parte param", () => {
    render(<PanelDgiiTxt reporte={REPORTE_ID.DGII_608} seleccion={seleccion} cantidadArchivos={3} />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Parte 1 de 3", "Parte 2 de 3", "Parte 3 de 3"]);
    const hrefs = links.map((a) => a.getAttribute("href") ?? "");
    expect(hrefs[0]).not.toContain("parte=");
    expect(hrefs[1]).toContain("parte=2");
    expect(hrefs[2]).toContain("parte=3");
    expect(hrefs.every((h) => h.startsWith("/reportes/exportar-txt?"))).toBe(true);
  });

  it("keeps the single download link for one file and does not promise several parts", () => {
    render(<PanelDgiiTxt reporte={REPORTE_ID.DGII_608} seleccion={seleccion} cantidadArchivos={1} />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Descargar TXT DGII");
    expect(links[0].getAttribute("href")).not.toContain("parte=");
    expect(screen.queryByText(/descargue cada parte/i)).not.toBeInTheDocument();
  });

  it("defaults to a single link when the part count is unknown", () => {
    render(<PanelDgiiTxt reporte={REPORTE_ID.DGII_608} seleccion={seleccion} />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});
