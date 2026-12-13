/**
 * Unit — the credit gate's company-wide WIDEN sequence (money bug 2026-12-12).
 * No DB.
 *
 * The integration suite proves the gate SEES cross-branch debt, but it cannot
 * catch the "forgot to restore" defect: `FACTURA.sucursalId` comes from
 * `ctx`, the flip pins the branch in its WHERE, and the correlativo allocator
 * self-heals the GUC — a leaked branch GUC would pass every integration case.
 * This probe pins the MECHANISM on a recorded fake `tx`: the balance read must
 * run with `app.current_sucursal_id` cleared (company-wide) and the gate must
 * restore it to the caller's branch in `finally` — and ONLY the branch GUC is
 * ever touched (the empresa anchor holds).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { evaluarCreditoPort } from "./credit-port";

interface LlamadaSetConfig {
  readonly clave: string;
  readonly valor: string;
  readonly orden: number;
}

/** Records the set_config statements IN ORDER around a fake $queryRaw aggregate. */
function crearTxGrabador(llamadas: LlamadaSetConfig[]): PrismaTx {
  let orden = 0;
  const tx = {
    $executeRaw(strings: TemplateStringsArray, ...valores: unknown[]): Promise<number> {
      orden += 1;
      const sql = strings.join("?");
      const m = /set_config\('([^']+)',\s*(?:''|\?)/.exec(sql);
      if (m !== null) {
        const esVacio = /set_config\('[^']+',\s*''/.test(sql);
        llamadas.push({ clave: m[1], valor: esVacio ? "" : String(valores[0] ?? ""), orden });
      }
      return Promise.resolve(1);
    },
    $queryRaw(): Promise<unknown[]> {
      // One VIGENTE invoice row: 900 pending, another branch's row is irrelevant
      // here — this probe pins the GUC sequence, not the aggregate arithmetic
      // (the integration suite owns that against the real DB).
      return Promise.resolve([
        {
          facturaId: 1,
          clienteId: 55,
          total: "900.00",
          cobrosAplicados: "0.00",
          ajustesCredito: "0.00",
          ajustesDebito: "0.00",
          saldoPendiente: "900.00",
          fechaEmision: new Date("2026-12-13T12:00:00.000Z"),
        },
      ]);
    },
    cliente: {
      findFirst(): Promise<unknown> {
        return Promise.resolve({
          tipoCliente: "CREDITO",
          esConsumidorFinal: false,
          creditoHabilitado: true,
          limiteCredito: { toFixed: () => "1000.00" },
          plazoCreditoDias: 30,
        });
      },
    },
  };
  return tx as unknown as PrismaTx;
}

function ctx(sucursalId: number): TenantCtx {
  return { empresaId: 7, sucursalId, usuarioId: 3, esAdmin: true };
}

describe("evaluarCreditoCliente — the gate widens company-wide and restores (money-bug mechanism)", () => {
  it("clears the branch GUC for the balance read, then restores it to the caller's branch, touching ONLY the branch GUC", async () => {
    const llamadas: LlamadaSetConfig[] = [];
    const tx = crearTxGrabador(llamadas);

    const r = await evaluarCreditoPort.evaluarCreditoCliente(tx, ctx(42), {
      clienteId: 55,
      totalVenta: "500.00",
      fecha: new Date("2026-12-13T12:00:00.000Z"),
    });

    // The gate saw the 900.00 debt: 900 + 500 > 1000 → over-limit rejection.
    expect(r).toMatchObject({ forma: "CREDITO", permitido: false, code: "LIMITE_CREDITO_EXCEDIDO" });

    // Sequence: clear (orden 1) → read → restore (last). The restore value is
    // the CALLER's branch (42), never a leftover or the acting empty value.
    expect(llamadas.map((l) => l.clave)).toEqual(["app.current_sucursal_id", "app.current_sucursal_id"]);
    expect(llamadas[0]!.valor).toBe("");
    expect(llamadas[llamadas.length - 1]!.valor).toBe("42");
    expect(llamadas.every((l) => l.clave === "app.current_sucursal_id")).toBe(true);
  });

  it("a WIDENED read whose aggregate throws still restores the branch GUC (finally holds)", async () => {
    const llamadas: LlamadaSetConfig[] = [];
    const tx = crearTxGrabador(llamadas);
    (tx as unknown as { $queryRaw: () => Promise<unknown[]> }).$queryRaw = () =>
      Promise.reject(new Error("boom"));

    await expect(
      evaluarCreditoPort.evaluarCreditoCliente(tx, ctx(42), {
        clienteId: 55,
        totalVenta: "500.00",
        fecha: new Date("2026-12-13T12:00:00.000Z"),
      }),
    ).rejects.toThrow("boom");

    expect(llamadas.map((l) => l.valor)).toEqual(["", "42"]);
  });
});
