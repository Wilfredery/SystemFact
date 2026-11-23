/**
 * Unit — `/clientes/[id]/exportar-datos` route handler (data-lifecycle S5/S7/S9).
 * Collaborators are mocked (no DB, no auth); the tests pin the transport contract.
 */

import { GET } from "./route";
import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { tieneRolPermitidoEnTx } from "@/modules/cliente/infrastructure/cliente-repository";
import { exportarDatosCliente } from "@/modules/cliente/application/exportar-datos-cliente";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn((_ctx: unknown, fn: (t: unknown) => Promise<unknown>) => fn({})),
}));
jest.mock("@/modules/cliente/infrastructure/cliente-repository", () => ({
  tieneRolPermitidoEnTx: jest.fn(),
}));
jest.mock("@/modules/cliente/application/exportar-datos-cliente", () => ({
  exportarDatosCliente: jest.fn(),
}));

const ctx = { empresaId: 7, sucursalId: 3, usuarioId: 11, esAdmin: true };

const exportacion = {
  formato: "systemfact.cliente-datos-personales",
  version: 1,
  cliente: { id: 5, nombre: "María Pérez Ñandú", telefono: "809-555-0000" },
  documentos: [],
  auditoria: [],
};

function llamar(id: string) {
  return GET(new Request(`http://localhost/clientes/${id}/exportar-datos`), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  (createClient as jest.Mock).mockResolvedValue({});
  (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctx);
  (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
  (exportarDatosCliente as jest.Mock).mockResolvedValue({ ok: true, data: exportacion });
});

describe("GET /clientes/[id]/exportar-datos", () => {
  it("returns 401 without a session and reads nothing", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);
    const res = await llamar("5");
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("SESION_INVALIDA");
    expect(tieneRolPermitidoEnTx).not.toHaveBeenCalled();
    expect(exportarDatosCliente).not.toHaveBeenCalled();
  });

  it("returns 403 for a non-admin before the use case runs", async () => {
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);
    const res = await llamar("5");
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).error.code).toBe("NO_AUTORIZADO");
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(expect.anything(), 11, 7, [
      "Administrador",
    ]);
    expect(exportarDatosCliente).not.toHaveBeenCalled();
  });

  it("returns 404 when the client is not the tenant's (foreign id looks missing)", async () => {
    (exportarDatosCliente as jest.Mock).mockResolvedValue({
      ok: false,
      code: "CLIENTE_NO_ENCONTRADO",
      message: "El cliente no existe en la empresa",
    });
    const res = await llamar("123");
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).error.code).toBe("CLIENTE_NO_ENCONTRADO");
    expect(exportarDatosCliente).toHaveBeenCalledWith(expect.anything(), ctx, { id: 123 });
  });

  it.each(["abc", "0", "-3", "1.5", "99999999999", ""])(
    "returns 404 for the malformed id %p without reading",
    async (id) => {
      const res = await llamar(id);
      expect(res.status).toBe(404);
      expect((await res.json()).error.code).toBe("CLIENTE_NO_ENCONTRADO");
      expect(exportarDatosCliente).not.toHaveBeenCalled();
    },
  );

  it("returns the JSON file for an admin with no-store and an id-only filename", async () => {
    const res = await llamar("5");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toBe('attachment; filename="cliente-5-datos.json"');
    expect(disposition).not.toContain("Mar");
    expect(disposition).not.toContain("Pérez");

    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.slice(0, 3)).not.toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(JSON.parse(new TextDecoder("utf-8").decode(bytes))).toEqual(exportacion);
    expect(exportarDatosCliente).toHaveBeenCalledWith(expect.anything(), ctx, { id: 5 });
  });
});
