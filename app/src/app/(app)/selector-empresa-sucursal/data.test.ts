import { loadSelectorData } from "./data";
import { ROLES_GESTION_SUCURSALES } from "@/modules/tenant/http/shared";
import { listarSucursalesDeEmpresa } from "@/modules/tenant/application/listarSucursalesDeEmpresa";
import { tieneRolPermitidoEnTx } from "@/modules/tenant/infrastructure/usuario-repository";
import { getCurrentTenantHeader } from "@/modules/tenant/infrastructure/tenant-runtime";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";

const mockRedirect = jest.fn((destino: string) => {
  throw new Error(`NEXT_REDIRECT:${destino}`);
});

jest.mock("next/navigation", () => ({ redirect: (d: string) => mockRedirect(d) }));
jest.mock("@/lib/supabase/client", () => ({
  createClient: jest.fn().mockResolvedValue({}),
}));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantHeader: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(
    (_ctx: unknown, fn: (t: unknown) => Promise<unknown>) => fn({}),
  ),
}));
jest.mock("@/modules/tenant/application/listarSucursalesDeEmpresa", () => ({
  listarSucursalesDeEmpresa: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/usuario-repository", () => ({
  tieneRolPermitidoEnTx: jest.fn(),
}));

const ctx = {
  empresaId: 1,
  sucursalId: 10,
  usuarioId: 7,
  esAdmin: true,
  empresaNombre: "Demo",
  sucursalNombre: "Matriz",
};

const sucursales = [
  { id: 10, nombre: "Matriz", direccion: "A", telefono: "1", version: 2 },
  { id: 11, nombre: "Este", direccion: "B", telefono: "2", version: 1 },
];

beforeEach(() => {
  jest.clearAllMocks();
  (getCurrentTenantHeader as jest.Mock).mockResolvedValue(ctx);
  (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
  (listarSucursalesDeEmpresa as jest.Mock).mockResolvedValue({
    ok: true,
    sucursales,
  });
});

describe("loadSelectorData", () => {
  it("redirects to /login when there is no session", async () => {
    (getCurrentTenantHeader as jest.Mock).mockResolvedValue(null);

    await expect(loadSelectorData()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });

  it("redirects to /dashboard for a non-admin before opening the transaction", async () => {
    (getCurrentTenantHeader as jest.Mock).mockResolvedValue({ ...ctx, esAdmin: false });

    await expect(loadSelectorData()).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });

  it("re-proves the admin role inside the transaction; denial redirects and skips the use case", async () => {
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);

    await expect(loadSelectorData()).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(
      expect.anything(),
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_SUCURSALES,
    );
    expect(listarSucursalesDeEmpresa).not.toHaveBeenCalled();
  });

  it("returns the board data for an admin whose role is re-proven in the transaction", async () => {
    const result = await loadSelectorData();

    expect(result).toEqual({
      empresaNombre: "Demo",
      sucursales,
      sucursalActualId: 10,
    });
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(
      expect.anything(),
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_SUCURSALES,
    );
    expect(listarSucursalesDeEmpresa).toHaveBeenCalledWith(ctx, expect.anything());
  });

  it("fails closed to /dashboard when the use case refuses", async () => {
    (listarSucursalesDeEmpresa as jest.Mock).mockResolvedValue({
      ok: false,
      code: "TEN_OPS_NO_AUTORIZADO",
      message: "No tienes permiso para esta operación.",
    });

    await expect(loadSelectorData()).rejects.toThrow("NEXT_REDIRECT:/dashboard");
  });
});
