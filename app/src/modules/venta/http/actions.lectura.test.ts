/**
 * `consultarFacturaParaImpresionAction` (factura-pdf-qr T6): the public QR link is minted on
 * the SERVER from the env config. Flag OFF = the same view fields as before plus a null link.
 * Use-case/DB are mocked (mock-DTO-contract pattern, see actions.test.ts).
 */

import { consultarFacturaParaImpresionAction } from "./actions.lectura";
import { consultarFacturaParaImpresion } from "../application/consultar-factura-impresion";
import { leerSucursalDeFacturaEnTx, tieneRolPermitidoEnTx } from "../infrastructure/venta-repository";
import { verificarSegmentoEnlace } from "../domain/factura-enlace";
import { cargarConfigEnlace } from "@/lib/factura-enlace-config";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(),
}));
jest.mock("../application/venta-service", () => ({
  listarVentas: jest.fn(),
  obtenerVenta: jest.fn(),
}));
jest.mock("../application/consultar-factura-impresion", () => ({
  consultarFacturaParaImpresion: jest.fn(),
}));
jest.mock("../infrastructure/venta-repository", () => ({
  tieneRolPermitidoEnTx: jest.fn(),
  leerSucursalDeFacturaEnTx: jest.fn(),
}));

import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";

const ctx = { empresaId: 5, sucursalId: 9, usuarioId: 3, esAdmin: false };
const K1 = Buffer.alloc(32, 7).toString("base64url");
const VISTA = { facturaId: 1234, ncf: "B0200000522", total: "294.00", saldo: null };
const ENV_KEYS = [
  "FACTURA_PDF_PUBLICO",
  "FACTURA_LINK_KEY_VERSION",
  "FACTURA_LINK_KEY_V1",
  "APP_PUBLIC_ORIGIN",
];
const envOriginal = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function fijarEnv(valores: Record<string, string | undefined>) {
  for (const k of ENV_KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(valores)) if (v !== undefined) process.env[k] = v;
}

const ENV_ACTIVO = {
  FACTURA_PDF_PUBLICO: "true",
  FACTURA_LINK_KEY_VERSION: "v1",
  FACTURA_LINK_KEY_V1: K1,
  APP_PUBLIC_ORIGIN: "https://systemfact.vercel.app",
};

beforeEach(() => {
  jest.resetAllMocks();
  fijarEnv({});
  (createClient as jest.Mock).mockResolvedValue({});
  (withTenantTransaction as jest.Mock).mockImplementation(
    (_c: unknown, fn: (t: unknown) => Promise<unknown>) => fn({}),
  );
  (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctx);
  (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
  (consultarFacturaParaImpresion as jest.Mock).mockResolvedValue({ ok: true, data: VISTA });
  // The invoice belongs to branch 11 while the reprinting user is pinned to branch 9.
  (leerSucursalDeFacturaEnTx as jest.Mock).mockResolvedValue(11);
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (envOriginal[k] === undefined) delete process.env[k];
    else process.env[k] = envOriginal[k];
  }
});

describe("consultarFacturaParaImpresionAction — QR público (T6)", () => {
  it("PRESERVE: flag OFF returns exactly the use-case view fields, link null", async () => {
    const r = await consultarFacturaParaImpresionAction({ facturaId: 1234 });
    expect(r).toEqual({ ok: true, data: { ...VISTA, enlaceQrPublico: null } });
    expect(consultarFacturaParaImpresion).toHaveBeenCalledWith(expect.anything(), ctx, { facturaId: 1234 }, true);
  });

  it("flag ON + valid keys + origin: link verifies and decodes to the tenant-scoped ids", async () => {
    fijarEnv(ENV_ACTIVO);
    const r = await consultarFacturaParaImpresionAction({ facturaId: 1234 });
    if (!r.ok) throw new Error("expected ok");
    const url = r.data.enlaceQrPublico;
    expect(url).not.toBeNull();
    expect(url!.startsWith("https://systemfact.vercel.app/f/")).toBe(true);
    const cfg = cargarConfigEnlace(process.env);
    if (cfg.estado !== "activo") throw new Error("expected activo");
    expect(verificarSegmentoEnlace(url!.slice("https://systemfact.vercel.app/f/".length), cfg.claves)).toEqual({
      ok: true,
      empresaId: 5,
      sucursalId: 11, // the INVOICE's branch, not the user's ctx branch (9)
      facturaId: 1234,
    });
    expect(JSON.stringify(r)).not.toContain(K1);
  });

  it("flag ON but the invoice branch cannot be read => null (old QR), never a link with the user's branch", async () => {
    fijarEnv(ENV_ACTIVO);
    (leerSucursalDeFacturaEnTx as jest.Mock).mockResolvedValue(null);
    const r = await consultarFacturaParaImpresionAction({ facturaId: 1234 });
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.enlaceQrPublico).toBeNull();
  });

  it("flag OFF does not even read the invoice branch", async () => {
    fijarEnv({});
    const r = await consultarFacturaParaImpresionAction({ facturaId: 1234 });
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.enlaceQrPublico).toBeNull();
    expect(leerSucursalDeFacturaEnTx).not.toHaveBeenCalled();
  });

  it("flag ON + bad key => null (old QR)", async () => {
    fijarEnv({ ...ENV_ACTIVO, FACTURA_LINK_KEY_V1: "short" });
    const r = await consultarFacturaParaImpresionAction({ facturaId: 1234 });
    expect(r).toEqual({ ok: true, data: { ...VISTA, enlaceQrPublico: null } });
  });

  it("flag ON + missing/bad origin => null (old QR)", async () => {
    fijarEnv({ ...ENV_ACTIVO, APP_PUBLIC_ORIGIN: undefined });
    expect(await consultarFacturaParaImpresionAction({ facturaId: 1234 })).toEqual({
      ok: true,
      data: { ...VISTA, enlaceQrPublico: null },
    });
    fijarEnv({ ...ENV_ACTIVO, APP_PUBLIC_ORIGIN: "http://evil.example" });
    expect(await consultarFacturaParaImpresionAction({ facturaId: 1234 })).toEqual({
      ok: true,
      data: { ...VISTA, enlaceQrPublico: null },
    });
  });

  it("PRESERVE: role gate still denies and mints nothing", async () => {
    fijarEnv(ENV_ACTIVO);
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);
    const r = await consultarFacturaParaImpresionAction({ facturaId: 1234 });
    expect(r.ok).toBe(false);
    expect(consultarFacturaParaImpresion).not.toHaveBeenCalled();
  });

  it("PRESERVE: a use-case failure is relayed and no link is minted", async () => {
    fijarEnv(ENV_ACTIVO);
    (consultarFacturaParaImpresion as jest.Mock).mockResolvedValue({
      ok: false,
      code: "FACTURA_NO_ENCONTRADA",
      message: "Factura no encontrada",
    });
    const r = await consultarFacturaParaImpresionAction({ facturaId: 1234 });
    expect(r).toEqual({ ok: false, error: { code: "FACTURA_NO_ENCONTRADA", message: "Factura no encontrada" } });
  });
});
