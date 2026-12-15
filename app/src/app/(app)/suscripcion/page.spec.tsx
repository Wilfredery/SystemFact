/**
 * /suscripcion full hide (odd/tasks/ui-identity-arc.md S1): the subscription screen is
 * unreachable this version — a direct visit lands on the dashboard, never on the
 * subscription UI. The screen returns in a future version with the Paddle arc.
 */
const mockRedirect = jest.fn();

jest.mock("next/navigation", () => ({ redirect: (d: string) => mockRedirect(d) }));
jest.mock("@/modules/auth/http/actions", () => ({
  getCurrentUserContext: jest.fn().mockResolvedValue({ esAdmin: true }),
}));
jest.mock("@/modules/suscripciones/http/actions", () => ({
  leerSuscripcionAction: jest.fn().mockResolvedValue({ ok: true, data: {} }),
}));

import SuscripcionPage from "./page";

describe("/suscripcion (full hide, S1)", () => {
  it("redirects to the dashboard instead of rendering the subscription screen", async () => {
    await SuscripcionPage();

    expect(mockRedirect).toHaveBeenCalledWith("/dashboard");
  });
});
