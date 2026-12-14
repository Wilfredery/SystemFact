/**
 * Unit — the fiscal 607 register read pins `empresaId` on every joined FACTURA/CLIENTE
 * row (belt-and-braces under RLS, AGENTS.md convention). No DB: a recording fake `tx`
 * captures the tagged-template SQL and its bound values.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { filas607EnTx } from "./fiscal-repository";

const ctx: TenantCtx = { empresaId: 7, sucursalId: 2, usuarioId: 3, esAdmin: true };

function txGrabador(filas: unknown[] = []) {
  const queryRaw = jest.fn().mockResolvedValue(filas);
  return { tx: { $queryRaw: queryRaw } as unknown as PrismaTx, queryRaw };
}

function sqlDe(queryRaw: jest.Mock): { sql: string; valores: unknown[] } {
  const [strings, ...valores] = queryRaw.mock.calls[0] as [readonly string[], ...unknown[]];
  return { sql: strings.join("?").replace(/\s+/g, " "), valores };
}

describe("filas607EnTx — empresaId pinned on every joined FACTURA/CLIENTE row", () => {
  it("pins the joined CLIENTE rows and both joined FACTURA originals to the tenant", async () => {
    const { tx, queryRaw } = txGrabador();

    await filas607EnTx(tx, ctx, {});

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const { sql, valores } = sqlDe(queryRaw);
    // Branch 1 (B01/B02 of FACTURA): CLIENTE join pinned.
    expect(sql).toContain(
      'JOIN "CLIENTE" c ON c."id" = f."clienteId" AND c."empresaId" = ?',
    );
    // Branch 2 (B04 NOTA_CREDITO): original FACTURA + CLIENTE joins pinned.
    expect(sql).toContain(
      'JOIN "FACTURA" fo ON fo."id" = nc."facturaOriginalId" AND fo."empresaId" = ?',
    );
    expect(sql).toContain(
      'JOIN "CLIENTE" c ON c."id" = nc."clienteId" AND c."empresaId" = ?',
    );
    // Branch 3 (B03 NOTA_DEBITO): original FACTURA + CLIENTE joins pinned.
    expect(sql).toContain(
      'JOIN "FACTURA" fo ON fo."id" = nd."facturaOriginalId" AND fo."empresaId" = ?',
    );
    expect(sql).toContain(
      'JOIN "CLIENTE" c ON c."id" = nd."clienteId" AND c."empresaId" = ?',
    );
    // Existing tenant WHERE pins remain untouched.
    expect(sql).toContain('WHERE f."empresaId" = ?');
    expect(sql).toContain('WHERE nc."empresaId" = ?');
    expect(sql).toContain('WHERE nd."empresaId" = ?');
    // Every empresa pin binds the session tenant (4 existing + 5 join pins).
    expect(valores.filter((v) => v === ctx.empresaId)).toHaveLength(9);
  });
});
