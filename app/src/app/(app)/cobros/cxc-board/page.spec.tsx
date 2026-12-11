/**
 * @jest-environment jsdom
 *
 * CxC board route shell (fluid-layout T4 regression pin): the route wrapper must
 * NOT impose a max-width cap on the board — the screen owns its fluid <main>.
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
// asserts the SHELL structure, so stub it out.
jest.mock("@/modules/cobros/ui/CxcBoardScreen", () => ({
  CxcBoardScreen: () => <div data-testid="board-stub">board</div>,
}));

describe("CxC board route shell — fluid layout (fluid-layout T4)", () => {
  it("renders the screen bare: NO capped <main> wrapper (the screen owns the fluid shell)", async () => {
    const { container } = render(await CxcBoardPage());

    // The regression: a max-w-4xl wrapper here re-capped the fluid screen at
    // 896px — the dead-space bug on 1920 monitors.
    expect(container.querySelector("main.max-w-4xl")).toBeNull();
    expect(container.querySelector('[data-testid="board-stub"]')).not.toBeNull();
  });
});
