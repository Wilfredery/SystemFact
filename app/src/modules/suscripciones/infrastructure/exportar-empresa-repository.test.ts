/**
 * Unit — per-company export repository (billing PR3b). The Prisma transaction client
 * is mocked at the model level so the tests pin the ONLY line that actually enforces
 * tenant scoping: every `where` clause, every `take` cap, and the relation-scoped
 * chains (movimientos/detalles via venta/inventario→sucursal). The audit helper's
 * mapping runs through the hard allowlist; raw values never reach the exported DTO.
 */

import {
  auditoriaParaExportarEnEmpresa,
  categoriasParaExportarEnEmpresa,
  clientesParaExportarEnEmpresa,
  cobrosParaExportarEnEmpresa,
  comprasParaExportarEnEmpresa,
  detallesVentaParaExportarEnEmpresa,
  empresaParaExportarEnEmpresa,
  eventosPaddleParaExportarEnEmpresa,
  facturasParaExportarEnEmpresa,
  inventarioParaExportarEnEmpresa,
  movimientosParaExportarEnEmpresa,
  notasCreditoParaExportarEnEmpresa,
  notasDebitoParaExportarEnEmpresa,
  productosParaExportarEnEmpresa,
  proveedoresParaExportarEnEmpresa,
  sucursalesParaExportarEnEmpresa,
  suscripcionesParaExportarEnEmpresa,
  usuariosParaExportarEnEmpresa,
  ventasParaExportarEnEmpresa,
} from "./exportar-empresa-repository";
import { LIMITE_EXPORTACION_EMPRESA } from "../domain/exportar-empresa";

const LIMITE = LIMITE_EXPORTACION_EMPRESA + 1;
const EMPRESA_ID = 7;

function txCon(models: Record<string, unknown>): unknown {
  const tx: Record<string, unknown> = {};
  for (const [modelo, findManyArgs] of Object.entries(models)) {
    if (modelo === "empresa") {
      tx.empresa = { findUnique: jest.fn().mockResolvedValue(findManyArgs) };
    } else {
      tx[modelo] = { findMany: jest.fn().mockResolvedValue(findManyArgs) };
    }
  }
  return tx;
}

function modeloFn(tx: unknown, modelo: string): jest.Mock {
  return (tx as Record<string, Record<string, jest.Mock>>)[modelo].findMany;
}

// Minimal mock row: the mapping runs over it, so every field the mappers call a
// method on must exist (dates need toISOString, money needs toFixed); the assertion
// under test is the CALL, not the mapping (mapping has its own focused tests).
const centavo = { toFixed: () => "0" };
const fila = {
  id: 1,
  createdAt: new Date(0),
  fecha: new Date(0),
  fechaHora: new Date(0),
  fechaEmision: new Date(0),
  inicio: new Date(0),
  recibidoEn: new Date(0),
  cantidad: centavo,
  cantidadMovida: centavo,
  cantidadAnterior: centavo,
  cantidadNueva: centavo,
  monto: centavo,
  itbis: centavo,
  limiteCredito: centavo,
  precioUnitario: centavo,
  descuentoLinea: centavo,
  tasaItbis: centavo,
  itbisLinea: centavo,
  subtotalLinea: centavo,
  subtotal: centavo,
  descuento: centavo,
  total: centavo,
  subtotalGravado: centavo,
  subtotalExento: centavo,
  retencionIsr: centavo,
  retencionItbis: centavo,
  precioCompra: centavo,
  precioVenta: centavo,
  costoPromedio: centavo,
  margenPorcentaje: null,
};

beforeEach(() => jest.clearAllMocks());

describe("exportar-empresa-repository — tenant scoping is pinned", () => {
  it("empresa reads by session id only", async () => {
    const findUnique = jest.fn().mockResolvedValue(fila);
    await empresaParaExportarEnEmpresa({ empresa: { findUnique } } as never, EMPRESA_ID);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: EMPRESA_ID },
      select: expect.any(Object),
    });
  });

  it.each([
    ["sucursal", sucursalesParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, "no take"],
    ["usuario", usuariosParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["cliente", clientesParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["proveedor", proveedoresParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["producto", productosParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["categoria", categoriasParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["venta", ventasParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    [
      "detalleVenta",
      detallesVentaParaExportarEnEmpresa,
      { venta: { empresaId: EMPRESA_ID } },
      LIMITE,
    ],
    ["factura", facturasParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["notaCredito", notasCreditoParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["notaDebito", notasDebitoParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["pago", cobrosParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["compra", comprasParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    [
      "movimientoInventario",
      movimientosParaExportarEnEmpresa,
      { inventario: { sucursal: { empresaId: EMPRESA_ID } } },
      LIMITE,
    ],
    ["movimientoAuditoria", auditoriaParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["suscripcion", suscripcionesParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
    ["eventoPaddle", eventosPaddleParaExportarEnEmpresa, { empresaId: EMPRESA_ID }, LIMITE],
  ] as const)(
    "%s queries where %p (take %p)",
    async (modelo, helper, donde, take) => {
      const tx = txCon({ [modelo]: [fila] });
      const args = take === "no take" ? [tx, EMPRESA_ID] : [tx, EMPRESA_ID, take];
      await helper(...(args as [never, number, number]));
      expect(modeloFn(tx, modelo)).toHaveBeenCalledWith(
        expect.objectContaining({
          where: donde,
          select: expect.any(Object),
          ...(take === "no take" ? {} : { take }),
        }),
      );
    },
  );

  it("inventory rows scope through the branch's company (Inventario carries no empresaId)", async () => {
    const tx = txCon({
      inventario: [
        {
          id: 1,
          sucursalId: 3,
          productoId: 9,
          cantidad: { toFixed: () => "5.000" },
          updatedAt: new Date(0),
        },
      ],
    });
    const filas = await inventarioParaExportarEnEmpresa(tx as never, EMPRESA_ID, LIMITE);
    expect(filas[0]).toEqual({
      id: 1,
      sucursalId: 3,
      productoId: 9,
      cantidad: "5.000",
      actualizadoEn: "1970-01-01T00:00:00.000Z",
    });
  });

  it("auditoria rows export the allowlisted projection, never raw values", async () => {
    const tx = txCon({
      movimientoAuditoria: [
        {
          id: 1,
          sucursalId: null,
          usuarioId: 11,
          fechaHora: new Date(0),
          accion: "LEER",
          entidad: "Producto",
          idEntidad: "9",
          valorAnterior: null,
          valorNuevo: JSON.stringify({ count: 3 }),
          motivo: null,
        },
        {
          id: 2,
          sucursalId: null,
          usuarioId: 11,
          fechaHora: new Date(0),
          accion: "CREAR",
          entidad: "Cliente",
          idEntidad: "5",
          valorAnterior: null,
          valorNuevo: JSON.stringify({ nombre: "María Pérez" }),
          motivo: null,
        },
      ],
    });
    const filas = await auditoriaParaExportarEnEmpresa(tx as never, EMPRESA_ID, LIMITE);
    // On the allowlist: the display-safe projection.
    expect(filas[0].cambio).toEqual({ anterior: null, nuevo: "3 resultados" });
    // Off the allowlist: null, and the raw JSON never appears in the DTO.
    expect(filas[1].cambio).toBeNull();
    expect(JSON.stringify(filas)).not.toContain("María Pérez");
  });
});
