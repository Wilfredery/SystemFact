/**
 * @jest-environment jsdom
 *
 * CxC board route shell (fluid-layout T4 regression pin + cobros-bucket-filter S4):
 * the route wrapper must NOT impose a max-width cap on the board — the screen owns
 * its fluid <main> — and it must parse `?vista=` through the shared bucket tuple,
 * handing the island its MOUNT-ONLY initial view (invalid/absent → TODAS, so every
 * pre-existing link and the CSP walker keep serving the unfiltered board).
 *
 * v0.61.0 shipped the fluid SCREEN but this wrapper still carried max-w-4xl
 * (the add was silently dropped), so production /cobros stayed capped at 896px.
 */

import "@testing-library/jest-dom";
import { render } from "@testing-library/react";
import CxcBoardPage from "./page";

jest.mock("next/navigation", () => ({ redirect: jest.fn() }));
jest.mock("@/lib/supabase/client", () => ({
  createClient: jest.fn().mockResolvedValue({}),
}));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn().mockResolvedValue({
    empresaId: 7,
    sucursalId: 3,
    usuarioId: 11,
    esAdmin: true,
  }),
}));
// The screen is a client island with its own data fetch; the route test only
// asserts the SHELL structure and the prop it forwards, so stub it out.
jest.mock("@/modules/cobros/ui/CxcBoardScreen", () => ({
  CxcBoardScreen: ({ vistaInicial }: { vistaInicial?: string }) => (
    <div data-testid="board-stub">{vistaInicial}</div>
  ),
}));

/** The Next 16 shape: `searchParams` arrives as a Promise. */
function props(
  searchParams: Record<string, string | string[] | undefined> = {},
): { searchParams: Promise<Record<string, string | string[] | undefined>> } {
  return { searchParams: Promise.resolve(searchParams) };
}

describe("CxC board route shell — fluid layout (fluid-layout T4)", () => {
  it("renders the screen bare: NO capped <main> wrapper (the screen owns the fluid shell)", async () => {
    const { container } = render(await CxcBoardPage(props()));

    // The regression: a max-w-4xl wrapper here re-capped the fluid screen at
    // 896px — the dead-space bug on 1920 monitors.
    expect(container.querySelector("main.max-w-4xl")).toBeNull();
    expect(container.querySelector('[data-testid="board-stub"]')).not.toBeNull();
  });
});

describe("CxC board route shell — ?vista= deep link (cobros-bucket-filter S4)", () => {
  it("serves TODAS when the page is visited without params (CSP walker + every old link)", async () => {
    const { container } = render(await CxcBoardPage(props()));

    expect(container.querySelector('[data-testid="board-stub"]')?.textContent).toBe("TODAS");
  });

  it.each([
    ["EN_MORA", "EN_MORA"],
    ["PARCIAL", "PARCIAL"],
    ["PENDIENTE", "PENDIENTE"],
    ["TODAS", "TODAS"],
    // A malformed deep link never breaks the page: it shows the whole board.
    ["mora", "TODAS"],
    ["", "TODAS"],
  ])("maps ?vista=%s onto the prop %s", async (url, esperado) => {
    const { container } = render(await CxcBoardPage(props({ vista: url })));

    expect(container.querySelector('[data-testid="board-stub"]')?.textContent).toBe(esperado);
  });

  it("keeps the FIRST value of a repeated param (the reportes deep-link convention)", async () => {
    const { container } = render(
      await CxcBoardPage(props({ vista: ["PARCIAL", "EN_MORA"] })),
    );

    expect(container.querySelector('[data-testid="board-stub"]')?.textContent).toBe("PARCIAL");
  });
});
