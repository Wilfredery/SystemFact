/**
 * Unit tests — `guardarMargenGlobal` (feature pricing-margin T3, S3/S8)
 * against a mocked repository. The query shapes are pinned in
 * `infrastructure/administracion-margen-global-repository.test.ts`; real-DB
 * behavior (RLS, windows, audit rows) lives in
 * `src/integration/margen-global-edit.integration.test.ts`.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "../domain/tenant";
import { guardarMargenGlobal } from "./gestion-margen-global";
import {
  bloquearMargenGlobalEnTx,
  cerrarVentanaMargenGlobalEnTx,
  crearFilaMargenGlobalEnTx,
  leerMargenGlobalVigenteParaEscrituraEnTx,
  siguienteVersionMargenGlobalEnTx,
  vigenciaInicioLibreMargenGlobalEnTx,
} from "../infrastructure/administracion-config-repository";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";

jest.mock("../infrastructure/administracion-config-repository", () => ({
  bloquearMargenGlobalEnTx: jest.fn(),
  leerMargenGlobalVigenteParaEscrituraEnTx: jest.fn(),
  cerrarVentanaMargenGlobalEnTx: jest.fn(),
  vigenciaInicioLibreMargenGlobalEnTx: jest.fn(),
  crearFilaMargenGlobalEnTx: jest.fn(),
  siguienteVersionMargenGlobalEnTx: jest.fn(),
}));
jest.mock("@/modules/auditoria/application/auditoria-write-port", () => ({
  registrarEventoAuditoriaEnTx: jest.fn(),
}));

const ctx: TenantCtx = { empresaId: 1, sucursalId: 2, usuarioId: 3, esAdmin: true };
const tx = {} as unknown as PrismaTx;
const AHORA = new Date("2026-12-06T12:00:00.000Z");

const filaActual = (valor = "30", version = 1) => ({
  id: 15,
  valor,
  vigenciaInicio: new Date("2026-01-01T00:00:00.000Z"),
  vigenciaFin: new Date("2099-12-31T23:59:59.000Z"),
  version,
});

beforeEach(() => {
  jest.clearAllMocks();
  (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(null);
  (cerrarVentanaMargenGlobalEnTx as jest.Mock).mockResolvedValue("cerrada");
  (vigenciaInicioLibreMargenGlobalEnTx as jest.Mock).mockResolvedValue(AHORA);
  (crearFilaMargenGlobalEnTx as jest.Mock).mockResolvedValue({ id: 99 });
  (siguienteVersionMargenGlobalEnTx as jest.Mock).mockResolvedValue(7);
  (bloquearMargenGlobalEnTx as jest.Mock).mockResolvedValue(undefined);
});

describe("guardarMargenGlobal — serialization", () => {
  it("takes the per-empresa lock BEFORE reading the current state", async () => {
    await guardarMargenGlobal(tx, ctx, "30", null, AHORA);
    expect(bloquearMargenGlobalEnTx).toHaveBeenCalledWith(tx, 1);
    expect((bloquearMargenGlobalEnTx as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mock.invocationCallOrder[0],
    );
  });

  it("does not lock for an invalid value", async () => {
    await guardarMargenGlobal(tx, ctx, "1000", null, AHORA);
    expect(bloquearMargenGlobalEnTx).not.toHaveBeenCalled();
  });
});

describe("guardarMargenGlobal — set", () => {
  it("opens the first row (no close) and writes ONE audit row when absent", async () => {
    const r = await guardarMargenGlobal(tx, ctx, "30.50", null, AHORA);
    expect(r).toEqual({ ok: true, data: { valor: "30.5", cambioAplicado: true } });
    expect(cerrarVentanaMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(vigenciaInicioLibreMargenGlobalEnTx).toHaveBeenCalledWith(tx, 1, AHORA);
    expect(crearFilaMargenGlobalEnTx).toHaveBeenCalledTimes(1);
    expect(siguienteVersionMargenGlobalEnTx).toHaveBeenCalledWith(tx, 1);
    // The new row continues the version sequence of the key's history (never
    // back to 1), so an old screen's version cannot match a later row.
    expect(crearFilaMargenGlobalEnTx).toHaveBeenCalledWith(tx, 1, "30.5", AHORA, 7);
    expect(registrarEventoAuditoriaEnTx).toHaveBeenCalledTimes(1);
    expect(registrarEventoAuditoriaEnTx).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({
        accion: "ACTUALIZAR",
        entidad: "ConfiguracionEmpresa",
        idEntidad: "99",
        sucursalId: null,
        valorAnterior: null,
        valorNuevo: "30.5",
      }),
    );
  });

  it("is a no-op (no write, no audit) when the same value is already active", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30"));
    const r = await guardarMargenGlobal(tx, ctx, "30.00", 1, AHORA);
    expect(r).toEqual({ ok: true, data: { valor: "30", cambioAplicado: false } });
    expect(cerrarVentanaMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(crearFilaMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  });

  it("closes the old window (version-checked, stays active flag), opens a new row and audits old/new", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 4));
    (crearFilaMargenGlobalEnTx as jest.Mock).mockResolvedValue({ id: 100 });
    const r = await guardarMargenGlobal(tx, ctx, "35", 4, AHORA);
    expect(r).toEqual({ ok: true, data: { valor: "35", cambioAplicado: true } });
    expect(cerrarVentanaMargenGlobalEnTx).toHaveBeenCalledWith(
      tx,
      1,
      expect.objectContaining({ id: 15, version: 4 }),
      AHORA,
      false,
    );
    expect(crearFilaMargenGlobalEnTx).toHaveBeenCalledWith(tx, 1, "35", AHORA, 7);
    expect(registrarEventoAuditoriaEnTx).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({ idEntidad: "100", valorAnterior: "30", valorNuevo: "35" }),
    );
  });

  it("opens the row at the free instant the repository returns", async () => {
    const libre = new Date(AHORA.getTime() + 1);
    (vigenciaInicioLibreMargenGlobalEnTx as jest.Mock).mockResolvedValue(libre);
    await guardarMargenGlobal(tx, ctx, "10", null, AHORA);
    expect(crearFilaMargenGlobalEnTx).toHaveBeenCalledWith(tx, 1, "10", libre, 7);
  });

  it.each(["abc", "-1", "1000", "12.345", ""])(
    "refuses %j with TEN_MARGEN_GLOBAL_INVALIDO and writes nothing",
    async (valor) => {
      const r = await guardarMargenGlobal(tx, ctx, valor, null, AHORA);
      expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_INVALIDO");
      expect(!r.ok && r.message).toMatch(/margen global/i);
      expect(leerMargenGlobalVigenteParaEscrituraEnTx).not.toHaveBeenCalled();
      expect(cerrarVentanaMargenGlobalEnTx).not.toHaveBeenCalled();
      expect(crearFilaMargenGlobalEnTx).not.toHaveBeenCalled();
      expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
    },
  );

  it("returns TEN_MARGEN_GLOBAL_CONFLICTO with nothing written when the version is stale", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 1));
    (cerrarVentanaMargenGlobalEnTx as jest.Mock).mockResolvedValue("conflicto");
    const r = await guardarMargenGlobal(tx, ctx, "35", 1, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    expect(crearFilaMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  });

  it("maps an authorization denial of the close to TEN_OPS_NO_AUTORIZADO", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 1));
    (cerrarVentanaMargenGlobalEnTx as jest.Mock).mockResolvedValue("no_autorizado");
    const r = await guardarMargenGlobal(tx, ctx, "35", 1, AHORA);
    expect(!r.ok && r.code).toBe("TEN_OPS_NO_AUTORIZADO");
    expect(crearFilaMargenGlobalEnTx).not.toHaveBeenCalled();
  });

  it("maps a duplicate on the insert to TEN_MARGEN_GLOBAL_CONFLICTO without audit", async () => {
    (crearFilaMargenGlobalEnTx as jest.Mock).mockResolvedValue("duplicada");
    const r = await guardarMargenGlobal(tx, ctx, "35", null, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  });
});

describe("guardarMargenGlobal — clear (null)", () => {
  it("only CLOSES the active window (inactivating it), opens nothing, audits once", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 2));
    const r = await guardarMargenGlobal(tx, ctx, null, 2, AHORA);
    expect(r).toEqual({ ok: true, data: { valor: null, cambioAplicado: true } });
    expect(cerrarVentanaMargenGlobalEnTx).toHaveBeenCalledWith(
      tx,
      1,
      expect.objectContaining({ id: 15, version: 2 }),
      AHORA,
      true,
    );
    expect(crearFilaMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(registrarEventoAuditoriaEnTx).toHaveBeenCalledTimes(1);
    expect(registrarEventoAuditoriaEnTx).toHaveBeenCalledWith(
      tx,
      ctx,
      expect.objectContaining({
        accion: "ACTUALIZAR",
        entidad: "ConfiguracionEmpresa",
        idEntidad: "15",
        sucursalId: null,
        valorAnterior: "30",
        valorNuevo: null,
      }),
    );
  });

  it("is a no-op (no write, no audit) when there is no global margin", async () => {
    const r = await guardarMargenGlobal(tx, ctx, null, null, AHORA);
    expect(r).toEqual({ ok: true, data: { valor: null, cambioAplicado: false } });
    expect(cerrarVentanaMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  });

  it("returns TEN_MARGEN_GLOBAL_CONFLICTO with no audit when the version is stale", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 1));
    (cerrarVentanaMargenGlobalEnTx as jest.Mock).mockResolvedValue("conflicto");
    const r = await guardarMargenGlobal(tx, ctx, null, 1, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  });
});

describe("guardarMargenGlobal — expected version (S3 optimistic lock)", () => {
  const sinEscrituras = () => {
    expect(cerrarVentanaMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(vigenciaInicioLibreMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(crearFilaMargenGlobalEnTx).not.toHaveBeenCalled();
    expect(registrarEventoAuditoriaEnTx).not.toHaveBeenCalled();
  };

  it("a stale version (row moved on) is a conflict and writes nothing", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("40", 2));
    const r = await guardarMargenGlobal(tx, ctx, "35", 1, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    expect(!r.ok && r.message).toMatch(/margen global cambió/i);
    sinEscrituras();
  });

  it("expecting NO row (null) while a row exists is a conflict and writes nothing", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("40", 2));
    const r = await guardarMargenGlobal(tx, ctx, "35", null, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    sinEscrituras();
  });

  it("expecting a version while NO row exists is a conflict and writes nothing", async () => {
    const r = await guardarMargenGlobal(tx, ctx, "35", 3, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    sinEscrituras();
  });

  it("the version check runs BEFORE the same-value no-op", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 2));
    const r = await guardarMargenGlobal(tx, ctx, "30", 1, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    sinEscrituras();
  });

  it("the version check runs BEFORE the clear-when-absent no-op", async () => {
    const r = await guardarMargenGlobal(tx, ctx, null, 5, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    sinEscrituras();
  });

  it("a stale version on CLEAR is a conflict and writes nothing", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 2));
    const r = await guardarMargenGlobal(tx, ctx, null, 1, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    sinEscrituras();
  });

  it("the matching version proceeds (set over an existing row)", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 2));
    const r = await guardarMargenGlobal(tx, ctx, "35", 2, AHORA);
    expect(r.ok).toBe(true);
    expect(cerrarVentanaMargenGlobalEnTx).toHaveBeenCalledTimes(1);
  });

  it("an invalid value is still refused as invalid (not as a conflict) even with a stale version", async () => {
    (leerMargenGlobalVigenteParaEscrituraEnTx as jest.Mock).mockResolvedValue(filaActual("30", 2));
    const r = await guardarMargenGlobal(tx, ctx, "1000", 1, AHORA);
    expect(!r.ok && r.code).toBe("TEN_MARGEN_GLOBAL_INVALIDO");
  });
});
