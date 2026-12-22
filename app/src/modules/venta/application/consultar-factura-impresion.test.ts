/**
 * Unit — the printable-invoice read's balance projection (audit PR-3, S5).
 *
 * `saldo` is money derived from the collections canonical query, so it is only
 * visible to a caller inside ROLES_COBROS. The flag is a REQUIRED parameter with
 * no default (fail closed): a caller that has not decided gets nothing, and a
 * restricted caller must never trigger the collections read at all — not merely
 * have its result dropped afterwards.
 */

import { Decimal } from "decimal.js";
import { consultarFacturaParaImpresion } from "./consultar-factura-impresion";
import { leerFacturaParaImpresionEnTx } from "@/modules/venta/infrastructure/venta-repository";
import { consultarSaldoCxcEnTx } from "@/modules/cobros/infrastructure/saldo-cxc.repository";
import { FACTURA_NO_ENCONTRADA } from "@/modules/venta/domain/errors";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("@/modules/venta/infrastructure/venta-repository", () => ({
  leerFacturaParaImpresionEnTx: jest.fn(),
}));

jest.mock("@/modules/cobros/infrastructure/saldo-cxc.repository", () => ({
  consultarSaldoCxcEnTx: jest.fn(),
}));

const tx = {} as unknown as PrismaTx;

const ctx: TenantCtx = {
  empresaId: 1,
  sucursalId: 1,
  usuarioId: 1,
  esAdmin: false,
};

function fila(estado: "VIGENTE" | "CANCELADA") {
  return {
    id: 55,
    ventaId: 77,
    tipoNcf: "B02",
    ncf: "B0200000522",
    correlativoInterno: "F-2026-000055",
    estado,
    fechaEmision: new Date("2026-01-10T14:30:00.000Z"),
    ventaFecha: new Date("2026-01-10T14:30:00.000Z"),
    ncfVigenciaFin: new Date("2030-06-30T23:59:59.000Z"),
    empresa: {
      nombreComercial: "Comercial Uno",
      razonSocial: "Comercial Uno SRL",
      rnc: "131234567",
      direccionFiscal: "Av. Principal 1",
      telefono: "809-555-0000",
      regimenFiscal: "NORMAL",
    },
    sucursal: { nombre: "Central", direccion: "Av. Principal 1", telefono: "809-555-0000" },
    cliente: { nombre: "Consumidor Final", identificacionFiscal: null, esConsumidorFinal: true },
    usuarioNombre: "cajero1",
    pagosDatos: [],
    lineas: [
      {
        productoNombre: "Arroz",
        cantidad: "1.000",
        precioUnitario: "100.00",
        tasaItbis: "18.00",
        descuentoLinea: "0.00",
        descuentoTipo: "PORCENTAJE",
        itbisLinea: "18.00",
        subtotalLinea: "118.00",
      },
    ],
    subtotalGravado: "100.00",
    subtotalExento: "0.00",
    descuento: "0.00",
    itbis: "18.00",
    total: new Decimal("118.00").toFixed(2),
  };
}

const FILA_SALDO = {
  facturaId: 55,
  total: "118.00",
  cobrosAplicados: "118.00",
  saldoPendiente: "0.00",
};

describe("consultarFacturaParaImpresion — saldo exposure (audit PR-3, S5)", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (consultarSaldoCxcEnTx as jest.Mock).mockResolvedValue([FILA_SALDO]);
  });

  it("verSaldo true keeps the derived balance for a VIGENTE invoice (authorized role unchanged)", async () => {
    (leerFacturaParaImpresionEnTx as jest.Mock).mockResolvedValue(fila("VIGENTE"));

    const result = await consultarFacturaParaImpresion(tx, ctx, { facturaId: 55 }, true);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.saldo).toEqual({
      total: "118.00",
      cobrosAplicados: "118.00",
      saldoPendiente: "0.00",
    });
    // The canonical query carries the caller's tenant context, never a bare id.
    expect(consultarSaldoCxcEnTx).toHaveBeenCalledWith(tx, ctx);
  });

  it("verSaldo false nulls the balance on a VIGENTE invoice and never reads collections", async () => {
    (leerFacturaParaImpresionEnTx as jest.Mock).mockResolvedValue(fila("VIGENTE"));

    const result = await consultarFacturaParaImpresion(tx, ctx, { facturaId: 55 }, false);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The invoice itself still renders: only the money read is withheld.
    expect(result.data.estado).toBe("VIGENTE");
    expect(result.data.total).toBe("118.00");
    expect(result.data.saldo).toBeNull();
    expect(consultarSaldoCxcEnTx).not.toHaveBeenCalled();
  });

  it("a CANCELADA invoice keeps its null balance for any caller (preserved behaviour)", async () => {
    (leerFacturaParaImpresionEnTx as jest.Mock).mockResolvedValue(fila("CANCELADA"));

    const result = await consultarFacturaParaImpresion(tx, ctx, { facturaId: 55 }, true);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.estado).toBe("CANCELADA");
    expect(result.data.saldo).toBeNull();
    expect(consultarSaldoCxcEnTx).not.toHaveBeenCalled();
  });

  it("a missing or foreign-tenant invoice fails closed before any balance read", async () => {
    (leerFacturaParaImpresionEnTx as jest.Mock).mockResolvedValue(null);

    const result = await consultarFacturaParaImpresion(tx, ctx, { facturaId: 999 }, true);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe(FACTURA_NO_ENCONTRADA);
    expect(consultarSaldoCxcEnTx).not.toHaveBeenCalled();
  });
});
