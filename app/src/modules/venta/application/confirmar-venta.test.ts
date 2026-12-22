/**
 * Colocated unit tests — pure pre-consume availability helper (quality-polish 1e).
 *
 * Locks the EXACT predicate `verificarDisponibilidadPreNcf` inherited from the
 * inline R-V15 hard preview: a shortage is `requested > available` (strict —
 * an exact fit is sufficient), a product missing from the stock rows counts as
 * zero, and only DEMANDED products are considered. The reject-before-any-burn
 * ordering around the NCF consume stays under the integration suite
 * (`src/integration/confirmar-venta.integration.test.ts`); this file proves
 * only that the pure extraction is behavior-identical without a database.
 */

import { Decimal } from "decimal.js";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { StockWarning } from "../domain/errors";
import { CREDITO_RECHAZADO, messageFor } from "../domain/errors";
import { confirmarVenta, resolverRechazoCredito, verificarDisponibilidadPreNcf } from "./confirmar-venta";
import { fechaVencimiento } from "@/modules/cobros/domain/en-mora";
import {
  crearFacturaEnTx,
  confirmarVentaFlipEnTx,
  leerClienteParaElegibilidadEnTx,
  leerFacturaAutomaticaDeEmpresaEnTx,
  leerStockSucursalEnTx,
  leerVentaParaConfirmarEnTx,
  asignarCorrelativoFacturaEnTx,
} from "../infrastructure/venta-repository";
import { evaluarCreditoPort } from "@/modules/cobros/application/credit-port";
import { registrarSalidasVenta } from "@/modules/inventario/application/registrar-salidas-venta";
import { registrarCobro } from "@/modules/cobros/application/registrar-cobro";
import { consumirNcfEnTx } from "@/modules/ncf/application/consumir-ncf";

// The helper under test is pure; stub the use case's DB-facing graph so the
// module loads without touching the (jest-stubbed) generated Prisma enums —
// the same isolation `venta-service.test.ts` uses. None of these are called.
jest.mock("../infrastructure/venta-repository", () => ({
  crearFacturaEnTx: jest.fn(),
  confirmarVentaFlipEnTx: jest.fn(),
  leerClienteParaElegibilidadEnTx: jest.fn(),
  leerFacturaAutomaticaDeEmpresaEnTx: jest.fn(),
  leerFacturaDeVentaEnTx: jest.fn(),
  leerStockSucursalEnTx: jest.fn(),
  leerVentaParaConfirmarEnTx: jest.fn(),
  asignarCorrelativoFacturaEnTx: jest.fn(),
}));
jest.mock("@/modules/inventario/application/registrar-salidas-venta", () => ({
  registrarSalidasVenta: jest.fn(),
}));
jest.mock("@/modules/cobros/application/credit-port", () => ({
  evaluarCreditoPort: { evaluarCreditoCliente: jest.fn() },
  // The port re-exports the cobros due-date rule (R-K1 single window); the use
  // case calls it to compute the verdict's due date. Real implementation, so the
  // assertion below pins the actual domain output, not a test double.
  fechaVencimiento: jest.requireActual<typeof import("@/modules/cobros/domain/en-mora")>(
    "@/modules/cobros/domain/en-mora",
  ).fechaVencimiento,
}));
jest.mock("@/modules/cobros/application/registrar-cobro", () => ({
  registrarCobro: jest.fn(),
}));
jest.mock("@/modules/ncf/application/consumir-ncf", () => ({
  consumirNcfEnTx: jest.fn(),
  NcfConsumoError: class NcfConsumoError extends Error {},
}));

const demandaDe = (entradas: readonly (readonly [number, string])[]): Map<number, Decimal> =>
  new Map(entradas.map(([productoId, cantidad]) => [productoId, new Decimal(cantidad)]));

const stock = (productoId: number, disponible: string) => ({ productoId, disponible });

describe("verificarDisponibilidadPreNcf (pure pre-consume availability)", () => {
  it("returns no warnings for an empty demand, even with stock rows present", () => {
    const resultado = verificarDisponibilidadPreNcf(
      new Map<number, Decimal>(),
      [stock(1, "10.000")],
    );
    expect(resultado).toEqual([]);
  });

  it("returns no warnings when every requested quantity is fully available", () => {
    const resultado = verificarDisponibilidadPreNcf(
      demandaDe([
        [1, "2.5"],
        [2, "1"],
      ]),
      [stock(1, "2.500"), stock(2, "9.000")],
    );
    expect(resultado).toEqual([]);
  });

  it("treats an exact fit as sufficient (strict greater-than, mirroring the inline loop)", () => {
    const resultado = verificarDisponibilidadPreNcf(demandaDe([[7, "3.000"]]), [
      stock(7, "3.000"),
    ]);
    expect(resultado).toEqual([]);
  });

  it("reports one STOCK_INSUFICIENTE warning per short product with Decimal(12,3) strings", () => {
    const resultado = verificarDisponibilidadPreNcf(
      demandaDe([
        [1, "4.5"],
        [2, "0.5"],
      ]),
      [stock(1, "4.000"), stock(2, "0.501")],
    );
    const esperado: StockWarning[] = [
      {
        code: "STOCK_INSUFICIENTE",
        productoId: 1,
        available: "4.000",
        requested: "4.500",
      },
    ];
    expect(resultado).toEqual(esperado);
  });

  it("counts a missing stock row as zero availability (any positive request is short)", () => {
    const resultado = verificarDisponibilidadPreNcf(demandaDe([[9, "0.001"]]), []);
    expect(resultado).toEqual([
      {
        code: "STOCK_INSUFICIENTE",
        productoId: 9,
        available: "0.000",
        requested: "0.001",
      },
    ]);
  });

  it("ignores stock rows for products outside the demand", () => {
    const resultado = verificarDisponibilidadPreNcf(demandaDe([[3, "2"]]), [
      stock(3, "5.000"),
      stock(4, "0.000"),
    ]);
    expect(resultado).toEqual([]);
  });
});

// --- confirmarVenta orchestration (v2r-10 regression) -------------------------
// Proves the guarded flip is invoked with the optimistic `updatedAt` token read
// at step 1 (a concurrent draft edit bumps the column, so the flip's WHERE must
// miss and the whole post-consume transaction throws — rolling the consumed NCF
// back). GREEN in this suite requires naming the token in the flip contract.

const txMock = {} as unknown as PrismaTx;
const ctxMock: TenantCtx = { empresaId: 1, sucursalId: 2, usuarioId: 3, esAdmin: true };
const UPDATED_AT = new Date("2026-01-10T00:00:00.000Z");

describe("resolverRechazoCredito — fail-closed relay (S2b)", () => {
  it("relays the specific cobros code/message for a ROLES_COBROS caller (unchanged)", () => {
    expect(
      resolverRechazoCredito(
        {
          forma: "CREDITO",
          permitido: false,
          code: "LIMITE_CREDITO_EXCEDIDO",
          message: "El cliente excede su límite de crédito autorizado",
        },
        true,
      ),
    ).toEqual({
      ok: false,
      code: "LIMITE_CREDITO_EXCEDIDO",
      message: "El cliente excede su límite de crédito autorizado",
    });
  });

  it("generalizes to the single neutral catalogo code for a caller outside ROLES_COBROS", () => {
    const rechazo = resolverRechazoCredito(
      {
        forma: "CREDITO",
        permitido: false,
        code: "LIMITE_CREDITO_EXCEDIDO",
        message: "El cliente excede su límite de crédito autorizado",
      },
      false,
    );
    expect(rechazo).toEqual({
      ok: false,
      code: CREDITO_RECHAZADO,
      message: messageFor(CREDITO_RECHAZADO),
    });
    // No figure and no hint channel: the restricted payload carries neither the
    // cobros code nor its copy, and the failure shape has no context field.
    const serializado = JSON.stringify(rechazo);
    expect(serializado).not.toContain("LIMITE_CREDITO_EXCEDIDO");
    expect(serializado).not.toContain("límite");
    expect(rechazo).not.toHaveProperty("plazoCreditoDias");
  });

  it("is IDENTICAL for every restriction reason (mora, limit, not-enabled)", () => {
    const codigos = [
      "CLIENTE_EN_MORA",
      "LIMITE_CREDITO_EXCEDIDO",
      "CREDITO_NO_HABILITADO",
    ] as const;
    const salidas = codigos.map((code) =>
      JSON.stringify(
        resolverRechazoCredito(
          { forma: "CREDITO", permitido: false, code, message: `mensaje ${code}` },
          false,
        ),
      ),
    );
    expect(new Set(salidas).size).toBe(1);
    expect(salidas[0]).toContain(CREDITO_RECHAZADO);
  });

  it("returns null for a CONTADO sale and for an allowed CREDITO (the sale proceeds)", () => {
    expect(resolverRechazoCredito({ forma: "CONTADO" }, false)).toBeNull();
    expect(resolverRechazoCredito({ forma: "CREDITO", permitido: true }, false)).toBeNull();
  });
});

describe("confirmarVenta (mocked repos, v2r-10 optimistic flip)", () => {
  const ventaBorrador = {
    id: 7,
    estado: "BORRADOR",
    sucursalId: 2,
    clienteId: 99,
    updatedAt: UPDATED_AT,
    subtotal: "100.00",
    descuento: "0.00",
    lineas: [
      {
        productoId: 10,
        cantidad: "1.000",
        tasaItbis: "18",
        subtotalLinea: "100.00",
        itbisLinea: "18.00",
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (leerVentaParaConfirmarEnTx as jest.Mock).mockResolvedValue(ventaBorrador);
    (leerFacturaAutomaticaDeEmpresaEnTx as jest.Mock).mockResolvedValue(true);
    (leerClienteParaElegibilidadEnTx as jest.Mock).mockResolvedValue({
      esConsumidorFinal: true,
      identificacionFiscal: null,
      activo: true,
    });
    (leerStockSucursalEnTx as jest.Mock).mockResolvedValue([
      { productoId: 10, disponible: "50.000" },
    ]);
    (evaluarCreditoPort.evaluarCreditoCliente as jest.Mock).mockResolvedValue({
      forma: "CONTADO",
    });
    (consumirNcfEnTx as jest.Mock).mockResolvedValue({
      ncf: "B0200000522",
      warning: undefined,
    });
    (confirmarVentaFlipEnTx as jest.Mock).mockResolvedValue({ flipUpdated: true });
    (asignarCorrelativoFacturaEnTx as jest.Mock).mockResolvedValue("FAC-000001");
    (crearFacturaEnTx as jest.Mock).mockResolvedValue({ id: 80 });
    (registrarCobro as jest.Mock).mockResolvedValue({ ok: true });
  });

  it("passes the step-1 read updatedAt as the flip's optimistic token (v2r-10)", async () => {
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7 }, true);
    expect(resultado.ok).toBe(true);
    if (resultado.ok) expect(resultado.data.estado).toBe("CONFIRMADA");
    expect(confirmarVentaFlipEnTx).toHaveBeenCalledWith(txMock, ctxMock, 7, UPDATED_AT);
  });

  // F2 slice B task 2.4 (D7, R-V25): the output exposes the credit verdict built
  // from existing locals only — forma from the step-5c credito local, the applied
  // term from the step-4 client read, fechaEmision from the FACTURA emission
  // instant (NOT venta.fecha). Display-only; no extra read, no cobros import.
  it("exposes the CONTADO verdict on the output (D7)", async () => {
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7 }, true);
    expect(resultado.ok).toBe(true);
    if (resultado.ok) expect(resultado.data.credito).toEqual({ forma: "CONTADO" });
  });

  it("exposes the CREDITO verdict with the SERVER-computed due date and the factura emission instant (D7/S2)", async () => {
    (leerClienteParaElegibilidadEnTx as jest.Mock).mockResolvedValue({
      esConsumidorFinal: false,
      identificacionFiscal: "131045677",
      plazoCreditoDias: 15,
      activo: true,
    });
    (evaluarCreditoPort.evaluarCreditoCliente as jest.Mock).mockResolvedValue({
      forma: "CREDITO",
      permitido: true,
    });
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7 }, true);
    expect(resultado.ok).toBe(true);
    if (resultado.ok) {
      const veredicto = resultado.data.credito;
      expect(veredicto).toEqual({
        forma: "CREDITO",
        fechaVencimiento: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        fechaEmision: expect.any(String),
      });
      // JD-A-002: the client's payment term NEVER leaves the server.
      expect(veredicto).not.toHaveProperty("plazoCreditoDias");
      if (veredicto.forma === "CREDITO") {
        // ISO UTC instant — parses cleanly and matches the factura emission read.
        const emision = new Date(veredicto.fechaEmision);
        expect(Number.isNaN(emision.getTime())).toBe(false);
        // The due date IS the cobros domain rule output (single source, R-K1).
        expect(veredicto.fechaVencimiento).toBe(fechaVencimiento(emision, 15));
      }
      // A credit sale is NOT closed with an auto-COBRO (fixed 5c semantics).
      expect(registrarCobro).not.toHaveBeenCalled();
    }
  });

  it("PR-4: an inactive client rejects the confirm with CLIENTE_INACTIVO — no NCF consumed, no stock moved", async () => {
    (leerClienteParaElegibilidadEnTx as jest.Mock).mockResolvedValue({
      esConsumidorFinal: false,
      identificacionFiscal: "131045677",
      plazoCreditoDias: 0,
      activo: false,
    });
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7 }, true);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.code).toBe("CLIENTE_INACTIVO");
    expect(consumirNcfEnTx).not.toHaveBeenCalled();
    expect(leerStockSucursalEnTx).not.toHaveBeenCalled();
    expect(evaluarCreditoPort.evaluarCreditoCliente).not.toHaveBeenCalled();
  });

  it("a credit rejection for a sale that is no longer BORRADOR reports VENTA_INMUTABLE (double-click, T5)", async () => {
    (evaluarCreditoPort.evaluarCreditoCliente as jest.Mock).mockResolvedValue({
      forma: "CREDITO",
      permitido: false,
      code: "LIMITE_CREDITO_EXCEDIDO",
      message: "x",
    });
    (leerVentaParaConfirmarEnTx as jest.Mock)
      .mockResolvedValueOnce(ventaBorrador)
      .mockResolvedValueOnce({ ...ventaBorrador, estado: "CONFIRMADA" });
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7 }, true);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.code).toBe("VENTA_INMUTABLE");
  });

  it("THROWS CONCURRENCIA_CONFLICTO when the flip misses an edited draft — the consume rolls back (v2r-10)", async () => {
    (confirmarVentaFlipEnTx as jest.Mock).mockResolvedValue({ flipUpdated: false });
    await expect(confirmarVenta(txMock, ctxMock, { id: 7 }, true)).rejects.toMatchObject({
      code: "CONCURRENCIA_CONFLICTO",
    });
    // The reject (never a returned error) is what aborts the caller's
    // `withTenantTransaction`, un-burning the already-consumed sequence number.
    expect(crearFacturaEnTx).not.toHaveBeenCalled();
  });

  // ---- CAMBIO (venta-cambio-monto-recibido D2/D6): PRE-CONSUME tendered-amount guard ----
  // ventaBorrador total = 100.00 + 18.00 ITBIS = 118.00.
  const sinEfectosFiscales = (): void => {
    expect(consumirNcfEnTx).not.toHaveBeenCalled();
    expect(confirmarVentaFlipEnTx).not.toHaveBeenCalled();
    expect(crearFacturaEnTx).not.toHaveBeenCalled();
    expect(registrarSalidasVenta).not.toHaveBeenCalled();
    expect(registrarCobro).not.toHaveBeenCalled();
  };

  it.each(["117.99", "0", "0.00"])(
    "CAMBIO: a CONTADO montoRecibido of %s (below the recomputed 118.00 / non-positive) fails CAMBIO_INVALIDO before any fiscal effect",
    async (montoRecibido) => {
      const resultado = await confirmarVenta(txMock, ctxMock, { id: 7, montoRecibido }, true);
      expect(resultado).toEqual({
        ok: false,
        code: "CAMBIO_INVALIDO",
        message: messageFor("CAMBIO_INVALIDO"),
      });
      sinEfectosFiscales();
    },
  );

  it("CAMBIO: a CREDITO sale carrying any montoRecibido fails CAMBIO_INVALIDO before any fiscal effect", async () => {
    (evaluarCreditoPort.evaluarCreditoCliente as jest.Mock).mockResolvedValue({
      forma: "CREDITO",
      permitido: true,
    });
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7, montoRecibido: "500.00" }, true);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.code).toBe("CAMBIO_INVALIDO");
    sinEfectosFiscales();
  });

  it("CAMBIO: a valid montoRecibido (>= total) is forwarded to registrarCobro with the full total", async () => {
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7, montoRecibido: "200.00" }, true);
    expect(resultado.ok).toBe(true);
    expect(registrarCobro).toHaveBeenCalledWith(txMock, ctxMock, {
      facturaId: 80,
      monto: "118.00",
      montoRecibido: "200.00",
    });
  });

  it("CAMBIO: montoRecibido equal to the total is accepted", async () => {
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7, montoRecibido: "118" }, true);
    expect(resultado.ok).toBe(true);
    expect(registrarCobro).toHaveBeenCalledWith(txMock, ctxMock, {
      facturaId: 80,
      monto: "118.00",
      montoRecibido: "118",
    });
  });

  it("CAMBIO: an absent montoRecibido keeps the exact current registrarCobro call (no key at all)", async () => {
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7 }, true);
    expect(resultado.ok).toBe(true);
    expect(registrarCobro).toHaveBeenCalledWith(txMock, ctxMock, { facturaId: 80, monto: "118.00" });
    const llamada = (registrarCobro as jest.Mock).mock.calls[0] as [unknown, unknown, object];
    expect(llamada[2]).not.toHaveProperty("montoRecibido");
  });

  it("CAMBIO D6: a retry on an already-CONFIRMADA sale is VENTA_INMUTABLE whatever montoRecibido is sent (never CAMBIO_INVALIDO)", async () => {
    (leerVentaParaConfirmarEnTx as jest.Mock).mockResolvedValue({
      ...ventaBorrador,
      estado: "CONFIRMADA",
    });
    for (const montoRecibido of ["1.00", "999.00"]) {
      const resultado = await confirmarVenta(txMock, ctxMock, { id: 7, montoRecibido }, true);
      expect(resultado).toEqual({
        ok: false,
        code: "VENTA_INMUTABLE",
        message: expect.any(String),
      });
    }
    sinEfectosFiscales();
  });

  it("returns VENTA_INMUTABLE for an already-CONFIRMADA sale BEFORE any flip call", async () => {
    (leerVentaParaConfirmarEnTx as jest.Mock).mockResolvedValue({
      ...ventaBorrador,
      estado: "CONFIRMADA",
    });
    const resultado = await confirmarVenta(txMock, ctxMock, { id: 7 }, true);
    expect(resultado).toEqual({
      ok: false,
      code: "VENTA_INMUTABLE",
      message: expect.any(String),
    });
    expect(confirmarVentaFlipEnTx).not.toHaveBeenCalled();
    expect(consumirNcfEnTx).not.toHaveBeenCalled();
  });
});
