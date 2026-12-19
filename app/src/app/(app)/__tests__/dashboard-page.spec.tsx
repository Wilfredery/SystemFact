const mockRedirect = jest.fn((destino: string) => {
  throw new Error(`NEXT_REDIRECT:${destino}`);
});
const mockGetCurrentUserContext = jest.fn();
const mockConsultarDashboardAction = jest.fn();

jest.mock("next/navigation", () => ({
  redirect: (destino: string) => mockRedirect(destino),
}));
jest.mock("@/modules/auth/http/actions", () => ({
  getCurrentUserContext: () => mockGetCurrentUserContext(),
  logoutAction: jest.fn(),
}));
jest.mock("@/modules/reportes/http/actions", () => ({
  consultarDashboardAction: (...args: unknown[]) => mockConsultarDashboardAction(...args),
}));
jest.mock("@/modules/reportes/ui/dashboard-kpis", () => ({
  DashboardKpis: () => "KPIS",
}));

import DashboardPage from "../dashboard/page";
import { REPORTE_NO_AUTORIZADO } from "@/modules/reportes/domain/errors";

const usuario = {
  id: 1,
  nombre: "Ana",
  esAdmin: true,
  empresa: { nombreComercial: "Empresa Demo" },
  sucursal: null,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("/dashboard parallel awaits (B3, F3)", () => {
  beforeEach(() => {
    mockRedirect.mockClear();
    mockGetCurrentUserContext.mockReset();
    mockConsultarDashboardAction.mockReset();
  });

  it("starts the dashboard action before the user context resolves", async () => {
    const user = deferred<typeof usuario | null>();
    const dashboard = deferred<{ ok: true; data: Record<string, never> }>();
    mockGetCurrentUserContext.mockReturnValue(user.promise);
    mockConsultarDashboardAction.mockReturnValue(dashboard.promise);

    const render = DashboardPage();
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(mockConsultarDashboardAction).toHaveBeenCalledTimes(1);
      expect(mockConsultarDashboardAction).toHaveBeenCalledWith();
    } finally {
      user.resolve(usuario);
      dashboard.resolve({ ok: true, data: {} });
      await render;
    }
  });

  it("redirects to /login when there is no user, as before", async () => {
    mockGetCurrentUserContext.mockResolvedValue(null);
    mockConsultarDashboardAction.mockResolvedValue({
      ok: false,
      error: { code: "SESION_INVALIDA", message: "Sesion no valida" },
    });

    await expect(DashboardPage()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(mockRedirect).toHaveBeenCalledWith("/login");
  });

  it("propagates a dashboard action rejection when the user exists", async () => {
    mockGetCurrentUserContext.mockResolvedValue(usuario);
    mockConsultarDashboardAction.mockRejectedValue(new Error("fallo dashboard"));

    await expect(DashboardPage()).rejects.toThrow("fallo dashboard");
  });

  it("renders the unauthorized message for a denied role", async () => {
    mockGetCurrentUserContext.mockResolvedValue(usuario);
    mockConsultarDashboardAction.mockResolvedValue({
      ok: false,
      error: { code: REPORTE_NO_AUTORIZADO, message: "No autorizado" },
    });

    const tree = JSON.stringify(await DashboardPage());
    expect(tree).toContain("Su rol no incluye paneles de reporte.");
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("renders the dashboard KPIs on success", async () => {
    mockGetCurrentUserContext.mockResolvedValue(usuario);
    mockConsultarDashboardAction.mockResolvedValue({ ok: true, data: { ventas: 1 } });

    const tree = JSON.stringify(await DashboardPage());
    expect(tree).toContain("Hola, ");
    expect(tree).toContain("Empresa Demo");
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
