/**
 * Unit — revocar enlace público de factura (factura-pdf-qr T7, S7/S12).
 *
 * Ports are mocked (venta/audit repositories); the contract pinned here is the
 * authorization order (admin gate BEFORE any read or write), the typed results,
 * the idempotent second call and the audit row written exactly once.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { FACTURA_NO_ENCONTRADA } from "../domain/errors";
import {
  consultarEstadoEnlaceFactura,
  revocarEnlaceFactura,
} from "./revocar-enlace-factura";
import { tieneRolPermitidoEnTx } from "../infrastructure/venta-repository";
import {
  enlaceRevocadoEnTx,
  revocarEnlaceFacturaEnTx,
} from "../infrastructure/factura-enlace-repository";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";

jest.mock("../infrastructure/venta-repository", () => ({
  tieneRolPermitidoEnTx: jest.fn(),
}));
jest.mock("../infrastructure/factura-enlace-repository", () => ({
  revocarEnlaceFacturaEnTx: jest.fn(),
  enlaceRevocadoEnTx: jest.fn(),
}));
jest.mock("@/modules/auditoria/application/auditoria-write-port", () => ({
  registrarEventoAuditoriaEnTx: jest.fn(),
}));

const mockRol = jest.mocked(tieneRolPermitidoEnTx);
const mockRevocar = jest.mocked(revocarEnlaceFacturaEnTx);
const mockRevocado = jest.mocked(enlaceRevocadoEnTx);
const mockAudit = jest.mocked(registrarEventoAuditoriaEnTx);

const tx = {} as PrismaTx;
const ctx: TenantCtx = { empresaId: 7, sucursalId: 3, usuarioId: 11, esAdmin: true };

beforeEach(() => {
  jest.resetAllMocks();
  mockRol.mockResolvedValue(true);
  mockAudit.mockResolvedValue(undefined);
});

describe("revocarEnlaceFactura", () => {
  it("admin: revokes, reports it was not already revoked and writes ONE audit row", async () => {
    mockRevocar.mockResolvedValue({ encontrada: true, sucursalId: 3, creada: true });

    const r = await revocarEnlaceFactura(tx, ctx, { facturaId: 42 });

    expect(r).toEqual({ ok: true, data: { facturaId: 42, yaRevocado: false } });
    expect(mockRol).toHaveBeenCalledWith(tx, 11, 7, ["Administrador"]);
    expect(mockRevocar).toHaveBeenCalledWith(tx, ctx, 42);
    expect(mockAudit).toHaveBeenCalledTimes(1);
    expect(mockAudit).toHaveBeenCalledWith(tx, ctx, {
      accion: "ACTUALIZAR",
      entidad: "FacturaEnlace",
      idEntidad: "42",
      sucursalId: 3,
      valorAnterior: null,
      valorNuevo: JSON.stringify({ enlacePublico: "REVOCADO" }),
    });
  });

  it("non-admin: NO_AUTORIZADO with ZERO reads/writes of the invoice and no audit", async () => {
    mockRol.mockResolvedValue(false);

    const r = await revocarEnlaceFactura(tx, ctx, { facturaId: 42 });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("NO_AUTORIZADO");
    expect(r.message).toBe("No tiene permisos para revocar el enlace público");
    expect(mockRevocar).not.toHaveBeenCalled();
    expect(mockRevocado).not.toHaveBeenCalled();
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("a ctx flag esAdmin=true does NOT bypass the role lookup (roles come from the DB)", async () => {
    mockRol.mockResolvedValue(false);
    const r = await revocarEnlaceFactura(tx, { ...ctx, esAdmin: true }, { facturaId: 1 });
    expect(r.ok).toBe(false);
    expect(mockRevocar).not.toHaveBeenCalled();
  });

  it("unknown / foreign invoice: FACTURA_NO_ENCONTRADA, no audit", async () => {
    mockRevocar.mockResolvedValue({ encontrada: false });

    const r = await revocarEnlaceFactura(tx, ctx, { facturaId: 999 });

    expect(r).toEqual({
      ok: false,
      code: FACTURA_NO_ENCONTRADA,
      message: "Factura no encontrada",
    });
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("idempotent: a second revoke succeeds with yaRevocado=true and writes NO second audit row", async () => {
    mockRevocar.mockResolvedValueOnce({ encontrada: true, sucursalId: 3, creada: true });
    mockRevocar.mockResolvedValueOnce({ encontrada: true, sucursalId: 3, creada: false });

    const primera = await revocarEnlaceFactura(tx, ctx, { facturaId: 42 });
    const segunda = await revocarEnlaceFactura(tx, ctx, { facturaId: 42 });

    expect(primera).toEqual({ ok: true, data: { facturaId: 42, yaRevocado: false } });
    expect(segunda).toEqual({ ok: true, data: { facturaId: 42, yaRevocado: true } });
    expect(mockAudit).toHaveBeenCalledTimes(1);
  });

  it("an audit failure propagates (rolls the owning transaction back), never swallowed", async () => {
    mockRevocar.mockResolvedValue({ encontrada: true, sucursalId: 3, creada: true });
    mockAudit.mockRejectedValue(new Error("audit down"));

    await expect(revocarEnlaceFactura(tx, ctx, { facturaId: 42 })).rejects.toThrow("audit down");
  });
});

describe("consultarEstadoEnlaceFactura", () => {
  it("non-admin: { esAdmin:false, revocado:false } without touching the revocation table", async () => {
    mockRol.mockResolvedValue(false);

    const r = await consultarEstadoEnlaceFactura(tx, ctx, { facturaId: 42 });

    expect(r).toEqual({ esAdmin: false, revocado: false });
    expect(mockRevocado).not.toHaveBeenCalled();
  });

  it("admin: reports the stored revoked state", async () => {
    mockRevocado.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    expect(await consultarEstadoEnlaceFactura(tx, ctx, { facturaId: 42 })).toEqual({
      esAdmin: true,
      revocado: true,
    });
    expect(await consultarEstadoEnlaceFactura(tx, ctx, { facturaId: 43 })).toEqual({
      esAdmin: true,
      revocado: false,
    });
    expect(mockRevocado).toHaveBeenCalledWith(tx, ctx, 42);
  });
});
