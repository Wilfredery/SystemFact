const mockHeaders = jest.fn();
const mockLeer = jest.fn();
const mockRedirect = jest.fn((destino: string) => {
  throw new Error(`NEXT_REDIRECT:${destino}`);
});

jest.mock("next/headers", () => ({ headers: () => mockHeaders() }));
jest.mock("next/navigation", () => ({ redirect: (d: string) => mockRedirect(d) }));
jest.mock("@/lib/supabase/client", () => ({ createClient: async () => ({}) }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantHeader: async () => ({
    empresaId: 1,
    usuarioId: 2,
    empresaNombre: "E",
    sucursalNombre: "S",
    esAdmin: false,
  }),
  // D16 (S16): the layout now reads the three-way session state; this gate
  // suite always renders the active shell.
  resolverEstadoSesionTenant: async () => ({
    estado: "activo",
    ctx: {
      empresaId: 1,
      sucursalId: 9,
      usuarioId: 2,
      esAdmin: false,
      empresaNombre: "E",
      sucursalNombre: "S",
    },
  }),
}));
jest.mock("@/shared/ui/app-shell/shell", () => ({
  AuthShell: ({ children }: { children: unknown }) => children,
}));
jest.mock("@/modules/auth/ui/AceptacionGate", () => ({
  AceptacionGate: ({ children }: { children: unknown }) => children,
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(),
}));
jest.mock("./aceptacion-gate", () => {
  const actual = jest.requireActual("./aceptacion-gate");
  return { ...actual, leerAceptacionPendiente: (...a: unknown[]) => mockLeer(...a) };
});

import GroupLayout from "@/app/(app)/layout";
import { documentosVigentes } from "../domain/aceptacion-legal";

function conRuta(ruta: string | null) {
  mockHeaders.mockResolvedValue(new Headers(ruta === null ? {} : { "x-sf-path": ruta }));
}

describe("(app) layout terms gate (server side)", () => {
  beforeEach(() => {
    mockRedirect.mockClear();
    mockLeer.mockResolvedValue({ ok: true, pendientes: documentosVigentes() });
  });

  it("redirects on the server, before children are rendered, while terms are pending", async () => {
    conRuta("/clientes?q=1");
    await expect(GroupLayout({ children: "secreto" })).rejects.toThrow(
      "NEXT_REDIRECT:/aceptar-terminos?next=%2Fclientes%3Fq%3D1",
    );
  });

  it("does not redirect the acceptance page itself", async () => {
    conRuta("/aceptar-terminos?next=%2Fclientes");
    await expect(GroupLayout({ children: "form" })).resolves.toBeDefined();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("renders when nothing is pending", async () => {
    mockLeer.mockResolvedValue({ ok: true, pendientes: [] });
    conRuta("/clientes");
    await expect(GroupLayout({ children: "x" })).resolves.toBeDefined();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("keeps the error visible (no redirect, no fail-open) when the table is missing", async () => {
    mockLeer.mockResolvedValue({ ok: false, code: "AUTH_ACEPTACION_NO_DISPONIBLE", message: "No disponible" });
    conRuta("/clientes");
    const arbol = JSON.stringify(await GroupLayout({ children: "secreto" }));
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(arbol).toContain("No disponible");
    expect(arbol).not.toContain("secreto");
  });
});
