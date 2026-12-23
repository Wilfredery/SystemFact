/**
 * Unit — the dashboard PRODUCTO join pins `empresaId` alongside the existing VENTA tenant
 * pin (belt-and-braces under RLS, AGENTS.md convention). No DB: a recording fake `tx`
 * captures the tagged-template SQL and its bound values.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { topVendedoresEnTx, estadoInventarioEnTx } from "./dashboard-repository";

const ctx: TenantCtx = { empresaId: 7, sucursalId: 2, usuarioId: 3, esAdmin: true };

function txGrabador(filas: unknown[] = []) {
  const queryRaw = jest.fn().mockResolvedValue(filas);
  return { tx: { $queryRaw: queryRaw } as unknown as PrismaTx, queryRaw };
}

function sqlDe(queryRaw: jest.Mock): { sql: string; valores: unknown[] } {
  const [strings, ...valores] = queryRaw.mock.calls[0] as [readonly string[], ...unknown[]];
  return { sql: strings.join("?").replace(/\s+/g, " "), valores };
}

describe("topVendedoresEnTx — empresaId pinned on the PRODUCTO join", () => {
  it("pins PRODUCTO to the tenant and keeps the existing VENTA filters and limit", async () => {
    const filas = [
      { productoId: 1, nombre: "Arroz", unidades: "2.000", monto: "100.00" },
    ];
    const { tx, queryRaw } = txGrabador(filas);

    await expect(topVendedoresEnTx(tx, ctx, {}, 5)).resolves.toEqual(filas);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const { sql, valores } = sqlDe(queryRaw);
    expect(sql).toContain(
      'JOIN "PRODUCTO" p ON p."id" = d."productoId" AND p."empresaId" = ?',
    );
    expect(sql).toContain('WHERE v."empresaId" = ?');
    expect(sql).toContain(`AND v."estado" = 'CONFIRMADA'`);
    expect(valores.filter((v) => v === ctx.empresaId)).toHaveLength(2);
    expect(valores).toContain(5);
  });
});

describe("estadoInventarioEnTx — the PRODUCTO join is pinned to the SUCURSAL empresa (D14b)", () => {
  it("joins PRODUCTO with p.empresaId = s.empresaId and keeps the SUCURSAL tenant anchor", async () => {
    const { tx, queryRaw } = txGrabador([
      { unidades: "0.000", valor: "0.00", bajoStock: 0, agotados: 0 },
    ]);

    await estadoInventarioEnTx(tx, ctx);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const { sql, valores } = sqlDe(queryRaw);
    // The join pin itself (the audited gap): a foreign-empresa PRODUCTO row can
    // never enter the aggregate, belt-and-braces on top of RLS.
    expect(sql).toContain(
      'JOIN "PRODUCTO" p ON p."id" = i."productoId" AND p."empresaId" = s."empresaId"',
    );
    // The pre-existing anchors stay.
    expect(sql).toContain('JOIN "SUCURSAL" s ON s."id" = i."sucursalId"');
    expect(sql).toContain('WHERE s."empresaId" = ?');
    expect(valores).toContain(ctx.empresaId);
  });
});
