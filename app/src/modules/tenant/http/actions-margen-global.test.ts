/**
 * Unit tests — `editarMargenGlobalAction` boundary (feature pricing-margin T3):
 * the Administrador role check runs INSIDE the tenant transaction, a refusal
 * short-circuits before the use case, and transport/session/validation shapes
 * map to their stable codes. The DB RLS wall is proven by
 * `src/integration/margen-global-edit.integration.test.ts`.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { editarMargenGlobalAction } from "./actions.configuracion";
import { guardarMargenGlobal } from "../application/gestion-margen-global";
import { tieneRolPermitidoEnTx } from "../infrastructure/usuario-repository";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(),
}));
jest.mock("../infrastructure/usuario-repository", () => ({
  tieneRolPermitidoEnTx: jest.fn(),
}));
jest.mock("../application/gestion-configuracion", () => ({
  guardarTasasItbis: jest.fn(),
}));
jest.mock("../application/gestion-margen-global", () => ({
  guardarMargenGlobal: jest.fn(),
}));

const ctx: TenantCtx = { empresaId: 1, sucursalId: 2, usuarioId: 3, esAdmin: true };
const tx = {} as unknown as PrismaTx;

beforeEach(() => {
  jest.clearAllMocks();
  const { getCurrentTenantContext } = jest.requireMock(
    "@/modules/tenant/infrastructure/tenant-runtime",
  ) as { getCurrentTenantContext: jest.Mock };
  getCurrentTenantContext.mockResolvedValue(ctx);
  const { withTenantTransaction } = jest.requireMock(
    "@/modules/tenant/infrastructure/withTenantTransaction",
  ) as { withTenantTransaction: jest.Mock };
  withTenantTransaction.mockImplementation(
    (_ctx: TenantCtx, fn: (t: PrismaTx) => unknown) => fn(tx),
  );
  (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
});

describe("editarMargenGlobalAction", () => {
  it.each([
      [{ valor: 30, versionEsperada: null }],
      [{ versionEsperada: null }],
      [{ valor: "30" }],
      [{ valor: "30", versionEsperada: "1" }],
      [{ valor: "30", versionEsperada: 1.5 }],
      [{ valor: "x".repeat(256), versionEsperada: null }],
      ["x"],
    ])(
    "refuses the malformed transport shape %j with VALIDATION_ERROR before any read",
    async (input) => {
      const r = await editarMargenGlobalAction(input);
      expect(!r.ok && r.error.code).toBe("VALIDATION_ERROR");
      expect(tieneRolPermitidoEnTx).not.toHaveBeenCalled();
      expect(guardarMargenGlobal).not.toHaveBeenCalled();
    },
  );

  it("refuses an invalid session with SESION_INVALIDA", async () => {
    const { getCurrentTenantContext } = jest.requireMock(
      "@/modules/tenant/infrastructure/tenant-runtime",
    ) as { getCurrentTenantContext: jest.Mock };
    getCurrentTenantContext.mockResolvedValue(null);
    const r = await editarMargenGlobalAction({ valor: "30", versionEsperada: 1 });
    expect(!r.ok && r.error.code).toBe("SESION_INVALIDA");
    expect(guardarMargenGlobal).not.toHaveBeenCalled();
  });

  it("THE GATE: refuses a non-Administrador with TEN_OPS_NO_AUTORIZADO before the use case", async () => {
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);
    const r = await editarMargenGlobalAction({ valor: "30", versionEsperada: 1 });
    expect(!r.ok && r.error.code).toBe("TEN_OPS_NO_AUTORIZADO");
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(tx, ctx.usuarioId, ctx.empresaId, [
      "Administrador",
    ]);
    expect(guardarMargenGlobal).not.toHaveBeenCalled();
  });

  it("delegates a value to the use case with the session context when authorized", async () => {
    (guardarMargenGlobal as jest.Mock).mockResolvedValue({
      ok: true,
      data: { valor: "30", cambioAplicado: true },
    });
    const r = await editarMargenGlobalAction({ valor: "30", versionEsperada: 1 });
    expect(r).toEqual({ ok: true, data: { valor: "30", cambioAplicado: true } });
    expect(guardarMargenGlobal).toHaveBeenCalledWith(tx, ctx, "30", 1);
  });

  it("delegates null (clear) to the use case", async () => {
    (guardarMargenGlobal as jest.Mock).mockResolvedValue({
      ok: true,
      data: { valor: null, cambioAplicado: true },
    });
    const r = await editarMargenGlobalAction({ valor: null, versionEsperada: null });
    expect(r.ok).toBe(true);
    expect(guardarMargenGlobal).toHaveBeenCalledWith(tx, ctx, null, null);
  });

  it("forwards both fields (value and expected version) to the use case", async () => {
    (guardarMargenGlobal as jest.Mock).mockResolvedValue({
      ok: true,
      data: { valor: "35", cambioAplicado: true },
    });
    await editarMargenGlobalAction({ valor: "35", versionEsperada: 4 });
    expect(guardarMargenGlobal).toHaveBeenCalledWith(tx, ctx, "35", 4);
  });

  it("passes the margin conflict through as its stable code", async () => {
    (guardarMargenGlobal as jest.Mock).mockResolvedValue({
      ok: false,
      code: "TEN_MARGEN_GLOBAL_CONFLICTO",
      message: "conflicto",
    });
    const r = await editarMargenGlobalAction({ valor: "35", versionEsperada: 1 });
    expect(!r.ok && r.error.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
  });

  it("passes the use case's typed refusal through as the stable code", async () => {
    (guardarMargenGlobal as jest.Mock).mockResolvedValue({
      ok: false,
      code: "TEN_MARGEN_GLOBAL_INVALIDO",
      message: "msg",
    });
    const r = await editarMargenGlobalAction({ valor: "1000", versionEsperada: null });
    expect(!r.ok && r.error.code).toBe("TEN_MARGEN_GLOBAL_INVALIDO");
  });
});
