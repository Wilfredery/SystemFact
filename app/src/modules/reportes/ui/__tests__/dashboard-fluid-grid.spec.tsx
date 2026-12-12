/**
 * @jest-environment node
 *
 * Fluid KPI reflow (owner request 2026-12-12): the dashboard tiles flow in ONE
 * responsive grid so "Inventario valorizado" sits beside "CxC — saldo pendiente"
 * at sm/lg (the owner's effective viewport and the 1366 laptop), the four tiles
 * share a single line at xl, and the top-products table participates in the same
 * grid instead of being pinned full-width. Source-level audit in the same style
 * as `dashboard-palette.spec.tsx` (S6).
 */

import { readFileSync } from "node:fs";
import path from "node:path";

const RAIZ = path.join(__dirname, "..");
const FUENTE = readFileSync(path.join(RAIZ, "dashboard-kpis.tsx"), "utf8");

describe("dashboard — fluid KPI grid reflow (owner 2026-12-12)", () => {
  it("uses a 1 / 2 / 4 tile grid and no longer pins a 3-column layout", () => {
    expect(FUENTE).toContain(
      "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4",
    );
    expect(FUENTE).not.toContain("lg:grid-cols-3");
  });

  // The className prop precedes aria-label on each <section>, so slices must
  // start at the opening tag, not at the aria-label.
  const inicioSeccion = (marcador: string): number =>
    FUENTE.lastIndexOf("<section", FUENTE.indexOf(marcador));

  it("leaves the Inventario tile unspanned so it flows beside CxC at sm/lg", () => {
    const inventario = FUENTE.slice(
      inicioSeccion('aria-label="Inventario"'),
      inicioSeccion('aria-label="Productos más vendidos"'),
    );
    expect(inventario).toContain("className={CLASE_TILE}");
    expect(inventario).not.toContain("col-span");
  });

  it("lets the top-products table join the grid (3/4 beside the link at xl)", () => {
    const tabla = FUENTE.slice(
      inicioSeccion('aria-label="Productos más vendidos"'),
      FUENTE.indexOf('href="/reportes"'),
    );
    expect(tabla).toContain("sm:col-span-2 xl:col-span-3");
    expect(FUENTE).toContain("sm:col-span-2 xl:col-span-1 flex items-center");
  });
});
