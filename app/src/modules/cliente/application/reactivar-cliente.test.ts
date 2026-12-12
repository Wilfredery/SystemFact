import { Decimal } from "decimal.js";
import { reactivarCliente } from "./reactivar-cliente";
import {
  clienteByIdEnEmpresa,
  existeIdentificacionFiscalEnEmpresa,
  reactivarClienteEnTx,
  registrarAuditClienteEnTx,
} from "../infrastructure/cliente-repository";
import { ClienteDomainError } from "../domain/errors";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/cliente-repository", () => ({
  clienteByIdEnEmpresa: jest.fn(),
  existeIdentificacionFiscalEnEmpresa: jest.fn(),
  reactivarClienteEnTx: jest.fn(),
  registrarAuditClienteEnTx: jest.fn(),
}));

const ctx: TenantCtx = { empresaId: 1, sucursalId: 1, usuarioId: 1, esAdmin: true };
const tx = {} as unknown as PrismaTx;

function makeCliente(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    empresaId: 1,
    nombre: "Acme SRL",
    telefono: "809-555-0000",
    direccion: "Av. 1",
    identificacionFiscal: "131045677",
    tipoCliente: "MAYORISTA",
    esConsumidorFinal: false,
    creditoHabilitado: false,
    limiteCredito: new Decimal("0.00"),
    plazoCreditoDias: 30,
    activo: false,
    version: 4,
    ...overrides,
  };
}

const input = { id: 5, version: 4 };

function sinEscrituras() {
  expect(reactivarClienteEnTx).not.toHaveBeenCalled();
  expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
}

beforeEach(() => {
  jest.resetAllMocks();
  (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente());
  (existeIdentificacionFiscalEnEmpresa as jest.Mock).mockResolvedValue(false);
  (reactivarClienteEnTx as jest.Mock).mockResolvedValue({ reactivado: true });
});

describe("reactivarCliente (PR4 V2-2…V2-5)", () => {
  it("happy path: writes with the client version, audits ACTUALIZAR/cliente.reactivado, returns the re-read row", async () => {
    (clienteByIdEnEmpresa as jest.Mock)
      .mockResolvedValueOnce(makeCliente())
      .mockResolvedValueOnce(makeCliente({ activo: true, version: 5 }));
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: true, data: { id: 5, activo: true, version: 5 } });
    expect(reactivarClienteEnTx).toHaveBeenCalledWith(tx, 1, 5, 4);
    expect(registrarAuditClienteEnTx).toHaveBeenCalledTimes(1);
    expect(registrarAuditClienteEnTx).toHaveBeenCalledWith(
      tx,
      ctx,
      "ACTUALIZAR",
      5,
      { activo: false },
      { activo: true },
      "cliente.reactivado",
    );
  });

  it("V2-8: the audit carries only the activo flag and the fixed motivo (no personal data)", async () => {
    (clienteByIdEnEmpresa as jest.Mock)
      .mockResolvedValueOnce(makeCliente())
      .mockResolvedValueOnce(makeCliente({ activo: true, version: 5 }));
    await reactivarCliente(tx, ctx, input);
    const [, , , , anterior, nuevo, motivo] = (registrarAuditClienteEnTx as jest.Mock).mock.calls[0];
    const todo = JSON.stringify([anterior, nuevo, motivo]);
    for (const pii of ["Acme", "809-555-0000", "Av. 1", "131045677"]) expect(todo).not.toContain(pii);
    expect(Object.keys(anterior as object)).toEqual(["activo"]);
    expect(Object.keys(nuevo as object)).toEqual(["activo"]);
  });

  it("missing / foreign-tenant id → CLIENTE_NO_ENCONTRADO (tenant-scoped read), zero writes", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(null);
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "CLIENTE_NO_ENCONTRADO" });
    expect(clienteByIdEnEmpresa).toHaveBeenCalledWith(tx, 1, 5);
    sinEscrituras();
  });

  it("Consumidor Final → CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO, zero writes", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ esConsumidorFinal: true }));
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO" });
    sinEscrituras();
  });

  it("already active → CLIENTE_YA_ACTIVO with the frozen message, zero writes", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ activo: true }));
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toEqual({
      ok: false,
      code: "CLIENTE_YA_ACTIVO",
      message: "El cliente ya se encuentra activo",
    });
    sinEscrituras();
  });

  it("anonymized → reuses CLIENTE_YA_ANONIMIZADO, zero writes", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(
      makeCliente({ telefono: "ANONIMIZADO", direccion: "ANONIMIZADO" }),
    );
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "CLIENTE_YA_ANONIMIZADO" });
    sinEscrituras();
  });

  it("ordering: an anonymized PARCIAL client with credit returns YA_ANONIMIZADO, not a credit error", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(
      makeCliente({
        telefono: "ANONIMIZADO",
        direccion: "ANONIMIZADO",
        creditoHabilitado: true,
        limiteCredito: new Decimal("-1.00"),
        identificacionFiscal: null,
      }),
    );
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "CLIENTE_YA_ANONIMIZADO" });
    sinEscrituras();
  });

  it("V2-9: a deactivated credit client with a null RNC → CREDITO_REQUIERE_FISCAL_IDENTIDAD, nothing changes", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(
      makeCliente({ creditoHabilitado: true, identificacionFiscal: null }),
    );
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "CREDITO_REQUIERE_FISCAL_IDENTIDAD" });
    expect(existeIdentificacionFiscalEnEmpresa).not.toHaveBeenCalled();
    sinEscrituras();
  });

  it("V2-2: legacy credit limits (negative limit) → VALIDATION_ERROR, no silent reset", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(
      makeCliente({ limiteCredito: new Decimal("-5.00") }),
    );
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "VALIDATION_ERROR" });
    sinEscrituras();
  });

  it("V2-2: legacy zero-day term → VALIDATION_ERROR", async () => {
    (clienteByIdEnEmpresa as jest.Mock).mockResolvedValue(makeCliente({ plazoCreditoDias: 0 }));
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "VALIDATION_ERROR" });
    sinEscrituras();
  });

  it("V2-3: duplicate active RNC → CLIENTE_IDENTIFICACION_DUPLICADA from the pre-probe (self excluded), no write", async () => {
    (existeIdentificacionFiscalEnEmpresa as jest.Mock).mockResolvedValue(true);
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "CLIENTE_IDENTIFICACION_DUPLICADA" });
    expect(existeIdentificacionFiscalEnEmpresa).toHaveBeenCalledWith(tx, 1, "131045677", 5);
    sinEscrituras();
  });

  it("V2-3: a client without RNC skips the probe and reactivates", async () => {
    (clienteByIdEnEmpresa as jest.Mock)
      .mockResolvedValueOnce(makeCliente({ identificacionFiscal: null }))
      .mockResolvedValueOnce(makeCliente({ identificacionFiscal: null, activo: true, version: 5 }));
    const result = await reactivarCliente(tx, ctx, input);
    expect(result.ok).toBe(true);
    expect(existeIdentificacionFiscalEnEmpresa).not.toHaveBeenCalled();
  });

  it("V2-3: the probe runs BEFORE the write", async () => {
    (clienteByIdEnEmpresa as jest.Mock)
      .mockResolvedValueOnce(makeCliente())
      .mockResolvedValueOnce(makeCliente({ activo: true, version: 5 }));
    await reactivarCliente(tx, ctx, input);
    expect(
      (existeIdentificacionFiscalEnEmpresa as jest.Mock).mock.invocationCallOrder[0],
    ).toBeLessThan((reactivarClienteEnTx as jest.Mock).mock.invocationCallOrder[0]);
  });

  it("V2-3: a P2002 race backstop returns DUPLICADA immediately: no re-read, no audit", async () => {
    (reactivarClienteEnTx as jest.Mock).mockRejectedValue(
      new ClienteDomainError("CLIENTE_IDENTIFICACION_DUPLICADA"),
    );
    const result = await reactivarCliente(tx, ctx, input);
    expect(result).toMatchObject({ ok: false, code: "CLIENTE_IDENTIFICACION_DUPLICADA" });
    expect(clienteByIdEnEmpresa).toHaveBeenCalledTimes(1);
    expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
  });

  it("an unexpected database error is not swallowed", async () => {
    (reactivarClienteEnTx as jest.Mock).mockRejectedValue(new Error("boom"));
    await expect(reactivarCliente(tx, ctx, input)).rejects.toThrow("boom");
    expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
  });

  describe("V2-5: write matched no row → re-read and classify", () => {
    beforeEach(() => {
      (reactivarClienteEnTx as jest.Mock).mockResolvedValue({ reactivado: false });
    });

    it("someone else reactivated it first → CLIENTE_YA_ACTIVO", async () => {
      (clienteByIdEnEmpresa as jest.Mock)
        .mockResolvedValueOnce(makeCliente())
        .mockResolvedValueOnce(makeCliente({ activo: true, version: 5 }));
      const result = await reactivarCliente(tx, ctx, input);
      expect(result).toMatchObject({ ok: false, code: "CLIENTE_YA_ACTIVO" });
      expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
    });

    it("it was anonymized meanwhile → CLIENTE_YA_ANONIMIZADO", async () => {
      (clienteByIdEnEmpresa as jest.Mock)
        .mockResolvedValueOnce(makeCliente())
        .mockResolvedValueOnce(
          makeCliente({ telefono: "ANONIMIZADO", direccion: "ANONIMIZADO", version: 5 }),
        );
      const result = await reactivarCliente(tx, ctx, input);
      expect(result).toMatchObject({ ok: false, code: "CLIENTE_YA_ANONIMIZADO" });
      expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
    });

    it("stale version on a still-inactive row → CONCURRENCIA_CONFLICTO", async () => {
      (clienteByIdEnEmpresa as jest.Mock)
        .mockResolvedValueOnce(makeCliente())
        .mockResolvedValueOnce(makeCliente({ version: 9 }));
      const result = await reactivarCliente(tx, ctx, input);
      expect(result).toMatchObject({ ok: false, code: "CONCURRENCIA_CONFLICTO" });
      expect(registrarAuditClienteEnTx).not.toHaveBeenCalled();
    });

    it("row vanished on re-read → CONCURRENCIA_CONFLICTO", async () => {
      (clienteByIdEnEmpresa as jest.Mock)
        .mockResolvedValueOnce(makeCliente())
        .mockResolvedValueOnce(null);
      const result = await reactivarCliente(tx, ctx, input);
      expect(result).toMatchObject({ ok: false, code: "CONCURRENCIA_CONFLICTO" });
    });
  });
});
