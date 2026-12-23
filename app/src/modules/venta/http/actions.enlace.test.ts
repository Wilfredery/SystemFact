/**
 * Unit — enlace público Server Actions (factura-pdf-qr T7): validation, session,
 * tenant wrapping and pure delegation (the role gate lives in the use case).
 */

import {
  consultarEstadoEnlaceFacturaAction,
  revocarEnlaceFacturaAction,
} from "./actions.enlace";
import {
  consultarEstadoEnlaceFactura,
  revocarEnlaceFactura,
} from "../application/revocar-enlace-factura";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(),
}));
jest.mock("../application/revocar-enlace-factura", () => ({
  revocarEnlaceFactura: jest.fn(),
  consultarEstadoEnlaceFactura: jest.fn(),
}));

import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";

const ctx = { empresaId: 1, sucursalId: 2, usuarioId: 3, esAdmin: true };
const fakeTx = { marca: "tx" };

beforeEach(() => {
  jest.resetAllMocks();
  (createClient as jest.Mock).mockResolvedValue({});
  (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctx);
  (withTenantTransaction as jest.Mock).mockImplementation(
    (_c: unknown, fn: (t: unknown) => Promise<unknown>) => fn(fakeTx),
  );
});

describe("revocarEnlaceFacturaAction", () => {
  it.each([
    [{}],
    [{ facturaId: 0 }],
    [{ facturaId: -4 }],
    [{ facturaId: 1.5 }],
    [{ facturaId: "7" }],
    [{ facturaId: 7, extra: true }],
    [null],
    ["7"],
  ])("rejects invalid input %j with VALIDATION_ERROR before any session or DB work", async (input) => {
    const r = await revocarEnlaceFacturaAction(input);
    expect(r).toEqual({
      ok: false,
      error: { code: "VALIDATION_ERROR", message: "Datos de entrada inválidos" },
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(withTenantTransaction).not.toHaveBeenCalled();
    expect(revocarEnlaceFactura).not.toHaveBeenCalled();
  });

  it("no session: SESION_INVALIDA, no transaction", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);
    const r = await revocarEnlaceFacturaAction({ facturaId: 7 });
    expect(r).toEqual({
      ok: false,
      error: { code: "SESION_INVALIDA", message: "Sesión no válida o expirada" },
    });
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });

  it("delegates inside withTenantTransaction with the resolved ctx and returns the data", async () => {
    (revocarEnlaceFactura as jest.Mock).mockResolvedValue({
      ok: true,
      data: { facturaId: 7, yaRevocado: false },
    });

    const r = await revocarEnlaceFacturaAction({ facturaId: 7 });

    expect(r).toEqual({ ok: true, data: { facturaId: 7, yaRevocado: false } });
    expect(withTenantTransaction).toHaveBeenCalledTimes(1);
    expect((withTenantTransaction as jest.Mock).mock.calls[0]?.[0]).toBe(ctx);
    expect(revocarEnlaceFactura).toHaveBeenCalledWith(fakeTx, ctx, { facturaId: 7 });
  });

  it("maps a use-case refusal into the action error envelope unchanged", async () => {
    (revocarEnlaceFactura as jest.Mock).mockResolvedValue({
      ok: false,
      code: "NO_AUTORIZADO",
      message: "No tiene permisos para revocar el enlace público",
    });

    const r = await revocarEnlaceFacturaAction({ facturaId: 7 });

    expect(r).toEqual({
      ok: false,
      error: { code: "NO_AUTORIZADO", message: "No tiene permisos para revocar el enlace público" },
    });
  });
});

describe("consultarEstadoEnlaceFacturaAction", () => {
  it("validates the input and never opens a transaction on bad shape", async () => {
    const r = await consultarEstadoEnlaceFacturaAction({ facturaId: "x" });
    expect(r.ok).toBe(false);
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });

  it("returns { esAdmin, revocado } from the use case", async () => {
    (consultarEstadoEnlaceFactura as jest.Mock).mockResolvedValue({ esAdmin: true, revocado: true });

    const r = await consultarEstadoEnlaceFacturaAction({ facturaId: 7 });

    expect(r).toEqual({ ok: true, data: { esAdmin: true, revocado: true } });
    expect(consultarEstadoEnlaceFactura).toHaveBeenCalledWith(fakeTx, ctx, { facturaId: 7 });
  });
});
