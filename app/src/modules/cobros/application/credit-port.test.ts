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
function crearTxGrabador(
  llamadas: LlamadaSetConfig[],
  eventos: string[] = [],
  filas?: Record<string, unknown>[],
): PrismaTx {
  let orden = 0;
  const tx = {
    $executeRaw(strings: TemplateStringsArray, ...valores: unknown[]): Promise<number> {
      orden += 1;
      const sql = strings.join("?");
      if (sql.includes("set_config")) eventos.push("set_config");
      const m = /set_config\('([^']+)',\s*(?:''|\?)/.exec(sql);
      if (m !== null) {
        const esVacio = /set_config\('[^']+',\s*''/.test(sql);
        llamadas.push({ clave: m[1], valor: esVacio ? "" : String(valores[0] ?? ""), orden });
      }
      return Promise.resolve(1);
    },
    $queryRaw(strings: TemplateStringsArray): Promise<unknown[]> {
      if (strings.join("?").includes("FOR NO KEY UPDATE")) {
        // The per-client lock (T5): returns the COMMITTED credit terms.
        eventos.push("lock-cliente");
        return Promise.resolve([
          { creditoHabilitado: true, limiteCredito: "1000.00", plazoCreditoDias: 30 },
        ]);
      }
      eventos.push("lectura-saldo");
      // One VIGENTE invoice row by default: 900 pending. A caller can supply
      // explicit rows to pin the credit-gate arithmetic as well.
      return Promise.resolve(
        filas ?? [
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
        ],
      );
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

function filaSaldo(facturaId: number, saldoPendiente: string): Record<string, unknown> {
  return {
    facturaId,
    clienteId: 55,
    total: "1000.00",
    cobrosAplicados: "0.00",
    ajustesCredito: "0.00",
    ajustesDebito: "0.00",
    saldoPendiente,
    fechaEmision: new Date("2026-12-13T12:00:00.000Z"),
  };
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
    const original = (tx as unknown as { $queryRaw: (s: TemplateStringsArray) => Promise<unknown[]> }).$queryRaw;
    (tx as unknown as { $queryRaw: (s: TemplateStringsArray) => Promise<unknown[]> }).$queryRaw = (
      strings: TemplateStringsArray,
    ) =>
      strings.join("?").includes("FOR NO KEY UPDATE")
        ? original(strings)
        : Promise.reject(new Error("boom"));

    await expect(
      evaluarCreditoPort.evaluarCreditoCliente(tx, ctx(42), {
        clienteId: 55,
        totalVenta: "500.00",
        fecha: new Date("2026-12-13T12:00:00.000Z"),
      }),
    ).rejects.toThrow("boom");

    expect(llamadas.map((l) => l.valor)).toEqual(["", "42"]);
  });

  it("takes the per-client lock BEFORE the widened balance read (credit-limit race, T5)", async () => {
    const eventos: string[] = [];
    const tx = crearTxGrabador([], eventos);

    await evaluarCreditoPort.evaluarCreditoCliente(tx, ctx(42), {
      clienteId: 55,
      totalVenta: "500.00",
      fecha: new Date("2026-12-13T12:00:00.000Z"),
    });

    expect(eventos).toEqual(["lock-cliente", "set_config", "lectura-saldo", "set_config"]);
  });

  it("a CONTADO client takes no client lock and reads no balance", async () => {
    const eventos: string[] = [];
    const tx = crearTxGrabador([], eventos);
    (tx as unknown as { cliente: { findFirst: () => Promise<unknown> } }).cliente.findFirst = () =>
      Promise.resolve({
        tipoCliente: "MINORISTA",
        esConsumidorFinal: false,
        creditoHabilitado: false,
        limiteCredito: { toFixed: () => "0.00" },
        plazoCreditoDias: 0,
      });

    const r = await evaluarCreditoPort.evaluarCreditoCliente(tx, ctx(42), {
      clienteId: 55,
      totalVenta: "500.00",
      fecha: new Date("2026-12-13T12:00:00.000Z"),
    });

    expect(r).toEqual({ forma: "CONTADO" });
    expect(eventos).toEqual([]);
  });
});

describe("evaluarCreditoCliente — over-collected receivables never offset real debt (F-3ce59445e2)", () => {
  it("sums ONLY positive saldoPendiente rows, rejecting a sale whose real pending exceeds LIMITE_CREDITO (negative row ignored)", async () => {
    const tx = crearTxGrabador([], [], [
      filaSaldo(1, "500.00"),
      filaSaldo(2, "400.00"),
      filaSaldo(3, "-500.00"),
    ]);

    const r = await evaluarCreditoPort.evaluarCreditoCliente(tx, ctx(42), {
      clienteId: 55,
      totalVenta: "500.00",
      fecha: new Date("2026-12-13T12:00:00.000Z"),
    });

    // Real pending 500 + 400 = 900; + 500 sale = 1400 > 1000. Netting the
    // -500 row would yield 400 + 500 = 900 and wrongly allow the sale.
    expect(r).toEqual({
      forma: "CREDITO",
      permitido: false,
      code: "LIMITE_CREDITO_EXCEDIDO",
      message: "La venta excede el límite de crédito autorizado para el cliente",
    });
  });

  it("a negative row alone is not debt and still grants no headroom", async () => {
    const tx = crearTxGrabador([], [], [filaSaldo(1, "-700.00")]);

    const r = await evaluarCreditoPort.evaluarCreditoCliente(tx, ctx(42), {
      clienteId: 55,
      totalVenta: "1500.00",
      fecha: new Date("2026-12-13T12:00:00.000Z"),
    });

    // Pending is 0 (never negative); 0 + 1500 > 1000 → rejected. The old sum
    // would be -700 + 1500 = 800 and wrongly allow the sale.
    expect(r).toEqual({
      forma: "CREDITO",
      permitido: false,
      code: "LIMITE_CREDITO_EXCEDIDO",
      message: "La venta excede el límite de crédito autorizado para el cliente",
    });
  });

  it("clean path: a client with only positive rows behaves exactly as before (inclusive at-limit boundary)", async () => {
    const tx = crearTxGrabador([], [], [filaSaldo(1, "600.00"), filaSaldo(2, "300.00")]);

    const r = await evaluarCreditoPort.evaluarCreditoCliente(tx, ctx(42), {
      clienteId: 55,
      totalVenta: "100.00",
      fecha: new Date("2026-12-13T12:00:00.000Z"),
    });

    // 600 + 300 + 100 == 1000: the limit is inclusive → allowed, as before.
    expect(r).toEqual({ forma: "CREDITO", permitido: true });
  });
});
