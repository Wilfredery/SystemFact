import { Decimal } from "decimal.js";
import { desactivarCliente } from "./desactivar-cliente";
import {
  bloquearClienteEnTx,
  clienteByIdEnEmpresa,
  tieneVentasNoCanceladas,
  desactivarClienteEnTx,
  registrarAuditClienteEnTx,
} from "../infrastructure/cliente-repository";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/cliente-repository", () => ({
  bloquearClienteEnTx: jest.fn(),
  clienteByIdEnEmpresa: jest.fn(),
  tieneVentasNoCanceladas: jest.fn(),
  desactivarClienteEnTx: jest.fn(),
  registrarAuditClienteEnTx: jest.fn(),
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
const tx = {} as unknown as PrismaTx;

function makeCliente(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    empresaId: 1,
    nombre: "Acme SRL",
    telefono: "x",
    direccion: "y",
    identificacionFiscal: "131045677",
    tipoCliente: "MAYORISTA",
    esConsumidorFinal: false,
    creditoHabilitado: false,
    limiteCredito: new Decimal("0.00"),
    plazoCreditoDias: 30,
    activo: true,
    version: 1,
    ...overrides,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
    mockEventos.length = 0;
  (bloquearClienteEnTx as jest.Mock).mockResolvedValue(true);
  (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente());
  (tieneVentasNoCanceladas as jest.Mock).mockResolvedValue(false);
  (desactivarClienteEnTx as jest.Mock).mockResolvedValue({ deactivated: true });
});

describe("desactivarCliente", () => {
  it("PR-4: locks the row BEFORE the sale probe; a foreign id on the lock → CLIENTE_NO_ENCONTRADO, nothing else runs", async () => {
    (bloquearClienteEnTx as jest.Mock).mockResolvedValue(false);
    const result = await desactivarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CLIENTE_NO_ENCONTRADO");
    expect(bloquearClienteEnTx).toHaveBeenCalledWith(tx, 1, 5);
    expect(tieneVentasNoCanceladas).not.toHaveBeenCalled();
    expect(desactivarClienteEnTx).not.toHaveBeenCalled();
    expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
  });

  it("PR-4: the lock is taken before the probe", async () => {
    const orden: string[] = [];
    (bloquearClienteEnTx as jest.Mock).mockImplementation(async () => {
      orden.push("lock");
      return true;
    });
    (tieneVentasNoCanceladas as jest.Mock).mockImplementation(async () => {
      orden.push("probe");
      return false;
    });
    await desactivarCliente(tx, ctx, { id: 5 });
    expect(orden).toEqual(["lock", "probe"]);
  });

  it("CLI-DEACT-A: soft-deactivates and writes one CANCELAR audit (activo flip)", async () => {
    const result = await desactivarCliente(tx, ctx, { id: 5 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual({ id: 5, nombre: "Acme SRL" });
    expect(desactivarClienteEnTx).toHaveBeenCalledWith(tx, 1, 5);
    expect(registrarAuditClienteEnTx).toHaveBeenCalledWith(
      expect.anything(),
      ctx,
      "CANCELAR",
      5,
      { activo: true },
      { activo: false },
      "cliente.desactivado",
    );
  });

  it("CLI-DEACT: missing id → CLIENTE_NO_ENCONTRADO", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(null);
    const result = await desactivarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CLIENTE_NO_ENCONTRADO");
  });

  it("CLI-CF: deactivating a Consumidor Final → CONSUMIDOR_FINAL_PROTEGIDO", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(
      makeCliente({ esConsumidorFinal: true }),
    );
    const result = await desactivarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe(
      "CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO",
    );
    expect(desactivarClienteEnTx).not.toHaveBeenCalled();
  });

  it("CLI-DEACT-IDEMPOTENT: already inactive → CLIENTE_YA_INACTIVO, no write", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ activo: false }));
    const result = await desactivarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CLIENTE_YA_INACTIVO");
    expect(desactivarClienteEnTx).not.toHaveBeenCalled();
  });

  it("CLIENTE-R6: live (non-cancelled) sale reference blocks deactivation", async () => {
    (tieneVentasNoCanceladas as jest.Mock).mockResolvedValue(true);
    const result = await desactivarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CLIENTE_TIENE_VENTAS");
    expect(desactivarClienteEnTx).not.toHaveBeenCalled();
    expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
  });

  it("CLI-DEACT-RACE: lost deactivate race collapses to CLIENTE_YA_INACTIVO", async () => {
    (desactivarClienteEnTx as jest.Mock).mockResolvedValue({ deactivated: false });
    const result = await desactivarCliente(tx, ctx, { id: 5 });
    expect(result.ok === false && result.code).toBe("CLIENTE_YA_INACTIVO");
    expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
  });

  it("W2: the in-use probe runs INSIDE the widen scope; the write and audit run after the restore", async () => {

    (tieneVentasNoCanceladas as jest.Mock).mockImplementation(async () => {
      mockEventos.push("probe");
      return false;
    });
    (desactivarClienteEnTx as jest.Mock).mockImplementation(async () => {
      mockEventos.push("write");
      return { deactivated: true };
    });
    (registrarAuditClienteEnTx as jest.Mock).mockImplementation(async () => {
      mockEventos.push("audit");
    });
    await desactivarCliente(tx, ctx, { id: 5 });
    expect(mockEventos).toEqual(["widen:set", "probe", "widen:restore", "write", "audit"]);
  });

  it("W2: a refusal from the probe still restores the branch and writes nothing", async () => {

    (tieneVentasNoCanceladas as jest.Mock).mockImplementation(async () => {
      mockEventos.push("probe");
      return true;
    });
    const result = await desactivarCliente(tx, ctx, { id: 5 });
    expect(result.ok).toBe(false);
    expect(mockEventos).toEqual(["widen:set", "probe", "widen:restore"]);
    expect(desactivarClienteEnTx).not.toHaveBeenCalled();
  });
});
