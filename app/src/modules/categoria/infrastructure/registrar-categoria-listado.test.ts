/**
 * Unit — the categoria listing audit is throttled to one row per actor per 60 s, on the SAME
 * window the producto listing uses (audit PR-7 S5). Recording fake tx, no DB.
 */

import { registrarCategoriaListadoEnTx } from "./categoria-repository";
import { VENTANA_PRODUCTO_LISTADO_MS } from "@/modules/producto/domain/listado-ventana";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";

jest.mock("@/generated/prisma/client", () => ({
  Prisma: {},
  AccionAuditoria: {
    CREAR: "CREAR",
    ACTUALIZAR: "ACTUALIZAR",
    CANCELAR: "CANCELAR",
    LEER: "LEER",
  },
}));

const ctx: TenantCtx = { empresaId: 7, sucursalId: 3, usuarioId: 11, esAdmin: false };
const AHORA = new Date("2026-12-14T15:00:00.000Z");

function makeTx(ventanaAbierta: Record<string, unknown> | null) {
  const findFirst = jest.fn().mockResolvedValue(ventanaAbierta);
  const create = jest.fn().mockResolvedValue({});
  const tx = { movimientoAuditoria: { findFirst, create } } as unknown as PrismaTx;
  return { tx, findFirst, create };
}

describe("registrarCategoriaListadoEnTx", () => {
  it("writes one LEER/Categoria row when no row exists in the window", async () => {
    const { tx, findFirst, create } = makeTx(null);
    await registrarCategoriaListadoEnTx(tx, ctx, 2, { count: 5, total: 30 }, AHORA);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          empresaId: 7,
          usuarioId: 11,
          accion: "LEER",
          entidad: "Categoria",
          fechaHora: { gte: new Date(AHORA.getTime() - VENTANA_PRODUCTO_LISTADO_MS) },
        },
      }),
    );
    expect(create).toHaveBeenCalledTimes(1);
    const data = create.mock.calls[0][0].data as Record<string, unknown>;
    expect(data).toMatchObject({ accion: "LEER", entidad: "Categoria", idEntidad: "2" });
    expect(data.valorNuevo).toBe(JSON.stringify({ count: 5, total: 30 }));
  });

  it("writes nothing when a LEER row of the actor is already inside the window", async () => {
    const { tx, create } = makeTx({ id: 1 });
    await registrarCategoriaListadoEnTx(tx, ctx, 1, { count: 1, total: 1 }, AHORA);
    expect(create).not.toHaveBeenCalled();
  });

  it("uses the producto 60-second window", () => {
    expect(VENTANA_PRODUCTO_LISTADO_MS).toBe(60_000);
  });
});
