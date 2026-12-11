/**
 * Unit — `/suscripcion/exportar-datos` route handler (billing PR3b). Collaborators
 * are mocked (no DB, no auth); fflate is real so the ZIP itself is verified.
 * Transport contract: 401 without a session, 403 for a non-admin BEFORE any read,
 * 200 = no-store ZIP with an id-only filename and a UTF-8 manifest without BOM.
 */

import { GET } from "./route";
import { unzipSync } from "fflate";
import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { tieneRolPermitidoEnTx } from "@/modules/tenant/infrastructure/usuario-repository";
import { exportarDatosEmpresa } from "@/modules/suscripciones/application/exportar-datos-empresa";
import {
  FORMATO_EXPORTACION_EMPRESA,
  nombreArchivoExportacionEmpresa,
} from "@/modules/suscripciones/domain/exportar-empresa";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn((_ctx: unknown, fn: (t: unknown) => Promise<unknown>) => fn({})),
}));
jest.mock("@/modules/tenant/infrastructure/usuario-repository", () => ({
  tieneRolPermitidoEnTx: jest.fn(),
}));
jest.mock("@/modules/suscripciones/application/exportar-datos-empresa", () => ({
  exportarDatosEmpresa: jest.fn(),
}));

const ctx = { empresaId: 7, sucursalId: 3, usuarioId: 11, esAdmin: true };

const exportacion = {
  manifest: {
    formato: FORMATO_EXPORTACION_EMPRESA,
    version: 1,
    generadoEn: "2026-12-11T03:00:00.000Z",
    empresaId: 7,
    limitePorDataset: 1000,
    truncado: { clientes: false },
    conteos: { clientes: 1 },
  },
  datasets: {
    empresa: { id: 7 },
    clientes: [{ id: 5 }],
    suscripciones: [],
  },
};

function llamar() {
  return GET();
}

beforeEach(() => {
  jest.clearAllMocks();
  (createClient as jest.Mock).mockResolvedValue({});
  (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctx);
  (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
  (exportarDatosEmpresa as jest.Mock).mockResolvedValue(exportacion);
});

describe("GET /suscripcion/exportar-datos", () => {
  it("returns 401 without a session and reads nothing", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);
    const res = await llamar();
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("SESION_INVALIDA");
    expect(tieneRolPermitidoEnTx).not.toHaveBeenCalled();
    expect(exportarDatosEmpresa).not.toHaveBeenCalled();
  });

  it("returns 403 for a non-admin before the use case runs", async () => {
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);
    const res = await llamar();
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).error.code).toBe("SUSCRIPCION_NO_AUTORIZADO");
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(expect.anything(), 11, 7, [
      "Administrador",
    ]);
    expect(exportarDatosEmpresa).not.toHaveBeenCalled();
  });

  it("returns a no-store ZIP with an id-only filename and an unzip-able manifest", async () => {
    const res = await llamar();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-type")).toBe("application/zip");
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toBe(
      `attachment; filename="${nombreArchivoExportacionEmpresa(7)}"`,
    );
    expect(disposition).not.toContain("Ferreter");

    const bytes = new Uint8Array(await res.arrayBuffer());
    const archivos = unzipSync(bytes);
    expect(Object.keys(archivos)).toEqual(
      expect.arrayContaining(["manifest.json", "clientes.json", "suscripcion.json"]),
    );
    const manifest = JSON.parse(
      new TextDecoder("utf-8").decode(archivos["manifest.json"]),
    );
    expect(manifest.formato).toBe(FORMATO_EXPORTACION_EMPRESA);
    expect(manifest.empresaId).toBe(7);
    const clientes = JSON.parse(
      new TextDecoder("utf-8").decode(archivos["clientes.json"]),
    );
    expect(clientes).toEqual([{ id: 5 }]);
    expect(exportarDatosEmpresa).toHaveBeenCalledWith(expect.anything(), ctx);
  });
});
