/**
 * @jest-environment jsdom
 *
 * Sidebar icon rail + hover overlay (fluid-layout T3, odd/tasks/fluid-layout.md S4).
 *
 * Contract (owner-approved artboard 05-sidebar-hover-rail):
 *  - The rail shows ICONS only at md+ (64px gutter, 44px rows); labels live in the
 *    DOM as sr-only text so the accessible name never depends on hover.
 *  - Hover OR keyboard focus expands the rail as an OVERLAY (no layout shift);
 *    this is a11y-mandated: the labels must never be reachable by hover alone.
 *  - Escape closes; the rail stays closed until the pointer/focus leaves it.
 *  - Below md the full-label stacked sidebar is preserved (touch has no hover).
 *  - `aria-current="page"` follows the pathname exactly as the old per-row island.
 */

import "@testing-library/jest-dom";
import { render, screen, fireEvent } from "@testing-library/react";
import { SidebarNav, type SidebarItemDef } from "./sidebar";

const usePathnameMock = jest.fn();

jest.mock("next/navigation", () => ({
  usePathname: () => usePathnameMock(),
}));

const ITEMS: readonly SidebarItemDef[] = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Venta", href: "/venta" },
  { label: "Cobros", href: "/cobros" },
  { label: "Inventario", href: "/inventario" },
  { label: "Productos", href: "/productos" },
  { label: "Clientes", href: "/clientes" },
  { label: "Proveedores", href: "/proveedores" },
  { label: "Compras", href: "/compras" },
  { label: "Caja", href: "/caja" },
  { label: "Reportes", href: "/reportes" },
  { label: "Administración", href: "/administracion" },
];

function renderRail(pathname = "/dashboard") {
  usePathnameMock.mockReturnValue(pathname);
  return render(<SidebarNav items={ITEMS} />);
}

describe("SidebarNav — icon rail", () => {
  it("renders every item as a real link whose accessible name survives icon-only visuals (label in DOM, clipped by the collapsed rail)", () => {
    renderRail();

    const links = screen.getAllByRole("link", { name: "Venta" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/venta");
    // The label is in the flow (never sr-only): the collapsed rail CLIPS it
    // visually (md:w-16 md:overflow-hidden) while assistive tech still reads it.
    expect(links[0].textContent).toBe("Venta");
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(nav.className).toContain("md:overflow-hidden");
    expect(nav.className).toContain("md:w-16");
  });

  it("aria-current follows the pathname (active row highlight contract preserved)", () => {
    renderRail("/venta");

    expect(screen.getByRole("link", { name: "Venta" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Cobros" })).not.toHaveAttribute("aria-current");
  });

  it("the rail row keeps the 44px touch floor", () => {
    renderRail();

    const link = screen.getByRole("link", { name: "Venta" });
    expect(link.className).toContain("h-11");
  });

  it("reserved rows (no href) render as inert aria-disabled spans, not links", () => {
    usePathnameMock.mockReturnValue("/dashboard");
    render(<SidebarNav items={[...ITEMS, { label: "Futuro", disabled: true }]} />);

    expect(screen.queryByRole("link", { name: "Futuro" })).not.toBeInTheDocument();
    // The inert row wraps the label: the aria-disabled sits on the row.
    expect(screen.getByText("Futuro").parentElement).toHaveAttribute("aria-disabled", "true");
  });
});

describe("SidebarNav — hover/focus overlay (never hover-alone)", () => {
  it("hover expands the rail as an overlay and leaving collapses it", () => {
    renderRail();
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });

    expect(nav).toHaveAttribute("data-open", "false");
    fireEvent.mouseEnter(nav);
    expect(nav).toHaveAttribute("data-open", "true");
    fireEvent.mouseLeave(nav);
    expect(nav).toHaveAttribute("data-open", "false");
  });

  it("keyboard focus expands too (a11y: labels never hover-only), blur-outside collapses", () => {
    renderRail();
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    const venta = screen.getByRole("link", { name: "Venta" });

    expect(nav).toHaveAttribute("data-open", "false");
    fireEvent.focus(venta);
    expect(nav).toHaveAttribute("data-open", "true");
    fireEvent.blur(venta, { relatedTarget: null });
    expect(nav).toHaveAttribute("data-open", "false");
  });

  it("focus moving WITHIN the rail keeps it open (Tab walks the expanded labels)", () => {
    renderRail();
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    const venta = screen.getByRole("link", { name: "Venta" });
    const cobros = screen.getByRole("link", { name: "Cobros" });

    fireEvent.focus(venta);
    fireEvent.blur(venta, { relatedTarget: cobros });
    expect(nav).toHaveAttribute("data-open", "true");
  });

  it("Escape closes and the rail STAYS closed until the pointer or focus leaves (no re-open storm)", () => {
    renderRail();
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    const venta = screen.getByRole("link", { name: "Venta" });

    fireEvent.mouseEnter(nav);
    fireEvent.focus(venta);
    expect(nav).toHaveAttribute("data-open", "true");

    fireEvent.keyDown(nav, { key: "Escape" });
    expect(nav).toHaveAttribute("data-open", "false");

    // The focus is still inside the rail: focus events must NOT re-open it.
    fireEvent.focus(screen.getByRole("link", { name: "Cobros" }));
    expect(nav).toHaveAttribute("data-open", "false");

    // Leaving and re-entering clears the Escape state: hover works again.
    fireEvent.mouseLeave(nav);
    fireEvent.mouseEnter(nav);
    expect(nav).toHaveAttribute("data-open", "true");
  });

  it("the overlay never shifts content: the nav is absolutely positioned over the rail gutter", () => {
    renderRail();
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    // Overlay contract: absolute at md+ so expansion paints OVER the content.
    expect(nav.className).toContain("md:absolute");
    expect(nav.className).toContain("md:z-40");
    // The gutter the rail occupies without it (the spacer holds the layout).
    expect(nav.parentElement?.className).toContain("md:w-16");
  });
});
