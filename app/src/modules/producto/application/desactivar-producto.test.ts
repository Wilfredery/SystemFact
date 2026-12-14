import { Decimal } from "decimal.js";
import { desactivarProducto } from "./desactivar-producto";
import {
  bloquearProductoEnTx,
  obtenerProductoPorId,
  tieneMovimientosActivos,
  desactivarProductoEnTx,
  registrarProductoDesactivadoEnTx,
} from "../infrastructure/producto-repository";
import {
  PRODUCTO_NO_ENCONTRADO,
  PRODUCTO_YA_INACTIVO,
  PRODUCTO_TIENE_MOVIMIENTOS,
} from "../domain/errors";
import type { Producto } from "../domain/producto";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/producto-repository", () => ({
  bloquearProductoEnTx: jest.fn(),
  obtenerProductoPorId: jest.fn(),
  tieneMovimientosActivos: jest.fn(),
  desactivarProductoEnTx: jest.fn(),
  registrarProductoDesactivadoEnTx: jest.fn(),
}));


// W2: the widen helper is a pass-through recorder (a plain function, so
// jest.resetAllMocks cannot wipe it); `mockEventos` pins where the probe runs.
const mockEventos: string[] = [];
jest.mock("@/modules/tenant/infrastructure/widen-sucursal-guc", () => ({
  conSucursalAmpliadaEnTx: async <T,>(
    tx: unknown,
    _ctx: unknown,
    lectura: (tx: unknown) => Promise<T>,
  ): Promise<T> => {
    mockEventos.push("widen:set");
    try {
      return await lectura(tx);
    } finally {
      mockEventos.push("widen:restore");
    }
  },
}));

const ctx: TenantCtx = {
  empresaId: 1,
  sucursalId: 1,
  usuarioId: 1,
  esAdmin: true,
};

function makeTx(): PrismaTx {
  return {} as unknown as PrismaTx;
}

function makeProducto(overrides: Partial<Producto> = {}): Producto {
  return {
    id: 10,
    empresaId: 1,
    categoriaId: 1,
    codigo: "LAPTOP-001",
    nombre: "Laptop",
    descripcion: null,
    unidadMedida: "",
    precioVenta: new Decimal("50000.00"),
    itbis: {
      tasa: "18",
      vigenteDesde: new Date("2026-01-01"),
      vigenteHasta: null,
      aplicaRetencionITBIS: false,
    },
    margenPorcentaje: null,
    exento: false,
    activo: true,
    ...overrides,
  };
}

describe("desactivarProducto", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockEventos.length = 0;
    (bloquearProductoEnTx as jest.Mock).mockResolvedValue(true);
    (obtenerProductoPorId as jest.Mock).mockResolvedValue({
      producto: makeProducto(),
      version: 1,
    });
  });

  it("PROD-012-A: happy path deactivates and audits inside the transaction", async () => {
    (tieneMovimientosActivos as jest.Mock).mockResolvedValue(false);
    (desactivarProductoEnTx as jest.Mock).mockResolvedValue({ deactivated: true });

    const result = await desactivarProducto(makeTx(), ctx, { id: 10 });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.productoId).toBe(10);
      // codigo echoed so callers see the now-released code (partial unique).
      expect(result.codigo).toBe("LAPTOP-001");
    }
    expect(desactivarProductoEnTx).toHaveBeenCalledWith(
      expect.anything(),
      ctx.empresaId,
      10,
    );
    expect(registrarProductoDesactivadoEnTx).toHaveBeenCalledTimes(1);
  });

  it("PROD-012-B: active references block deactivation without any write", async () => {
    (tieneMovimientosActivos as jest.Mock).mockResolvedValue(true);

    const result = await desactivarProducto(makeTx(), ctx, { id: 10 });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PRODUCTO_TIENE_MOVIMIENTOS);
    // Explicit business guard, never P2003: soft-delete never trips FK restrict.
    expect(desactivarProductoEnTx).not.toHaveBeenCalled();
    expect(registrarProductoDesactivadoEnTx).not.toHaveBeenCalled();
  });

  it("already inactive returns PRODUCTO_YA_INACTIVO (no double audit)", async () => {
    (obtenerProductoPorId as jest.Mock).mockResolvedValue({
      producto: makeProducto({ activo: false }),
      version: 3,
    });

    const result = await desactivarProducto(makeTx(), ctx, { id: 10 });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PRODUCTO_YA_INACTIVO);
    expect(desactivarProductoEnTx).not.toHaveBeenCalled();
    expect(registrarProductoDesactivadoEnTx).not.toHaveBeenCalled();
  });

  it("concurrent deactivation (zero rows) maps to PRODUCTO_YA_INACTIVO", async () => {
    (tieneMovimientosActivos as jest.Mock).mockResolvedValue(false);
    (desactivarProductoEnTx as jest.Mock).mockResolvedValue({ deactivated: false });

    const result = await desactivarProducto(makeTx(), ctx, { id: 10 });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PRODUCTO_YA_INACTIVO);
    expect(registrarProductoDesactivadoEnTx).not.toHaveBeenCalled();
  });

  it("PR-4: a foreign id on the row lock → PRODUCTO_NO_ENCONTRADO, no read, probe or write", async () => {
    (bloquearProductoEnTx as jest.Mock).mockResolvedValue(false);

    const result = await desactivarProducto(makeTx(), ctx, { id: 999 });

    expect(result.ok === false && result.code).toBe(PRODUCTO_NO_ENCONTRADO);
    expect(bloquearProductoEnTx).toHaveBeenCalledWith(expect.anything(), 1, 999);
    expect(obtenerProductoPorId).not.toHaveBeenCalled();
    expect(tieneMovimientosActivos).not.toHaveBeenCalled();
    expect(desactivarProductoEnTx).not.toHaveBeenCalled();
  });

  it("PR-4: the row lock is taken before the movement probe", async () => {
    const orden: string[] = [];
    (bloquearProductoEnTx as jest.Mock).mockImplementation(async () => {
      orden.push("lock");
      return true;
    });
    (tieneMovimientosActivos as jest.Mock).mockImplementation(async () => {
      orden.push("probe");
      return true;
    });

    await desactivarProducto(makeTx(), ctx, { id: 10 });

    expect(orden).toEqual(["lock", "probe"]);
  });

  it("PROD-013-B: missing or foreign-tenant product returns PRODUCTO_NO_ENCONTRADO", async () => {
    (obtenerProductoPorId as jest.Mock).mockResolvedValue(null);

    const result = await desactivarProducto(makeTx(), ctx, { id: 999 });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PRODUCTO_NO_ENCONTRADO);
    expect(desactivarProductoEnTx).not.toHaveBeenCalled();
  });

  it("W2: the in-use probe runs INSIDE the widen scope; the write and audit run after the restore", async () => {

    (tieneMovimientosActivos as jest.Mock).mockImplementation(async () => {
      mockEventos.push("probe");
      return false;
    });
    (desactivarProductoEnTx as jest.Mock).mockImplementation(async () => {
      mockEventos.push("write");
      return { deactivated: true };
    });
    (registrarProductoDesactivadoEnTx as jest.Mock).mockImplementation(async () => {
      mockEventos.push("audit");
    });
    await desactivarProducto(makeTx(), ctx, { id: 10 });
    expect(mockEventos).toEqual(["widen:set", "probe", "widen:restore", "write", "audit"]);
  });

  it("W2: a refusal from the probe still restores the branch and writes nothing", async () => {

    (tieneMovimientosActivos as jest.Mock).mockImplementation(async () => {
      mockEventos.push("probe");
      return true;
    });
    const result = await desactivarProducto(makeTx(), ctx, { id: 10 });
    expect(result.ok).toBe(false);
    expect(mockEventos).toEqual(["widen:set", "probe", "widen:restore"]);
    expect(desactivarProductoEnTx).not.toHaveBeenCalled();
  });
});
