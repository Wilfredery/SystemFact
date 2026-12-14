/**
 * Integration — audit PR-7 small fixes (v0.73.7) against the real DB (RLS on):
 *   - S1: the global margin survives set -> change -> clear -> set (the write
 *     reader ignores the closed row a change leaves `activa`);
 *   - S2: an ITBIS rate cannot be removed while active products use it; an
 *     unused rate can still be removed;
 *   - S5: the categoria listing audit row is throttled to one per 60 s per
 *     user/empresa (the producto window).
 */

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { guardarMargenGlobal } from "@/modules/tenant/application/gestion-margen-global";
import { guardarTasasItbis } from "@/modules/tenant/application/gestion-configuracion";
import { listarCategorias } from "@/modules/categoria/application/listar-categorias";
import { leerMargenGlobalEnTx } from "@/shared/infrastructure/margen-global-config";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

describe("audit PR-7 small fixes (real DB, RLS on)", () => {
  let fx: TenantFixture;
  let ctx: TenantCtx;

  beforeEach(async () => {
    fx = await seedTenantFixture();
    ctx = {
      empresaId: fx.empresaA.id,
      sucursalId: fx.sucursalA1.id,
      usuarioId: fx.usuarios.adminA.id,
      esAdmin: true,
    };
  });

  describe("S1 global margin: set, change, clear, set", () => {
    const T1 = new Date("2026-12-06T12:00:00.000Z");
    const T2 = new Date("2026-12-06T13:00:00.000Z");
    const T3 = new Date("2026-12-06T14:00:00.000Z");
    const T4 = new Date("2026-12-06T15:00:00.000Z");

    const filaActiva = async () =>
      getHarnessDb().configuracionEmpresa.findMany({
        where: { empresaId: ctx.empresaId, clave: "MARGEN_GLOBAL_PCT", activa: true },
        orderBy: { vigenciaInicio: "desc" },
      });

    it("sets again after a clear that followed a change", async () => {
      const guardar = (valor: string | null, version: number | null, ahora: Date) =>
        withTenantTransaction(ctx, (tx) => guardarMargenGlobal(tx, ctx, valor, version, ahora));

      expect((await guardar("30", null, T1)).ok).toBe(true);
      const v1 = (await filaActiva())[0]!;
      expect((await guardar("40", v1.version, T2)).ok).toBe(true);
      const v2 = (await filaActiva())[0]!;
      expect(v2.valor).toBe("40");
      expect((await guardar(null, v2.version, T3)).ok).toBe(true);
      expect(
        await withTenantTransaction(ctx, (tx) => leerMargenGlobalEnTx(tx, ctx.empresaId, T3)),
      ).toBeNull();

      // Nothing is in force now, so a set carries no expected version.
      const r = await guardar("50", null, T4);
      expect(r).toEqual({ ok: true, data: { valor: "50", cambioAplicado: true } });
      expect(
        await withTenantTransaction(ctx, (tx) => leerMargenGlobalEnTx(tx, ctx.empresaId, T4)),
      ).toBe("50");
    });
  });

  describe("S2 ITBIS rate removal while products use it", () => {
    const AHORA = new Date();

    it("blocks removing a rate that active products use, with zero writes", async () => {
      const antes = await getHarnessDb().configuracionEmpresa.count({
        where: { empresaId: ctx.empresaId, clave: "TASA_ITBIS" },
      });
      // The fixture seeds "18,16,0" and active 18% products.
      const r = await withTenantTransaction(ctx, (tx) => guardarTasasItbis(tx, ctx, "16,0", AHORA));
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.code).toBe("TEN_TASA_ITBIS_EN_USO");
      expect(r.message).toMatch(/^\d+ productos? todavía (usan|usa) la tasa 18 %/);
      expect(
        await getHarnessDb().configuracionEmpresa.count({
          where: { empresaId: ctx.empresaId, clave: "TASA_ITBIS" },
        }),
      ).toBe(antes);
    });

    it("still removes a rate no product uses", async () => {
      const r = await withTenantTransaction(ctx, (tx) => guardarTasasItbis(tx, ctx, "18,0", AHORA));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.data.cambioAplicado).toBe(true);
      expect(r.data.valor).toBe("18,0");
    });
  });

  describe("S5 categoria listing audit throttle", () => {
    const lecturas = () =>
      getHarnessDb().movimientoAuditoria.count({
        where: {
          empresaId: ctx.empresaId,
          usuarioId: ctx.usuarioId,
          entidad: "Categoria",
          accion: "LEER",
        },
      });
    const listar = (ahora: Date) =>
      withTenantTransaction(ctx, (tx) => listarCategorias(tx, ctx, { page: 1, limit: 25 }, ahora));

    it("writes one audit row per 60 s window and a new one after it", async () => {
      const ahora = new Date();
      expect((await listar(ahora)).ok).toBe(true);
      expect((await listar(new Date(ahora.getTime() + 1_000))).ok).toBe(true);
      expect(await lecturas()).toBe(1);

      expect((await listar(new Date(ahora.getTime() + 61_000))).ok).toBe(true);
      expect(await lecturas()).toBe(2);
    });
  });
});
