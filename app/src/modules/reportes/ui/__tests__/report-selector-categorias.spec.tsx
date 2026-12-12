/**
 * @jest-environment jsdom
 *
 * Reportes selector — categories (odd/tasks/ux-buttons-clientes-reportes.md T3, S4).
 */

import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { REPORTE_ID, type ReporteId } from "../../domain/catalogo";
import { ReportSelector } from "../report-selector";

const push = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const ADMIN = ["Administrador"];
const COBRADOR = ["Cobrador"];

function montar(reporte: ReporteId, roles: readonly string[]) {
  return render(
    <ReportSelector seleccionInicial={{ reporte, filtro: {} }} rolesUsuario={roles} />,
  );
}

beforeEach(() => push.mockClear());

describe("ReportSelector categories", () => {
  it("renders Todos plus the five categories with aria-pressed", () => {
    montar(REPORTE_ID.VENTAS, ADMIN);
    const chips = screen.getByRole("group", { name: "Categorías de reportes" });
    expect(within(chips).getAllByRole("button")).toHaveLength(6);
    expect(within(chips).getByRole("button", { name: "Todos" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      within(chips).getByRole("button", { name: "Ventas y productos" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("starts in the category of the current report and shows its subtitle and tabs", () => {
    montar(REPORTE_ID.IT1, ADMIN);
    expect(screen.getByText(/ITBIS, IT-1 y formatos DGII/)).toBeInTheDocument();
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(5);
    expect(screen.getByRole("tab", { name: /IT-1 \(casillas\)/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("filters tabs when another chip is pressed, and Todos shows all 14", () => {
    montar(REPORTE_ID.VENTAS, ADMIN);
    fireEvent.click(screen.getByRole("button", { name: "Inventario" }));
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    expect(screen.getAllByRole("tab")).toHaveLength(14);
    expect(screen.getByRole("button", { name: "Todos" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows each tab with its one-line description", () => {
    montar(REPORTE_ID.VENTAS, ADMIN);
    expect(
      screen.getByRole("tab", { name: /Ventas confirmadas agrupadas por día/ }),
    ).toBeInTheDocument();
  });

  it("navigates with the frozen ?reporte contract when a tab is clicked", () => {
    montar(REPORTE_ID.VENTAS, ADMIN);
    fireEvent.click(screen.getByRole("tab", { name: /Productos vendidos/ }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toContain("reporte=productos");
  });

  it("gives a Cobrador one chip plus Todos and a single CxC tab", () => {
    montar(REPORTE_ID.CXC, COBRADOR);
    const chips = screen.getByRole("group", { name: "Categorías de reportes" });
    expect(within(chips).getAllByRole("button")).toHaveLength(2);
    expect(within(chips).getByRole("button", { name: "Cobros y pagos" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: /Cuentas por cobrar/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Cuentas por pagar/ })).toBeNull();
  });

  it("falls back to Todos when the deep-linked report is hidden, keeping the area", () => {
    montar(REPORTE_ID.RENTABILIDAD, COBRADOR);
    expect(screen.getByRole("button", { name: "Todos" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: /Cuentas por cobrar/ })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.getByLabelText("Período")).toBeInTheDocument();
  });

  it("shows a plain notice and no tabs when the role can read no report", () => {
    montar(REPORTE_ID.DASHBOARD, ["Operador"]);
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.getByText("No hay reportes disponibles para su rol.")).toBeInTheDocument();
  });

  it("has no 'próximamente' dot marker", () => {
    montar(REPORTE_ID.VENTAS, ADMIN);
    expect(screen.queryByText("·")).toBeNull();
  });
});
