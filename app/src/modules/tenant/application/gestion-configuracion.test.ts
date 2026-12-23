/**
 * Unit tests — `guardarTasasItbis` (feature itbis-tasas-edit) against mocked
 * repositories. The real-DB behavior (RLS, window semantics, audit persistence)
 * lives in `src/integration/config-tasas-edit.integration.test.ts`.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "../domain/tenant";
import { guardarTasasItbis } from "./gestion-configuracion";
import {
  leerTasaItbisConfigEnTx,
  leerTasasItbisEnUsoEnTx,
} from "../infrastructure/administracion-config-repository";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";

// The write-path repository functions run their REAL logic against the mocked
// PrismaTx (they are the behavior under test after the ADR-013 refactor); only
// the two reads stay jest.fn() so tests set the visible row and usage counts.
jest.mock("../infrastructure/administracion-config-repository", () => ({
  ...jest.requireActual("../infrastructure/administracion-config-repository"),
  leerTasaItbisConfigEnTx: jest.fn(),
  leerTasasItbisEnUsoEnTx: jest.fn(),
}));
jest.mock("@/modules/auditoria/application/auditoria-write-port", () => ({
  registrarEventoAuditoriaEnTx: jest.fn(),
}));
// The EMPRESA anchor is a raw-SQL infrastructure primitive; the unit layer
// mocks it and pins the CALL ORDER (design D12: the lock must precede the
// `actual` read). The real two-transaction behavior lives in
// itbis-primera-ventana.integration.test.ts.
jest.mock("../infrastructure/empresa-lock", () => ({
  bloquearEmpresaEnTx: jest.fn(),
}));

import { bloquearEmpresaEnTx } from "../infrastructure/empresa-lock";

const ctx: TenantCtx = { empresaId: 1, sucursalId: 2, usuarioId: 3, esAdmin: true };
const tx = {} as unknown as PrismaTx;
const AHORA = new Date("2026-11-16T12:00:00.000Z");

const filaActual = (valor = "18,16,0", version = 1) => ({
  id: 15,
  valor,
  vigenciaInicio: new Date("2000-01-01T00:00:00.000Z"),
  vigenciaFin: new Date("2099-12-31T23:59:59.000Z"),
  version,
});

beforeEach(() => {
  jest.clearAllMocks();
  (leerTasaItbisConfigEnTx as jest.Mock).mockResolvedValue(filaActual());
  (leerTasasItbisEnUsoEnTx as jest.Mock).mockResolvedValue([]);
});

describe("guardarTasasItbis", () => {
  it("refuses a list that fails the shared parser with TEN_TASA_ITBIS_INVALIDA", async () => {
    const r = await guardarTasasItbis(tx, ctx, "18,,16", AHORA);
    expect(!r.ok && r.code).toBe("TEN_TASA_ITBIS_INVALIDA");
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  });

  it("refuses a duplicate rate with TEN_TASA_ITBIS_INVALIDA", async () => {
    const r = await guardarTasasItbis(tx, ctx, "18,18,0", AHORA);
    expect(!r.ok && r.code).toBe("TEN_TASA_ITBIS_INVALIDA");
  });

  it("is a no-op (no write, no audit) when the set is unchanged", async () => {
    const r = await guardarTasasItbis(tx, ctx, "16,18,0", AHORA);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.cambioAplicado).toBe(false);
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  });

  it("takes the EMPRESA row lock BEFORE reading the current window (design D12)", async () => {
    (tx.configuracionEmpresa as unknown as Record<string, unknown>) = {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 99 }),
      findFirst: jest.fn().mockResolvedValue(null),
    };
    const r = await guardarTasasItbis(tx, ctx, "18,16,0,7", AHORA);
    expect(r.ok).toBe(true);
    expect(bloquearEmpresaEnTx).toHaveBeenCalledWith(tx, ctx.empresaId);
    expect(bloquearEmpresaEnTx).toHaveBeenCalledTimes(1);
    // The anchor is the FIRST statement: no read (and no write) runs without it.
    expect((bloquearEmpresaEnTx as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (leerTasaItbisConfigEnTx as jest.Mock).mock.invocationCallOrder[0],
    );
  });

  it("a pure parse failure never reaches the lock (no read, no write)", async () => {
    const r = await guardarTasasItbis(tx, ctx, "18,,16", AHORA);
    expect(!r.ok && r.code).toBe("TEN_TASA_ITBIS_INVALIDA");
    expect(bloquearEmpresaEnTx).not.toHaveBeenCalled();
    expect(leerTasaItbisConfigEnTx).not.toHaveBeenCalled();
  });

  it("closes the current row (version-checked) and opens the new one", async () => {
    (tx.configuracionEmpresa as unknown as Record<string, unknown>) = {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 99 }),
      findFirst: jest.fn().mockResolvedValue(null),
    };
    const r = await guardarTasasItbis(tx, ctx, "18,16,0,7", AHORA);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.cambioAplicado).toBe(true);
    expect(r.data.valor).toBe("18,16,0,7");
    expect(tx.configuracionEmpresa.updateMany).toHaveBeenCalledWith({
      where: { id: 15, empresaId: 1, version: 1 },
      data: { vigenciaFin: AHORA, version: { increment: 1 } },
    });
    expect(tx.configuracionEmpresa.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          empresaId: 1,
          clave: "TASA_ITBIS",
          valor: "18,16,0,7",
          vigenciaInicio: AHORA,
        }),
      }),
    );
    expect(registrarEventoAuditoriaEnTx).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({
        accion: "ACTUALIZAR",
        entidad: "ConfiguracionEmpresa",
        sucursalId: null,
      }),
    );
  });

  it("distinguishes an authorization denial from a race (row unchanged)", async () => {
    (tx.configuracionEmpresa as unknown as Record<string, unknown>) = {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn().mockResolvedValue({ version: 1 }), // row still there, unchanged
      create: jest.fn(),
    };
    const r = await guardarTasasItbis(tx, ctx, "7", AHORA);
    expect(!r.ok && r.code).toBe("TEN_OPS_NO_AUTORIZADO");
    expect(tx.configuracionEmpresa.create).not.toHaveBeenCalled();
  });

  it("returns TEN_CONCURRENCIA_CONFLICTO when the version check loses the race", async () => {
    (tx.configuracionEmpresa as unknown as Record<string, unknown>) = {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn().mockResolvedValue({ version: 2 }), // someone else changed it
      create: jest.fn(),
    };
    const r = await guardarTasasItbis(tx, ctx, "7", AHORA);
    expect(!r.ok && r.code).toBe("TEN_CONCURRENCIA_CONFLICTO");
    expect(tx.configuracionEmpresa.create).not.toHaveBeenCalled();
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  });

  it("steps the new row's vigenciaInicio past an occupied instant", async () => {
    (tx.configuracionEmpresa as unknown as Record<string, unknown>) = {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 99 }),
      // One query: the latest vigenciaInicio >= AHORA is AHORA itself, so the
      // free instant is 1 ms past it (vigenciaInicioLibreTasaItbisEnTx).
      findFirst: jest.fn().mockResolvedValue({ vigenciaInicio: AHORA }),
    };
    await guardarTasasItbis(tx, ctx, "7", AHORA);
    expect(tx.configuracionEmpresa.findFirst).toHaveBeenCalledTimes(1);
    expect(tx.configuracionEmpresa.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vigenciaInicio: new Date(AHORA.getTime() + 1),
        }),
      }),
    );
  });

  it("handles an empresa with no TASA_ITBIS row yet (opens the first one)", async () => {
    (leerTasaItbisConfigEnTx as jest.Mock).mockResolvedValue(null);
    (tx.configuracionEmpresa as unknown as Record<string, unknown>) = {
      updateMany: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 99 }),
      findFirst: jest.fn().mockResolvedValue(null),
    };
    const r = await guardarTasasItbis(tx, ctx, "18,16,0", AHORA);
    expect(r.ok).toBe(true);
    expect(tx.configuracionEmpresa.updateMany).not.toHaveBeenCalled();
    expect(registrarEventoAuditoriaEnTx).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({ valorAnterior: null }),
    );
  });
});

describe("guardarTasasItbis: removing a rate that products still use (audit PR-7 S2)", () => {
  const enUso = (tasaItbis: string, productos: number) => ({
    tasaItbis,
    vigenteDesde: new Date("2026-01-01T04:00:00.000Z"),
    vigenteHasta: null,
    productos,
  });
  const txConEscritura = () => {
    (tx.configuracionEmpresa as unknown as Record<string, unknown>) = {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 99 }),
      findFirst: jest.fn().mockResolvedValue(null),
    };
  };

  it("refuses with TEN_TASA_ITBIS_EN_USO and the total over every window, writing nothing", async () => {
    txConEscritura();
    (leerTasasItbisEnUsoEnTx as jest.Mock).mockResolvedValue([enUso("18.00", 2), enUso("18.00", 1)]);
    const r = await guardarTasasItbis(tx, ctx, "16,0", AHORA);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("TEN_TASA_ITBIS_EN_USO");
    expect(r.message).toBe("3 productos todavía usan la tasa 18 %");
    expect(tx.configuracionEmpresa.updateMany).not.toHaveBeenCalled();
    expect(tx.configuracionEmpresa.create).not.toHaveBeenCalled();
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
    expect(leerTasasItbisEnUsoEnTx).toHaveBeenCalledWith(tx, ctx.empresaId);
  });

  it("uses the singular for one product", async () => {
    txConEscritura();
    (leerTasasItbisEnUsoEnTx as jest.Mock).mockResolvedValue([enUso("16.00", 1)]);
    const r = await guardarTasasItbis(tx, ctx, "18,0", AHORA);
    expect(!r.ok && r.message).toBe("1 producto todavía usa la tasa 16 %");
  });

  it("allows removing a rate no product uses", async () => {
    txConEscritura();
    (leerTasasItbisEnUsoEnTx as jest.Mock).mockResolvedValue([enUso("18.00", 3)]);
    const r = await guardarTasasItbis(tx, ctx, "18,16", AHORA);
    expect(r.ok).toBe(true);
    expect(tx.configuracionEmpresa.updateMany).toHaveBeenCalledTimes(1);
  });

  it("does not consult usage when nothing is removed (additions only)", async () => {
    txConEscritura();
    const r = await guardarTasasItbis(tx, ctx, "18,16,0,7", AHORA);
    expect(r.ok).toBe(true);
    expect(leerTasasItbisEnUsoEnTx).not.toHaveBeenCalled();
  });
});
