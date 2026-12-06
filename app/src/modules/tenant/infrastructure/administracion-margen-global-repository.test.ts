/**
 * Unit tests — MARGEN_GLOBAL_PCT write queries of the Configuración repository
 * (feature pricing-margin T3): every query names `empresaId`, the close is
 * version-checked, the free start is found in ONE query, P2002 is mapped.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  bloquearMargenGlobalEnTx,
  cerrarVentanaMargenGlobalEnTx,
  crearFilaMargenGlobalEnTx,
  siguienteVersionMargenGlobalEnTx,
  vigenciaInicioLibreMargenGlobalEnTx,
} from "./administracion-config-repository";

jest.mock("@/modules/compra/infrastructure/configuracion-repository", () => ({
  leerTasasRetencionEnTx: jest.fn(),
}));
jest.mock("@/modules/ncf/infrastructure/ncf-repository", () => ({
  bloquearSecuenciaActivaEnTx: jest.fn(),
}));

const AHORA = new Date("2026-12-06T12:00:00.000Z");
const conTabla = (t: Record<string, jest.Mock>) =>
  ({ configuracionEmpresa: t }) as unknown as PrismaTx;

describe("cerrarVentanaMargenGlobalEnTx", () => {
  it("closes by id + empresaId + version and bumps the version (set)", async () => {
    const t = { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: jest.fn() };
    const r = await cerrarVentanaMargenGlobalEnTx(conTabla(t), 1, { id: 15, version: 4 }, AHORA, false);
    expect(r).toBe("cerrada");
    expect(t.updateMany).toHaveBeenCalledWith({
      where: { id: 15, empresaId: 1, version: 4 },
      data: { vigenciaFin: AHORA, version: { increment: 1 } },
    });
  });

  it("also marks the row inactive when clearing", async () => {
    const t = { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: jest.fn() };
    await cerrarVentanaMargenGlobalEnTx(conTabla(t), 1, { id: 15, version: 2 }, AHORA, true);
    expect(t.updateMany).toHaveBeenCalledWith({
      where: { id: 15, empresaId: 1, version: 2 },
      data: { vigenciaFin: AHORA, activa: false, version: { increment: 1 } },
    });
  });

  it("reports a conflict when the row changed (version differs), scoped by empresaId", async () => {
    const t = {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn().mockResolvedValue({ version: 9 }),
    };
    const r = await cerrarVentanaMargenGlobalEnTx(conTabla(t), 1, { id: 15, version: 4 }, AHORA, false);
    expect(r).toBe("conflicto");
    expect(t.findFirst).toHaveBeenCalledWith({
      where: { id: 15, empresaId: 1 },
      select: { version: true },
    });
  });

  it("reports a conflict when the row vanished", async () => {
    const t = {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn().mockResolvedValue(null),
    };
    expect(await cerrarVentanaMargenGlobalEnTx(conTabla(t), 1, { id: 15, version: 4 }, AHORA, false)).toBe("conflicto");
  });

  it("reports an authorization denial when the row is still there unchanged", async () => {
    const t = {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn().mockResolvedValue({ version: 4 }),
    };
    expect(await cerrarVentanaMargenGlobalEnTx(conTabla(t), 1, { id: 15, version: 4 }, AHORA, false)).toBe("no_autorizado");
  });
});

describe("vigenciaInicioLibreMargenGlobalEnTx", () => {
  it("returns the wanted instant when nothing starts at or after it (one query)", async () => {
    const t = { findFirst: jest.fn().mockResolvedValue(null) };
    expect(await vigenciaInicioLibreMargenGlobalEnTx(conTabla(t), 1, AHORA)).toEqual(AHORA);
    expect(t.findFirst).toHaveBeenCalledTimes(1);
    expect(t.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { empresaId: 1, clave: "MARGEN_GLOBAL_PCT", vigenciaInicio: { gte: AHORA } },
        orderBy: { vigenciaInicio: "desc" },
      }),
    );
  });

  it("steps 1 ms past the latest start at or after the wanted instant", async () => {
    const t = { findFirst: jest.fn().mockResolvedValue({ vigenciaInicio: AHORA }) };
    expect(await vigenciaInicioLibreMargenGlobalEnTx(conTabla(t), 1, AHORA)).toEqual(
      new Date(AHORA.getTime() + 1),
    );
  });
});

describe("bloquearMargenGlobalEnTx", () => {
  it("takes a transaction-scoped advisory lock keyed by empresa and the config key", async () => {
    const executeRaw = jest.fn().mockResolvedValue(1);
    await bloquearMargenGlobalEnTx({ $executeRaw: executeRaw } as unknown as PrismaTx, 7);
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [strings, ...valores] = executeRaw.mock.calls[0] as [readonly string[], ...unknown[]];
    expect(strings.join("?")).toMatch(/pg_advisory_xact_lock\(/);
    expect(valores).toEqual([7, "MARGEN_GLOBAL_PCT"]);
  });
});

describe("siguienteVersionMargenGlobalEnTx", () => {
  it("is 1 when the key has no history", async () => {
    const t = { findFirst: jest.fn().mockResolvedValue(null) };
    expect(await siguienteVersionMargenGlobalEnTx(conTabla(t), 1)).toBe(1);
  });

  it("is one past the highest version of ANY row of the key (closed/inactive included)", async () => {
    const t = { findFirst: jest.fn().mockResolvedValue({ version: 6 }) };
    expect(await siguienteVersionMargenGlobalEnTx(conTabla(t), 1)).toBe(7);
    expect(t.findFirst).toHaveBeenCalledWith({
      where: { empresaId: 1, clave: "MARGEN_GLOBAL_PCT" },
      orderBy: { version: "desc" },
      select: { version: true },
    });
  });
});

describe("crearFilaMargenGlobalEnTx", () => {
  it("opens an active open-ended row for the empresa", async () => {
    const t = { create: jest.fn().mockResolvedValue({ id: 99 }) };
    expect(await crearFilaMargenGlobalEnTx(conTabla(t), 1, "30", AHORA, 5)).toEqual({ id: 99 });
    expect(t.create).toHaveBeenCalledWith({
      data: {
        empresaId: 1,
        clave: "MARGEN_GLOBAL_PCT",
        valor: "30",
        vigenciaInicio: AHORA,
        vigenciaFin: new Date("2099-12-31T23:59:59.000Z"),
        activa: true,
        version: 5,
      },
      select: { id: true },
    });
  });

  it("maps a raw P2002 to 'duplicada' and rethrows anything else", async () => {
    const dup = { create: jest.fn().mockRejectedValue({ code: "P2002" }) };
    expect(await crearFilaMargenGlobalEnTx(conTabla(dup), 1, "30", AHORA, 5)).toBe("duplicada");
    const boom = { create: jest.fn().mockRejectedValue(new Error("boom")) };
    await expect(crearFilaMargenGlobalEnTx(conTabla(boom), 1, "30", AHORA, 5)).rejects.toThrow("boom");
  });
});
