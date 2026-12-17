/**
 * Unit tests for the optimistic-lock branch matrix of
 * guardarPersonalizacionEmpresaEnTx (color-picker review finding, 2026-12-16):
 * a null expected version with an EXISTING row is a conflict, never a silent
 * overwrite — the client must reload and resend the version.
 *
 * The Prisma transaction client is faked with the two calls the save path
 * makes (findUnique / create / updateMany); no database needed.
 */

import { guardarPersonalizacionEmpresaEnTx } from "./preferencias";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

function txFalso(respuestas: {
  findUnique: unknown;
  create?: unknown;
  updateMany?: unknown;
}): { tx: PrismaTx; findUnique: jest.Mock; create: jest.Mock; updateMany: jest.Mock } {
  const findUnique = jest.fn().mockResolvedValue(respuestas.findUnique);
  const create = jest.fn().mockResolvedValue(respuestas.create ?? { version: 1 });
  const updateMany = jest.fn().mockResolvedValue(respuestas.updateMany ?? { count: 1 });
  const tx = {
    personalizacionEmpresa: { findUnique, create, updateMany },
  } as unknown as PrismaTx;
  return { tx, findUnique, create, updateMany };
}

const DATOS = {
  accentHex: "#1A6FB5",
  accentFgHex: "#FFFFFF",
  accentOscuroHex: "#5AA9E6",
  zonaHeaderHex: "#E8F5E9",
  zonaBodyHex: null,
  zonaSidebarHex: null,
  zonaHeaderHexOscuro: "#243B2D",
  zonaBodyHexOscuro: null,
  zonaSidebarHexOscuro: null,
};

describe("guardarPersonalizacionEmpresaEnTx — matriz de bloqueo optimista", () => {
  it("fila existente + version esperada null = conflicto (nunca sobreescritura silenciosa)", async () => {
    const { tx, updateMany, create } = txFalso({
      findUnique: { version: 4 },
    });
    const resultado = await guardarPersonalizacionEmpresaEnTx(tx, 1, DATOS, null);
    expect(resultado).toEqual({ ok: false, conflicto: true });
    expect(updateMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("fila existente + version esperada distinta = conflicto", async () => {
    const { tx, updateMany } = txFalso({ findUnique: { version: 7 } });
    const resultado = await guardarPersonalizacionEmpresaEnTx(tx, 1, DATOS, 3);
    expect(resultado).toEqual({ ok: false, conflicto: true });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("fila existente + version esperada coincidente = UPDATE con incremento", async () => {
    const { tx, updateMany } = txFalso({ findUnique: { version: 7 } });
    const resultado = await guardarPersonalizacionEmpresaEnTx(tx, 1, DATOS, 7);
    expect(resultado).toEqual({ ok: true, version: 8 });
    expect(updateMany).toHaveBeenCalledWith(
      { where: { empresaId: 1, version: 7 }, data: { ...DATOS, version: { increment: 1 } } },
    );
  });

  it("sin fila + version esperada null = INSERT con version 1", async () => {
    const { tx, create, updateMany } = txFalso({ findUnique: null });
    const resultado = await guardarPersonalizacionEmpresaEnTx(tx, 1, DATOS, null);
    expect(resultado).toEqual({ ok: true, version: 1 });
    expect(create).toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("sin fila + version esperada no null = conflicto", async () => {
    const { tx, create } = txFalso({ findUnique: null });
    const resultado = await guardarPersonalizacionEmpresaEnTx(tx, 1, DATOS, 2);
    expect(resultado).toEqual({ ok: false, conflicto: true });
    expect(create).not.toHaveBeenCalled();
  });
});
