/**
 * Integration — the cancelar-compra branch guard under a WIDENED read
 * (hardening slice C3, design D11) against the real `systemfact_test` DB
 * (app role, RLS on).
 *
 * `compra_isolation` pins reads to `empresaId` AND `sucursalId` with no admin
 * bypass, so a foreign-branch purchase is normally invisible (it arrives as
 * COMPRA_NO_ENCONTRADA — that stronger outcome is pinned by
 * compra-recibir.integration.test.ts). This suite reaches the application
 * guard itself exactly the way a widened reader does — blank the branch GUC
 * (`liberarSucursalActivaEnTx`) for the use-case call — and asserts:
 *   - the guard refuses with the stable `COMPRA_SUCURSAL_INVALIDA` code and
 *     the operation-neutral message (reworded for BOTH receive and cancel);
 *   - zero writes: estado, ncf slot and audit stay untouched.
 */

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { crearCompra } from "@/modules/compra/application/crear-compra";
import { cancelarCompra } from "@/modules/compra/application/cancelar-compra";
import { messageFor, COMPRA_SUCURSAL_INVALIDA } from "@/modules/compra/domain/errors";
import { activarSucursalEnTx, liberarSucursalActivaEnTx } from "@/modules/tenant/infrastructure/repo-sucursal";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

describe("cancelarCompra branch guard (D11, real DB, widened read)", () => {
  let fx: TenantFixture;
  let ctxA1: TenantCtx;
  let ctxA2: TenantCtx;

  beforeEach(async () => {
    fx = await seedTenantFixture();
    ctxA1 = {
      empresaId: fx.empresaA.id,
      sucursalId: fx.sucursalA1.id,
      usuarioId: fx.usuarios.adminA.id,
      esAdmin: true,
    };
    ctxA2 = { ...ctxA1, sucursalId: fx.sucursalA2.id };
  });

  async function crearBorradorEnA2(): Promise<number> {
    const r = await withTenantTransaction(ctxA2, (tx) =>
      crearCompra(tx, ctxA2, {
        proveedorId: fx.proveedores.formalJuridica.id,
        tipoCompra: "MERCANCIA",
        fecha: new Date("2026-01-10T00:00:00.000Z"),
        ncf: null,
        lineas: [
          { productoId: fx.productos.prodA2Only.id, cantidad: "1.000", costoUnitario: "10.00" },
        ],
      }),
    );
    if (!r.ok) throw new Error(`crear failed: ${r.code}`);
    return r.data.id;
  }

  it("a widened A1 session cancelling an A2 purchase gets COMPRA_SUCURSAL_INVALIDA, zero writes", async () => {
    const compraId = await crearBorradorEnA2();

    const resultado = await withTenantTransaction(ctxA1, async (tx) => {
      // Defense-in-depth scenario: widen the branch read so the foreign-branch
      // row becomes visible (exactly the reachability note of design D11).
      await liberarSucursalActivaEnTx(tx);
      try {
        return await cancelarCompra(tx, ctxA1, { id: compraId, motivo: "Prueba D11" });
      } finally {
        await activarSucursalEnTx(tx, ctxA1.sucursalId);
      }
    });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.code).toBe(COMPRA_SUCURSAL_INVALIDA);
    // The message must read correctly for BOTH operations (reworded, D11):
    // no receipt-only wording remains in the catalog text.
    expect(resultado.message).toBe(messageFor(COMPRA_SUCURSAL_INVALIDA));
    expect(resultado.message).not.toMatch(/recibirse/);

    // Zero writes: the purchase is still BORRADOR and no CANCELAR audit exists.
    const stored = await getHarnessDb().compra.findUniqueOrThrow({
      where: { id: compraId },
      select: { estado: true },
    });
    expect(stored.estado).toBe("BORRADOR");
    expect(
      await getHarnessDb().movimientoAuditoria.count({
        where: {
          empresaId: fx.empresaA.id,
          entidad: "Compra",
          idEntidad: String(compraId),
          accion: "CANCELAR",
        },
      }),
    ).toBe(0);
  });
});
