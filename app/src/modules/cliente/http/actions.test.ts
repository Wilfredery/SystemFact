import { Decimal } from "decimal.js";
import {
  crearClienteAction,
  obtenerClienteAction,
  listarClientesAction,
  actualizarClienteAction,
  desactivarClienteAction,
  anonimizarClienteAction,
  reactivarClienteAction,
  obtenerPermisosClienteAction,
} from "./actions";
import { crearCliente } from "../application/crear-cliente";
import { obtenerCliente } from "../application/obtener-cliente";
import { listarClientes } from "../application/listar-clientes";
import { actualizarCliente } from "../application/actualizar-cliente";
import { desactivarCliente } from "../application/desactivar-cliente";
import { anonimizarCliente } from "../application/anonimizar-cliente";
import { reactivarCliente } from "../application/reactivar-cliente";
import { tieneRolPermitidoEnTx } from "../infrastructure/cliente-repository";
import { messageFor, NO_AUTORIZADO, SESION_INVALIDA, VALIDATION_ERROR } from "../domain/errors";
import type { Cliente } from "../domain/cliente";
import { toDto } from "./shared";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn(),
}));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(),
}));
jest.mock("../application/crear-cliente", () => {
  const actual = jest.requireActual("../application/crear-cliente");
  return {
    crearCliente: jest.fn(),
    llevaCreditoEnCreacion: actual.llevaCreditoEnCreacion,
  };
});
jest.mock("../application/obtener-cliente", () => ({ obtenerCliente: jest.fn() }));
jest.mock("../application/listar-clientes", () => ({ listarClientes: jest.fn() }));
jest.mock("../application/actualizar-cliente", () => {
  const actual = jest.requireActual("../application/actualizar-cliente");
  return {
    actualizarCliente: jest.fn(),
    llevaCamposDeCredito: actual.llevaCamposDeCredito,
  };
});
jest.mock("../application/desactivar-cliente", () => ({
  desactivarCliente: jest.fn(),
}));
jest.mock("../application/anonimizar-cliente", () => ({
  anonimizarCliente: jest.fn(),
}));
jest.mock("../application/reactivar-cliente", () => ({
  reactivarCliente: jest.fn(),
}));
jest.mock("../infrastructure/cliente-repository", () => ({
  tieneRolPermitidoEnTx: jest.fn(),
}));

import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";

const mockCtx = { empresaId: 1, sucursalId: 1, usuarioId: 1, esAdmin: false };

beforeEach(() => {
  jest.resetAllMocks();
  (createClient as jest.Mock).mockResolvedValue({});
  (withTenantTransaction as jest.Mock).mockImplementation(
    (_c: unknown, fn: (t: unknown) => Promise<unknown>) => fn({}),
  );
});

function mockSession() {
  (getCurrentTenantContext as jest.Mock).mockResolvedValue(mockCtx);
}

function makeCliente(overrides: Record<string, unknown> = {}) {
  return {
    id: 4,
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
    activo: true,
    version: 1,
    ...overrides,
  };
}

const crearInput = {
  nombre: "Acme SRL",
  telefono: "809-555-0000",
  direccion: "Av. 1",
  identificacionFiscal: "131-04567-7",
  tipoCliente: "MAYORISTA",
};

describe("crearClienteAction", () => {
  it("happy path returns a Decimal-as-string DTO and requires the manage group", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (crearCliente as jest.Mock).mockResolvedValue({ ok: true, data: makeCliente() });

    const result = await crearClienteAction(crearInput);

    expect(result.ok).toBe(true);
    if (result.ok) {
      // Money crosses as a fixed-point string, never a float (AGENTS.md).
      expect(result.data.limiteCredito).toBe("0.00");
      expect(result.data.id).toBe(4);
    }
    // Clientes screen S3 (owner L9): Operador and Despachador are view-only,
    // so creating a client is Administrador-only. One-line group edit in
    // http/shared.ts when that changes.
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(
      expect.anything(), 1, 1, ["Administrador"],
    );
  });

  it("invalid payload → VALIDATION_ERROR before any DB access", async () => {
    const result = await crearClienteAction({ ...crearInput, nombre: "" });
    expect(result.ok === false && result.error.code).toBe(VALIDATION_ERROR);
    expect(crearCliente).not.toHaveBeenCalled();
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });

  it.each(["telefono", "direccion"] as const)(
    "V2-1: the reserved placeholder in %s fails Zod before the DB",
    async (campo) => {
      const result = await crearClienteAction({ ...crearInput, [campo]: "ANONIMIZADO" });
      expect(result.ok === false && result.error.code).toBe(VALIDATION_ERROR);
      expect(withTenantTransaction).not.toHaveBeenCalled();
      expect(crearCliente).not.toHaveBeenCalled();
    },
  );

  it("null session → SESION_INVALIDA", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);
    const result = await crearClienteAction(crearInput);
    expect(result.ok === false && result.error.code).toBe(SESION_INVALIDA);
  });

  it("forbidden role → NO_AUTORIZADO without delegating", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);
    const result = await crearClienteAction(crearInput);
    expect(result.ok === false && result.error.code).toBe(NO_AUTORIZADO);
    expect(crearCliente).not.toHaveBeenCalled();
  });

  it("use-case error forwarded with stable code", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (crearCliente as jest.Mock).mockResolvedValue({
      ok: false, code: "CLIENTE_IDENTIFICACION_DUPLICADA",
      message: messageFor("CLIENTE_IDENTIFICACION_DUPLICADA"),
    });
    const result = await crearClienteAction(crearInput);
    expect(result.ok === false && result.error.code).toBe(
      "CLIENTE_IDENTIFICACION_DUPLICADA",
    );
  });
});

describe("actualizarClienteAction", () => {
  it("ordinary-field edit passes the CRUD gate and delegates to the use case", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (actualizarCliente as jest.Mock).mockResolvedValue({
      ok: true, data: makeCliente({ id: 5, version: 3 }),
    });
    const result = await actualizarClienteAction({ id: 5, version: 2, nombre: "Nuevo" });
    expect(result.ok).toBe(true);
    // TWO role checks (re-pinned from 1, JD-A-004): the CRUD gate, then the
    // UNCONDITIONAL ROLES_GESTION_CREDITO projection flag that decides whether
    // the returned DTO may carry credit terms. The second call is a projection
    // read, NOT a gate — no credit field was carried, so the credit GATE that
    // can refuse an edit never ran.
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
  });

  it("credit-field edit by a non-admin → NO_AUTORIZADO, use case NOT called", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock)
      .mockResolvedValueOnce(true) // CRUD gate passes (Operador)
      .mockResolvedValueOnce(false); // Admin-only credit gate fails
    const result = await actualizarClienteAction({
      id: 5, version: 2, creditoHabilitado: true,
    });
    expect(result.ok === false && result.error.code).toBe(NO_AUTORIZADO);
    expect(actualizarCliente).not.toHaveBeenCalled();
    // The admin-only gate is checked with ["Administrador"].
    expect(tieneRolPermitidoEnTx).toHaveBeenLastCalledWith(
      expect.anything(), 1, 1, ["Administrador"],
    );
  });

  it("credit-field edit by an admin → second gate passes and delegates", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (actualizarCliente as jest.Mock).mockResolvedValue({
      ok: true, data: makeCliente({ version: 3, creditoHabilitado: true }),
    });
    const result = await actualizarClienteAction({
      id: 5, version: 2, creditoHabilitado: true, limiteCredito: "500.00",
    });
    expect(result.ok).toBe(true);
    expect(actualizarCliente).toHaveBeenCalled();
    // Manage gate + credit gate + the projection flag for toDto (JD-A-004).
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(3);
    if (!result.ok) throw new Error("expected ok");
    // Authorized shape: the projection flag is true, so the terms are present.
    expect(result.data.limiteCredito).toBe("0.00");
    expect(result.data.plazoCreditoDias).toBe(30);
  });

  it.each([
    ["telefono", "ANONIMIZADO"],
    ["direccion", " anonimizadó "],
  ] as const)(
    "V2-1: the reserved placeholder in %s fails Zod before the DB",
    async (campo, valor) => {
      const result = await actualizarClienteAction({ id: 4, version: 1, [campo]: valor });
      expect(result.ok === false && result.error.code).toBe(VALIDATION_ERROR);
      expect(withTenantTransaction).not.toHaveBeenCalled();
      expect(actualizarCliente).not.toHaveBeenCalled();
    },
  );

  it("empty patch fails Zod before the DB", async () => {
    const result = await actualizarClienteAction({ id: 5, version: 2 });
    expect(result.ok === false && result.error.code).toBe(VALIDATION_ERROR);
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });
});

describe("obtenerClienteAction", () => {
  it("returns the DTO on success", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (obtenerCliente as jest.Mock).mockResolvedValue({ ok: true, data: makeCliente() });
    const result = await obtenerClienteAction({ id: 4 });
    expect(result.ok === true && result.data.id).toBe(4);
  });

  it("S1 restricted role: both credit terms are null and creditoHabilitado is still returned", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock)
      .mockResolvedValueOnce(true) // view gate
      .mockResolvedValueOnce(false); // ROLES_GESTION_CREDITO projection flag
    (obtenerCliente as jest.Mock).mockResolvedValue({
      ok: true,
      data: makeCliente({
        creditoHabilitado: true,
        limiteCredito: new Decimal("20000.00"),
        plazoCreditoDias: 15,
      }),
    });

    const result = await obtenerClienteAction({ id: 4 });

    if (!result.ok) throw new Error("expected ok");
    expect(result.data.limiteCredito).toBeNull();
    expect(result.data.plazoCreditoDias).toBeNull();
    expect(result.data.creditoHabilitado).toBe(true);
    // One gate + one flag query on the same transaction, never a per-read reuse
    // of the other action's `puedeVerCredito` boolean.
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
  });
});

describe("listarClientesAction", () => {
  it("limit above 100 fails Zod before the use case", async () => {
    const result = await listarClientesAction({ page: 1, limit: 500 });
    expect(result.ok === false && result.error.code).toBe(VALIDATION_ERROR);
    expect(listarClientes).not.toHaveBeenCalled();
  });
  it("maps items to DTOs", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (listarClientes as jest.Mock).mockResolvedValue({
      ok: true, data: { items: [makeCliente()], total: 1, page: 1 },
    });
    const result = await listarClientesAction({ page: 1, limit: 25 });
    // Administrador shape: the ROLES_GESTION_CREDITO flag is true for the
    // mocked caller, so the credit terms cross the boundary unchanged.
    expect(result.ok === true && result.data.items[0].limiteCredito).toBe("0.00");
  });

  it("S1 restricted role: BOTH credit terms are null, creditoHabilitado still present, ONE flag query for N rows", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock)
      .mockResolvedValueOnce(true) // view gate (Operador/Despachador)
      .mockResolvedValueOnce(false); // ROLES_GESTION_CREDITO projection flag
    (listarClientes as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        items: [
          makeCliente({
            creditoHabilitado: true,
            limiteCredito: new Decimal("20000.00"),
            plazoCreditoDias: 15,
          }),
          makeCliente({ id: 6, nombre: "Bar Doña Tatica" }),
        ],
        total: 2,
        page: 1,
      },
    });

    const result = await listarClientesAction({ page: 1, limit: 25 });

    if (!result.ok) throw new Error("expected ok");
    expect(result.data.items).toHaveLength(2);
    for (const row of result.data.items) {
      // No term anywhere in the payload — not `undefined`, and never a value.
      expect(row.limiteCredito).toBeNull();
      expect(row.plazoCreditoDias).toBeNull();
      // Owner decision: the yes/no flag stays visible to sales roles.
      expect(typeof row.creditoHabilitado).toBe("boolean");
    }
    expect(result.data.items[0].creditoHabilitado).toBe(true);
    // Computed ONCE per request (view gate + flag), never once per row (2 rows).
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
  });

  // F2 slice B task 2.3 (R-V27, DTO contract test ONLY — zero production change;
  // ClienteDto/toDto already ship the three credit fields per shared.ts:29-59).
  it("DTO row carries the credit profile with Decimal-string money and NO email/auth field (ADR-014)", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (listarClientes as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        items: [makeCliente({ creditoHabilitado: true, limiteCredito: new Decimal("20000.00"), plazoCreditoDias: 15 })],
        total: 1,
        page: 1,
      },
    });
    const result = await listarClientesAction({ page: 1, limit: 25 });
    if (!result.ok) throw new Error("expected ok");
    const row = result.data.items[0];
    expect(row.creditoHabilitado).toBe(true);
    expect(typeof row.limiteCredito).toBe("string"); // Decimal-string money, never a float
    expect(row.limiteCredito).toBe("20000.00");
    expect(row.plazoCreditoDias).toBe(15);
    // ADR-014: the access identifier is nombreUsuario/unique code — email is
    // NEVER a credential, so no email/auth-related field maps across the row.
    const keys = Object.keys(row);
    expect(keys).not.toContain("email");
    expect(keys.filter((k) => /mail|auth|password|usuario.*@|supabase/i.test(k))).toEqual([]);
  });
});

describe("desactivarClienteAction", () => {
  it("requires Administrador and returns the id", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (desactivarCliente as jest.Mock).mockResolvedValue({
      ok: true, data: { id: 9, nombre: "Acme" },
    });
    const result = await desactivarClienteAction({ id: 9 });
    expect(result.ok === true && result.data).toEqual({ id: 9 });
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(
      expect.anything(), 1, 1, ["Administrador"],
    );
  });
  it("non-admin → NO_AUTORIZADO", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);
    const result = await desactivarClienteAction({ id: 9 });
    expect(result.ok === false && result.error.code).toBe(NO_AUTORIZADO);
    expect(desactivarCliente).not.toHaveBeenCalled();
  });
});

describe("anonimizarClienteAction (Ley 172-13)", () => {
  it("S7: requires Administrador (ROLES_ADMIN_ONLY) and returns the use-case data", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (anonimizarCliente as jest.Mock).mockResolvedValue({
      ok: true, data: { id: 9, modo: "PARCIAL", conservados: ["nombre", "identificacionFiscal"] },
    });
    const result = await anonimizarClienteAction({ id: 9 });
    expect(result.ok === true && result.data.modo).toBe("PARCIAL");
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(expect.anything(), 1, 1, ["Administrador"]);
    expect(anonimizarCliente).toHaveBeenCalledWith(expect.anything(), mockCtx, { id: 9 });
  });
  it("non-admin → NO_AUTORIZADO with zero use-case calls", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);
    const result = await anonimizarClienteAction({ id: 9 });
    expect(result.ok === false && result.error.code).toBe(NO_AUTORIZADO);
    expect(anonimizarCliente).not.toHaveBeenCalled();
  });
  it("no session → SESION_INVALIDA, no transaction", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);
    const result = await anonimizarClienteAction({ id: 9 });
    expect(result.ok === false && result.error.code).toBe(SESION_INVALIDA);
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });
  it("invalid input fails Zod before session or DB", async () => {
    const result = await anonimizarClienteAction({ id: -1 });
    expect(result.ok === false && result.error.code).toBe(VALIDATION_ERROR);
    expect(createClient).not.toHaveBeenCalled();
  });
  it("use-case error code and Spanish message are forwarded", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (anonimizarCliente as jest.Mock).mockResolvedValue({
      ok: false, code: "CLIENTE_YA_ANONIMIZADO", message: messageFor("CLIENTE_YA_ANONIMIZADO"),
    });
    const result = await anonimizarClienteAction({ id: 9 });
    expect(result).toEqual({
      ok: false,
      error: { code: "CLIENTE_YA_ANONIMIZADO", message: "Los datos personales del cliente ya fueron anonimizados" },
    });
  });
});

describe("reactivarClienteAction (PR4 V2-4/V2-9)", () => {
  it("requires Administrador, runs under withTenantTransaction verificar and returns the DTO with the new version", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (reactivarCliente as jest.Mock).mockResolvedValue({
      ok: true,
      data: makeCliente({ id: 9, activo: true, version: 6 }),
    });
    const result = await reactivarClienteAction({ id: 9, version: 5 });
    expect(result.ok === true && result.data).toMatchObject({
      id: 9,
      activo: true,
      version: 6,
      anonimizado: false,
      limiteCredito: "0.00",
    });
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(expect.anything(), 1, 1, ["Administrador"]);
    // Admin gate + the projection flag for toDto (JD-A-004).
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
    expect(reactivarCliente).toHaveBeenCalledWith(expect.anything(), mockCtx, { id: 9, version: 5 });
    expect((withTenantTransaction as jest.Mock).mock.calls[0][2]).toEqual({ suscripcion: "verificar" });
  });
  it("non-admin → NO_AUTORIZADO with zero use-case calls", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);
    const result = await reactivarClienteAction({ id: 9, version: 5 });
    expect(result.ok === false && result.error.code).toBe(NO_AUTORIZADO);
    expect(reactivarCliente).not.toHaveBeenCalled();
    // A refused write returns before the projection flag: it costs nothing.
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(1);
  });
  it("no session → SESION_INVALIDA, no transaction", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);
    const result = await reactivarClienteAction({ id: 9, version: 5 });
    expect(result.ok === false && result.error.code).toBe(SESION_INVALIDA);
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });
  it.each([
    [{ id: 9 }],
    [{ id: 9, version: 0 }],
    [{ id: -1, version: 1 }],
    [{ id: 9, version: 1.5 }],
    ["9"],
  ])("invalid input %j fails Zod before session or DB", async (entrada) => {
    const result = await reactivarClienteAction(entrada);
    expect(result.ok === false && result.error.code).toBe(VALIDATION_ERROR);
    expect(createClient).not.toHaveBeenCalled();
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });
  it("use-case error code and Spanish message are forwarded (idempotent YA_ACTIVO)", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (reactivarCliente as jest.Mock).mockResolvedValue({
      ok: false,
      code: "CLIENTE_YA_ACTIVO",
      message: "El cliente ya se encuentra activo",
    });
    const result = await reactivarClienteAction({ id: 9, version: 5 });
    expect(result).toEqual({
      ok: false,
      error: { code: "CLIENTE_YA_ACTIVO", message: "El cliente ya se encuentra activo" },
    });
  });
});

describe("ClienteDto.anonimizado (PR4 D2)", () => {
  async function dtoDe(overrides: Record<string, unknown>) {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (obtenerCliente as jest.Mock).mockResolvedValue({ ok: true, data: makeCliente(overrides) });
    const result = await obtenerClienteAction({ id: 4 });
    if (!result.ok) throw new Error("expected ok");
    return result.data;
  }
  it("true for an inactive row holding the placeholder in telefono and direccion", async () => {
    const dto = await dtoDe({ activo: false, telefono: "ANONIMIZADO", direccion: "ANONIMIZADO" });
    expect(dto.anonimizado).toBe(true);
  });
  it("false for an ACTIVE row that merely holds the literal (V2-1 forgery)", async () => {
    const dto = await dtoDe({ activo: true, telefono: "ANONIMIZADO", direccion: "ANONIMIZADO" });
    expect(dto.anonimizado).toBe(false);
  });
  it("false for an ordinary inactive row", async () => {
    const dto = await dtoDe({ activo: false });
    expect(dto.anonimizado).toBe(false);
  });
});

describe("Cliente role seam (Clientes screen S3)", () => {
  it("the list is open to the view group, never to a literal role name", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (listarClientes as jest.Mock).mockResolvedValue({
      ok: true, data: { items: [makeCliente()], total: 1, page: 1, limit: 25 },
    });

    const result = await listarClientesAction({ page: 1, limit: 25 });

    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(
      expect.anything(), 1, 1, ["Administrador", "Operador", "Despachador"],
    );
    expect(result.ok).toBe(true);
  });

  it("reading one client uses the view group, not the manage group", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (obtenerCliente as jest.Mock).mockResolvedValue({ ok: true, data: makeCliente() });

    await obtenerClienteAction({ id: 4 });

    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(
      expect.anything(), 1, 1, ["Administrador", "Operador", "Despachador"],
    );
  });

  it("a credit-bearing creation by a non-admin → NO_AUTORIZADO with zero writes", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock)
      .mockResolvedValueOnce(true) // manage gate (a future wider group)
      .mockResolvedValueOnce(false); // credit gate

    const result = await crearClienteAction({ ...crearInput, creditoHabilitado: true });

    expect(result.ok === false && result.error.code).toBe(NO_AUTORIZADO);
    expect(crearCliente).not.toHaveBeenCalled();
    expect(tieneRolPermitidoEnTx).toHaveBeenLastCalledWith(
      expect.anything(), 1, 1, ["Administrador"],
    );
  });

  it("a credit-bearing creation by an admin keeps the terms and pays the third (projection) query", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (crearCliente as jest.Mock).mockResolvedValue({
      ok: true,
      data: makeCliente({
        creditoHabilitado: true,
        limiteCredito: new Decimal("20000.00"),
        plazoCreditoDias: 15,
      }),
    });

    const result = await crearClienteAction({
      ...crearInput,
      creditoHabilitado: true,
      limiteCredito: "20000.00",
      plazoCreditoDias: 15,
    });

    if (!result.ok) throw new Error("expected ok");
    // Authorized shape unchanged (PRESERVE): the projection flag is true here, so
    // the terms cross exactly as they did before this change.
    expect(result.data.limiteCredito).toBe("20000.00");
    expect(result.data.plazoCreditoDias).toBe(15);
    expect(result.data.creditoHabilitado).toBe(true);
    // manage gate + credit gate + the projection flag for toDto (JD-A-004).
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(3);
  });

  it("a plain creation by an admin runs no extra credit GATE, only the projection flag", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);
    (crearCliente as jest.Mock).mockResolvedValue({ ok: true, data: makeCliente() });

    await crearClienteAction(crearInput);

    // TWO calls (re-pinned from 1, JD-A-004): the manage gate, then the
    // UNCONDITIONAL ROLES_GESTION_CREDITO projection flag for toDto. The intent
    // survives — a plain creation still runs no credit-gate authorization that
    // can refuse it; the second call is a projection read. Pinning 1 again would
    // mean the response DTO was built from a hardcoded flag.
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
  });
});

describe("obtenerPermisosClienteAction", () => {
  it("answers manage and credit visibility from the named role groups", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(true);

    const result = await obtenerPermisosClienteAction();

    if (!result.ok) throw new Error("expected ok");
    expect(result.data).toEqual({ puedeGestionar: true, puedeVerCredito: true });
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledWith(
      expect.anything(), 1, 1, ["Administrador"],
    );
  });

  it("view-only callers get neither manage nor credit visibility", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock).mockResolvedValue(false);

    const result = await obtenerPermisosClienteAction();

    if (!result.ok) throw new Error("expected ok");
    expect(result.data).toEqual({ puedeGestionar: false, puedeVerCredito: false });
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
  });

  it("no session → SESION_INVALIDA and no role query", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);

    const result = await obtenerPermisosClienteAction();

    expect(result.ok === false && result.error.code).toBe(SESION_INVALIDA);
    expect(tieneRolPermitidoEnTx).not.toHaveBeenCalled();
  });
});

// S1 (audit PR-3, JD-A-001) — `toDto(c, verCredito)`: the credit TERMS are
// Administrador-only in the response projection, while the yes/no flag and the
// classification stay visible to every view role (owner decisions 2026-12-13).
// `verCredito` is a REQUIRED parameter with no default, so no call site can
// silently fall back to "visible".
describe("toDto credit projection (S1)", () => {
  function clienteReal(overrides: Record<string, unknown> = {}): Cliente {
    return makeCliente(overrides) as unknown as Cliente;
  }

  it("verCredito=false nulls BOTH credit terms and keeps creditoHabilitado/tipoCliente", () => {
    const dto = toDto(
      clienteReal({
        creditoHabilitado: true,
        limiteCredito: new Decimal("20000.00"),
        plazoCreditoDias: 15,
      }),
      false,
    );

    expect(dto.limiteCredito).toBeNull();
    expect(dto.plazoCreditoDias).toBeNull();
    // Owner decision: sales roles keep the yes/no flag (and the type, which the
    // POS derives the sale form from).
    expect(dto.creditoHabilitado).toBe(true);
    expect(dto.tipoCliente).toBe("MAYORISTA");
  });

  it("verCredito=true keeps the authorized shape unchanged", () => {
    const dto = toDto(
      clienteReal({
        creditoHabilitado: true,
        limiteCredito: new Decimal("20000.00"),
        plazoCreditoDias: 15,
      }),
      true,
    );

    // Decimal-string money, never a float (AGENTS.md).
    expect(dto.limiteCredito).toBe("20000.00");
    expect(dto.plazoCreditoDias).toBe(15);
  });
});

// JD-A-004 — the write path built a ClienteDto too. Each write action decides
// the projection from ROLES_GESTION_CREDITO inside its own transaction, AFTER
// its gates, so a caller whose manage group ever widens (or a new admin-ish
// role reaching reactivar's ROLES_ADMIN_ONLY gate) cannot receive credit terms
// just because the write succeeded. Fail closed: the flag is read, never assumed.
describe("write-path credit projection wiring (JD-A-004)", () => {
  it("crear: a false projection flag returns no credit terms but still reports creditoHabilitado", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock)
      .mockResolvedValueOnce(true) // manage gate
      .mockResolvedValueOnce(false); // ROLES_GESTION_CREDITO projection flag
    (crearCliente as jest.Mock).mockResolvedValue({
      ok: true,
      data: makeCliente({
        creditoHabilitado: true,
        limiteCredito: new Decimal("20000.00"),
        plazoCreditoDias: 15,
      }),
    });

    const result = await crearClienteAction(crearInput);

    if (!result.ok) throw new Error("expected ok");
    expect(result.data.limiteCredito).toBeNull();
    expect(result.data.plazoCreditoDias).toBeNull();
    expect(result.data.creditoHabilitado).toBe(true);
    // The decision came from the role group, not a literal `true`: exactly one
    // flag read beyond the manage gate.
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
    expect(tieneRolPermitidoEnTx).toHaveBeenLastCalledWith(
      expect.anything(), 1, 1, ["Administrador"],
    );
  });

  it("actualizar: a false projection flag returns no credit terms but still reports creditoHabilitado", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock)
      .mockResolvedValueOnce(true) // manage gate
      .mockResolvedValueOnce(false); // projection flag
    (actualizarCliente as jest.Mock).mockResolvedValue({
      ok: true,
      data: makeCliente({
        id: 5,
        version: 3,
        creditoHabilitado: true,
        limiteCredito: new Decimal("20000.00"),
        plazoCreditoDias: 15,
      }),
    });

    const result = await actualizarClienteAction({ id: 5, version: 2, nombre: "Nuevo" });

    if (!result.ok) throw new Error("expected ok");
    expect(result.data.limiteCredito).toBeNull();
    expect(result.data.plazoCreditoDias).toBeNull();
    expect(result.data.creditoHabilitado).toBe(true);
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
  });

  it("reactivar: a false projection flag returns no credit terms but still reports creditoHabilitado", async () => {
    mockSession();
    (tieneRolPermitidoEnTx as jest.Mock)
      .mockResolvedValueOnce(true) // ROLES_ADMIN_ONLY gate
      .mockResolvedValueOnce(false); // projection flag
    (reactivarCliente as jest.Mock).mockResolvedValue({
      ok: true,
      data: makeCliente({
        id: 9,
        version: 6,
        creditoHabilitado: true,
        limiteCredito: new Decimal("20000.00"),
        plazoCreditoDias: 15,
      }),
    });

    const result = await reactivarClienteAction({ id: 9, version: 5 });

    if (!result.ok) throw new Error("expected ok");
    expect(result.data.limiteCredito).toBeNull();
    expect(result.data.plazoCreditoDias).toBeNull();
    expect(result.data.creditoHabilitado).toBe(true);
    expect(tieneRolPermitidoEnTx).toHaveBeenCalledTimes(2);
  });
});
