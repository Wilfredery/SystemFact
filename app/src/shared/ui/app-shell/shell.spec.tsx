/**
 * @jest-environment jsdom
 *
 * AuthShell "Cambiar sucursal" slot (SEL-SLOT-05-A/B, design D6).
 */

import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { AuthShell } from "./shell";

// The sidebar nav is a "use client" island reading usePathname; provide the hook
// so the jsdom render stays framework-free.
jest.mock("next/navigation", () => ({
  usePathname: jest.fn().mockReturnValue("/dashboard"),
}));

function renderShell(esAdmin: boolean) {
  return render(
    <AuthShell empresaNombre="Colmado XYZ" sucursalNombre="Matriz" esAdmin={esAdmin}>
      <main>contenido</main>
    </AuthShell>,
  );
}

describe("AuthShell persistent chrome (owner: sidebar follows the scroll)", () => {
  it("the header is sticky: it and the rail stay visible while the content scrolls", () => {
    renderShell(true);
    const header = screen.getByTestId("app-shell-header");
    expect(header.className).toContain("sticky");
    expect(header.className).toContain("top-0");
    expect(header.className).toContain("z-50");
  });
});

describe("AuthShell viewport height (fluid-layout T7 owner report)", () => {
  it("the shell fills the VIEWPORT (min-h-screen): the rail overlay must span the full column so hover shows all items on short-content pages", () => {
    renderShell(true);
    const shell = document.querySelector(".flex.min-h-screen.flex-col");
    expect(shell).not.toBeNull();
    // The regression: min-h-full resolved against an auto-height body → the rail
    // gutter was content-tall and the expanded overlay clipped items 7–12
    // (Proveedores→Auditoría) on short pages.
    expect(shell?.className).not.toContain("min-h-full");
  });
});

describe("AuthShell tinta-sello header identity (S4)", () => {
  it.each([true, false])(
    "shows empresa as primary text and sucursal as a separate bordered tag for every role (esAdmin=%s)",
    (esAdmin) => {
      renderShell(esAdmin);

      const header = screen.getByTestId("app-shell-header");
      const empresa = screen.getByTestId("empresa-nombre");
      const sucursal = screen.getByTestId("sucursal-tag");

      expect(empresa).toHaveTextContent("Colmado XYZ");
      expect(sucursal).toHaveTextContent("Sucursal Matriz");
      // Structural separation replaces the middle-dot tell (JD-A-009 / JD-B-004).
      expect(empresa).not.toBe(sucursal);
      expect(header.textContent).not.toContain("·");
      expect(empresa.className).toContain("text-ink");
      expect(sucursal.className).toContain("text-ink-muted");
      expect(sucursal.className).toContain("border-l");
    },
  );

  it("consumes the per-empresa header zone hook (S3)", () => {
    renderShell(true);

    const header = screen.getByTestId("app-shell-header");
    expect(header.className).toContain("zone-header-band");
  });
});

describe("AuthShell selector trigger (SEL-SLOT-05)", () => {
  it("SEL-SLOT-05-A: the admin gets a REAL navigable link (not aria-disabled)", () => {
    renderShell(true);

    const trigger = screen.getByTestId("cambiar-sucursal");
    expect(trigger.tagName).toBe("A");
    expect(trigger).toHaveAttribute("href", "/selector-empresa-sucursal");
    expect(trigger).toHaveAccessibleName("Cambiar sucursal");
    expect(trigger).not.toHaveAttribute("aria-disabled");
    // Touch-first hitbox floor (h-11 = 44px).
    expect(trigger.className).toContain("h-11");
    // Tinta-sello chrome: focus-visible ring painted by the accent token.
    expect(trigger.className).toContain("focus-visible:outline-accent");
  });

  it("SEL-SLOT-05-B: the non-admin shell has NO trigger node and the sidebar is unchanged", () => {
    renderShell(false);

    expect(screen.queryByTestId("cambiar-sucursal")).not.toBeInTheDocument();
    // The eight ratified modules keep their exact labels.
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Venta")).toBeInTheDocument();
    expect(screen.getByText("Cobros")).toBeInTheDocument();
    expect(screen.getByText("Inventario")).toBeInTheDocument();
    expect(screen.getByText("Compras")).toBeInTheDocument();
    expect(screen.getByText("Caja")).toBeInTheDocument();
    expect(screen.getByText("Reportes")).toBeInTheDocument();
    expect(screen.getByText("Administración")).toBeInTheDocument();
  });

  it("S7: only the administrator sees the Auditoría link; Suscripción is fully hidden (S1); other items are unchanged", () => {
    const etiquetas = (): string[] =>
      screen.getAllByRole("link").map((a) => a.textContent ?? "");
    const { unmount } = renderShell(true);
    expect(screen.getByRole("link", { name: "Auditoría" })).toHaveAttribute("href", "/auditoria");
    // Full hide (odd/tasks/ui-identity-arc.md S1): NO role sees the Suscripción entry.
    expect(screen.queryByRole("link", { name: "Suscripción" })).not.toBeInTheDocument();
    const admin = etiquetas().filter((e) => e !== "Auditoría" && e !== "Cambiar sucursal");
    unmount();

    renderShell(false);
    expect(screen.queryByRole("link", { name: "Auditoría" })).not.toBeInTheDocument();
    expect(screen.queryByText("Auditoría")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Suscripción" })).not.toBeInTheDocument();
    expect(etiquetas()).toEqual(admin);
    expect(admin).toHaveLength(12);
  });
});

describe("AuthShell Ajustes nav entry (S2/S3)", () => {
  it.each([true, false])(
    "every role sees Ajustes right after Administración (esAdmin=%s)",
    (esAdmin) => {
      renderShell(esAdmin);
      const enlaces = screen.getAllByRole("link");
      const etiquetas = enlaces.map((a) => a.textContent ?? "");
      const posAdmin = etiquetas.indexOf("Administración");
      expect(posAdmin).toBeGreaterThan(-1);
      expect(etiquetas[posAdmin + 1]).toBe("Ajustes");
      const ajustes = screen.getByRole("link", { name: "Ajustes" });
      expect(ajustes).toHaveAttribute("href", "/ajustes");
    },
  );

  it("Ajustes sits before the admin-only Auditoría row", () => {
    renderShell(true);
    const etiquetas = screen.getAllByRole("link").map((a) => a.textContent ?? "");
    expect(etiquetas.indexOf("Ajustes")).toBeLessThan(etiquetas.indexOf("Auditoría"));
  });
});
