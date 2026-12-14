/**
 * @jest-environment jsdom
 *
 * Clientes screen tests (odd/tasks/clientes.md, T1: S1-S4). The `"use server"`
 * action module is mocked at the HTTP boundary, so the island is tested against
 * the actions' result contract, never a database.
 *
 * S3 is asserted as ZERO markup, not as disabled controls: a view-only caller
 * (Operador, Despachador) gets no manage button, no actions column and no credit
 * fields at all — hiding is the courtesy, the actions re-check on the server.
 */

import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  ClientesScreen,
  type ClientesInicial,
} from "../ClientesScreen";
import type { FiltrosClientes } from "../clientes-filtros";
import {
  actualizarClienteAction,
  crearClienteAction,
  desactivarClienteAction,
  anonimizarClienteAction,
  reactivarClienteAction,
  listarClientesAction,
  obtenerClienteAction,
} from "@/modules/cliente/http/actions";
import type { ClienteDto } from "@/modules/cliente/http/shared";

// jsdom has no layout engine: floating-ui's autoUpdate spins forever there, so
// the menu positioning subscription is stubbed in tests (positions are covered by e2e).
jest.mock("@floating-ui/dom", () => ({
  ...jest.requireActual("@floating-ui/dom"),
  autoUpdate: () => () => {},
}));

jest.mock("@/modules/cliente/http/actions", () => ({
  listarClientesAction: jest.fn(),
  obtenerClienteAction: jest.fn(),
  crearClienteAction: jest.fn(),
  actualizarClienteAction: jest.fn(),
  desactivarClienteAction: jest.fn(),
  anonimizarClienteAction: jest.fn(),
  reactivarClienteAction: jest.fn(),
  obtenerPermisosClienteAction: jest.fn(),
}));

const mockListar = jest.mocked(listarClientesAction);
const mockObtener = jest.mocked(obtenerClienteAction);
const mockCrear = jest.mocked(crearClienteAction);
const mockActualizar = jest.mocked(actualizarClienteAction);
const mockDesactivar = jest.mocked(desactivarClienteAction);
const mockAnonimizar = jest.mocked(anonimizarClienteAction);
const mockReactivar = jest.mocked(reactivarClienteAction);

const FILTROS: FiltrosClientes = { busqueda: "", estado: "activos" };

const ACME: ClienteDto = {
  id: 4,
  anonimizado: false,
  nombre: "Acme SRL",
  telefono: "809-555-0000",
  direccion: "Av. 1",
  identificacionFiscal: "131045677",
  tipoCliente: "MAYORISTA",
  esConsumidorFinal: false,
  creditoHabilitado: true,
  limiteCredito: "20000.00",
  plazoCreditoDias: 30,
  activo: true,
  version: 3,
};

const JUAN: ClienteDto = {
  ...ACME,
  id: 5,
  nombre: "Juan Pérez",
  telefono: "809-555-1111",
  identificacionFiscal: "00113918205",
  tipoCliente: "MINORISTA",
  creditoHabilitado: false,
  limiteCredito: "0.00",
  plazoCreditoDias: 30,
};

type ListadoClientes = {
  items: ClienteDto[];
  total: number;
  page: number;
  limit: number;
};

function salida(parcial: Partial<ListadoClientes> = {}): ListadoClientes {
  return { items: [ACME, JUAN], total: 2, page: 1, limit: 25, ...parcial };
}

function montar({
  inicial = { ok: true, data: salida() },
  puedeGestionar = true,
  puedeVerCredito = true,
  filtros = FILTROS,
}: {
  inicial?: ClientesInicial;
  puedeGestionar?: boolean;
  puedeVerCredito?: boolean;
  filtros?: FiltrosClientes;
} = {}) {
  return render(
    <ClientesScreen
      inicial={inicial}
      filtrosIniciales={filtros}
      puedeGestionar={puedeGestionar}
      puedeVerCredito={puedeVerCredito}
    />,
  );
}

function resolverListado(data: ListadoClientes): void {
  mockListar.mockResolvedValueOnce({ ok: true, data });
}

beforeEach(() => {
  jest.resetAllMocks();
});

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

/** Opens the row split-button menu and returns the chosen item (S3). */
async function abrirMenuFila(nombre: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: `Más acciones de ${nombre}` }));
  });
  return screen.findByRole("menu");
}

async function elegirAccionFila(nombre: string, accion: string) {
  await abrirMenuFila(nombre);
  await act(async () => {
    fireEvent.click(screen.getByRole("menuitem", { name: accion }));
  });
}

function escribirConfirmacion(dialogo: HTMLElement, texto: string): void {
  fireEvent.change(within(dialogo).getByLabelText(/Escriba el nombre del cliente/), {
    target: { value: texto },
  });
}

describe("ClientesScreen — list, filters and pagination (S1, S4)", () => {
  it("renders one row per client with RNC, phone, type, credit and status", () => {
    montar();

    for (const columna of [
      "Nombre",
      "RNC / Cédula",
      "Teléfono",
      "Tipo",
      "Crédito",
      "Límite",
      "Plazo",
      "Estado",
    ]) {
      expect(screen.getByRole("columnheader", { name: columna })).toBeInTheDocument();
    }

    const acme = within(screen.getByTestId("cliente-fila-4"));
    expect(acme.getByText("Acme SRL")).toBeInTheDocument();
    expect(acme.getByText("131045677")).toBeInTheDocument();
    expect(acme.getByText("809-555-0000")).toBeInTheDocument();
    expect(acme.getByText("Mayorista")).toBeInTheDocument();
    expect(acme.getByText("Sí")).toBeInTheDocument();
    expect(acme.getByText("RD$ 20,000.00")).toBeInTheDocument();
    expect(acme.getByText("30 días")).toBeInTheDocument();
    expect(acme.getByText("Activo")).toBeInTheDocument();
  });

  it("S3: a view-only caller (Operador/Despachador) gets no manage markup and no credit fields", () => {
    montar({ puedeGestionar: false, puedeVerCredito: false });

    expect(screen.queryByRole("button", { name: "+ Nuevo cliente" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Acciones" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Editar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Desactivar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Más acciones/ })).toBeNull();

    // Credit fields are admin-only even in view mode (S3).
    for (const columna of ["Crédito", "Límite", "Plazo"]) {
      expect(screen.queryByRole("columnheader", { name: columna })).toBeNull();
    }
    expect(screen.queryByText("RD$ 20,000.00")).toBeNull();

    // The read side still works: they sell to and collect from these clients.
    expect(screen.getByLabelText("Buscar cliente")).toBeInTheDocument();
    expect(screen.getByTestId("cliente-fila-4")).toBeInTheDocument();

    // Rows plus an error alert cannot co-exist: the alert only replaces the
    // list (`inicial.ok === false`) or reports a failed re-query. The E2E
    // assertion this pins is scoped to `main` for that reason.
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("S3: the manage caller sees the create control, the row actions and the credit columns", () => {
    montar();

    expect(screen.getByRole("button", { name: "+ Nuevo cliente" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Acciones" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar Acme SRL" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Más acciones de Acme SRL" })).toBeInTheDocument();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("JD-A-003: a row whose credit terms are null (restricted DTO shape) renders without crashing and shows no amount", () => {
    montar({
      inicial: {
        ok: true,
        data: salida({
          items: [{ ...ACME, limiteCredito: null, plazoCreditoDias: null }],
          total: 1,
        }),
      },
    });

    const fila = screen.getByTestId("cliente-fila-4");
    // The render guard: formatearMonto never receives null (no "RD$ NaN", no
    // throw) and the missing term degrades to the table's plain dash.
    expect(within(fila).queryByText(/RD\$/)).toBeNull();
    expect(within(fila).getByText("—")).toBeInTheDocument();
  });

  it("S1: the status filter re-queries from page 1 with the chosen estado", async () => {
    montar();
    resolverListado(salida({ items: [JUAN], total: 1 }));

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Filtrar por estado"), {
        target: { value: "todos" },
      });
    });

    expect(mockListar).toHaveBeenCalledWith({ page: 1, limit: 25, estado: "todos" });
    await waitFor(() => expect(screen.getByTestId("cliente-fila-5")).toBeInTheDocument());
  });

  it("S1: the search is debounced and searches by name or RNC/cédula", async () => {
    montar();
    jest.useFakeTimers();

    fireEvent.change(screen.getByLabelText("Buscar cliente"), {
      target: { value: "  acme " },
    });
    expect(mockListar).not.toHaveBeenCalled();

    resolverListado(salida({ items: [ACME], total: 1 }));
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(mockListar).toHaveBeenCalledWith({
      page: 1,
      limit: 25,
      estado: "activos",
      buscar: "acme",
    });
  });

  it("S4: paginates 25 per page and disables Anterior on the first page", async () => {
    montar({ inicial: { ok: true, data: salida({ total: 60 }) } });

    expect(screen.getByText("Página 1 de 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();

    resolverListado(salida({ total: 60, page: 2 }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    });

    expect(mockListar).toHaveBeenCalledWith({ page: 2, limit: 25, estado: "activos" });
    await waitFor(() => expect(screen.getByText("Página 2 de 3")).toBeInTheDocument());
  });

  it("shows the empty state and the server refusal message", () => {
    montar({ inicial: { ok: true, data: salida({ items: [], total: 0 }) } });
    expect(
      screen.getByText("No hay clientes que coincidan con los filtros."),
    ).toBeInTheDocument();
    cleanup();

    montar({ inicial: { ok: false, message: "No tiene permisos para listar clientes" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No tiene permisos para listar clientes",
    );
  });
});

describe("ClientesScreen — create dialog (S1, S3)", () => {
  it("collects the contact, fiscal and credit fields and calls crearClienteAction", async () => {
    montar();
    mockCrear.mockResolvedValueOnce({ ok: true, data: ACME });
    resolverListado(salida({ items: [ACME], total: 1 }));

    fireEvent.click(screen.getByRole("button", { name: "+ Nuevo cliente" }));
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByRole("heading", { name: "Nuevo cliente" })).toBeInTheDocument();

    fireEvent.change(within(dialogo).getByLabelText("Nombre o razón social *"), {
      target: { value: "Comercial Nueva SRL" },
    });
    fireEvent.change(within(dialogo).getByLabelText("RNC / Cédula"), {
      target: { value: "131045677" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Teléfono *"), {
      target: { value: "809-555-2222" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Dirección *"), {
      target: { value: "Calle 2" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Tipo de cliente *"), {
      target: { value: "MAYORISTA" },
    });
    fireEvent.click(within(dialogo).getByLabelText("Habilitar crédito"));
    fireEvent.change(within(dialogo).getByLabelText("Límite de crédito"), {
      target: { value: "15000.00" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Plazo de crédito (días)"), {
      target: { value: "15" },
    });

    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    });

    expect(mockCrear).toHaveBeenCalledWith({
      nombre: "Comercial Nueva SRL",
      identificacionFiscal: "131045677",
      telefono: "809-555-2222",
      direccion: "Calle 2",
      tipoCliente: "MAYORISTA",
      creditoHabilitado: true,
      limiteCredito: "15000.00",
      plazoCreditoDias: 15,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mockListar).toHaveBeenCalledWith({ page: 1, limit: 25, estado: "activos" });
    expect(await screen.findByRole("status")).toHaveTextContent("Cliente creado.");
  });

  it("S3: credit fields are absent for a caller without credit visibility and never sent", async () => {
    montar({ puedeGestionar: true, puedeVerCredito: false });
    mockCrear.mockResolvedValueOnce({ ok: true, data: JUAN });

    fireEvent.click(screen.getByRole("button", { name: "+ Nuevo cliente" }));
    const dialogo = screen.getByRole("dialog");

    expect(within(dialogo).queryByLabelText("Habilitar crédito")).toBeNull();
    expect(within(dialogo).queryByLabelText("Límite de crédito")).toBeNull();
    expect(within(dialogo).queryByLabelText("Plazo de crédito (días)")).toBeNull();

    fireEvent.change(within(dialogo).getByLabelText("Nombre o razón social *"), {
      target: { value: "Juan Pérez" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Teléfono *"), {
      target: { value: "809-555-1111" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Dirección *"), {
      target: { value: "Calle 3" },
    });
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    });

    expect(mockCrear).toHaveBeenCalledWith({
      nombre: "Juan Pérez",
      identificacionFiscal: null,
      telefono: "809-555-1111",
      direccion: "Calle 3",
      tipoCliente: "MINORISTA",
    });
  });

  it("S4: an RNC/cédula the DGII rule refuses is stopped in the form (no action call)", async () => {
    montar();

    fireEvent.click(screen.getByRole("button", { name: "+ Nuevo cliente" }));
    const dialogo = screen.getByRole("dialog");
    fireEvent.change(within(dialogo).getByLabelText("Nombre o razón social *"), {
      target: { value: "Acme SRL" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Teléfono *"), {
      target: { value: "809-555-0000" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Dirección *"), {
      target: { value: "Av. 1" },
    });
    fireEvent.change(within(dialogo).getByLabelText("RNC / Cédula"), {
      target: { value: "123456789" },
    });

    expect(within(dialogo).getByText(/RNC .*cédula/)).toBeInTheDocument();
    expect(within(dialogo).getByRole("button", { name: "Guardar" })).toBeDisabled();
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    });
    expect(mockCrear).not.toHaveBeenCalled();
  });

  it("S4: a credit limit the server would refuse is stopped in the form", async () => {
    montar();

    fireEvent.click(screen.getByRole("button", { name: "+ Nuevo cliente" }));
    const dialogo = screen.getByRole("dialog");
    fireEvent.change(within(dialogo).getByLabelText("Nombre o razón social *"), {
      target: { value: "Acme SRL" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Teléfono *"), {
      target: { value: "809-555-0000" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Dirección *"), {
      target: { value: "Av. 1" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Límite de crédito"), {
      target: { value: "15,000" },
    });

    expect(within(dialogo).getByText(/Monto inválido/)).toBeInTheDocument();
    expect(within(dialogo).getByRole("button", { name: "Guardar" })).toBeDisabled();
  });

  it("shows the server message and keeps the dialog open when creation is refused", async () => {
    montar();
    mockCrear.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "CLIENTE_IDENTIFICACION_DUPLICADA",
        message: "Ya existe un cliente activo con esa identificación fiscal en la empresa",
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "+ Nuevo cliente" }));
    const dialogo = screen.getByRole("dialog");
    fireEvent.change(within(dialogo).getByLabelText("Nombre o razón social *"), {
      target: { value: "Acme SRL" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Teléfono *"), {
      target: { value: "809-555-0000" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Dirección *"), {
      target: { value: "Av. 1" },
    });
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    });

    expect(
      await within(dialogo).findByText(
        "Ya existe un cliente activo con esa identificación fiscal en la empresa",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("ClientesScreen — edit dialog (S1, S4)", () => {
  it("prefills from a fresh single-client read and submits id + version", async () => {
    montar();
    mockObtener.mockResolvedValueOnce({ ok: true, data: ACME });
    mockActualizar.mockResolvedValueOnce({ ok: true, data: { ...ACME, version: 4 } });
    resolverListado(salida());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Editar Acme SRL" }));
    });

    expect(mockObtener).toHaveBeenCalledWith({ id: 4 });
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByRole("heading", { name: "Editar cliente" })).toBeInTheDocument();
    expect(within(dialogo).getByLabelText("Nombre o razón social *")).toHaveValue("Acme SRL");
    expect(within(dialogo).getByLabelText("RNC / Cédula")).toHaveValue("131045677");
    expect(within(dialogo).getByLabelText("Teléfono *")).toHaveValue("809-555-0000");
    expect(within(dialogo).getByLabelText("Dirección *")).toHaveValue("Av. 1");
    expect(within(dialogo).getByLabelText("Tipo de cliente *")).toHaveValue("MAYORISTA");
    expect(within(dialogo).getByLabelText("Límite de crédito")).toHaveValue("20000.00");
    expect(within(dialogo).getByLabelText("Plazo de crédito (días)")).toHaveValue(30);

    fireEvent.change(within(dialogo).getByLabelText("Teléfono *"), {
      target: { value: "809-555-9999" },
    });
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    });

    expect(mockActualizar).toHaveBeenCalledWith({
      id: 4,
      version: 3,
      nombre: "Acme SRL",
      identificacionFiscal: "131045677",
      telefono: "809-555-9999",
      direccion: "Av. 1",
      tipoCliente: "MAYORISTA",
      creditoHabilitado: true,
      limiteCredito: "20000.00",
      plazoCreditoDias: 30,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("status")).toHaveTextContent("Cliente actualizado.");
  });

  it("S4: a stale version maps to the fixed conflict message and no silent overwrite", async () => {
    montar();
    mockObtener.mockResolvedValueOnce({ ok: true, data: ACME });
    mockActualizar.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "CONCURRENCIA_CONFLICTO",
        message: "Otro usuario modificó el cliente; recargue y reintente",
      },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Editar Acme SRL" }));
    });
    const dialogo = screen.getByRole("dialog");
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    });

    expect(
      await within(dialogo).findByText(
        "Otro usuario modificó el cliente; recargue y reintente",
      ),
    ).toBeInTheDocument();
  });

  it("shows the refusal when the fresh read fails and opens no dialog", async () => {
    montar();
    mockObtener.mockResolvedValueOnce({
      ok: false,
      error: { code: "CLIENTE_NO_ENCONTRADO", message: "El cliente no existe en la empresa" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Editar Acme SRL" }));
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("El cliente no existe en la empresa");
  });
});

describe("ClientesScreen — deactivate with confirmation (S4)", () => {
  it("asks first, then deactivates and refreshes; the client is never deleted", async () => {
    montar();
    mockDesactivar.mockResolvedValueOnce({ ok: true, data: { id: 4 } });
    resolverListado(salida({ items: [JUAN], total: 1 }));

    await elegirAccionFila("Acme SRL", "Desactivar");
    const dialogo = screen.getByRole("dialog");
    expect(
      within(dialogo).getByRole("heading", { name: "Desactivar cliente" }),
    ).toBeInTheDocument();
    expect(dialogo.textContent).toContain("Acme SRL");
    expect(dialogo.textContent).toContain("No se elimina");
    expect(mockDesactivar).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Desactivar" }));
    });

    expect(mockDesactivar).toHaveBeenCalledWith({ id: 4 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("status")).toHaveTextContent("Cliente desactivado.");
    expect(mockListar).toHaveBeenCalledWith({ page: 1, limit: 25, estado: "activos" });
  });

  it("keeps the dialog open with the server reason when deactivation is refused", async () => {
    montar();
    mockDesactivar.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "CLIENTE_TIENE_VENTAS",
        message: "El cliente tiene ventas no canceladas y no puede desactivarse",
      },
    });

    await elegirAccionFila("Acme SRL", "Desactivar");
    const dialogo = screen.getByRole("dialog");
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Desactivar" }));
    });

    expect(
      await within(dialogo).findByText(
        "El cliente tiene ventas no canceladas y no puede desactivarse",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockListar).not.toHaveBeenCalled();
  });
});

describe("ClientesScreen — personal-data export link (Ley 172-13)", () => {
  it("managers get a plain download link per client; non-managers get none", async () => {
    montar();
    await abrirMenuFila("Acme SRL");
    const enlace = screen.getByRole("menuitem", { name: "Exportar datos" });
    expect(enlace).toHaveAttribute("href", "/clientes/4/exportar-datos");
    expect(enlace).toHaveTextContent("Exportar datos");
    cleanup();
    montar({ puedeGestionar: false, puedeVerCredito: false });
    expect(screen.queryByRole("link", { name: /Exportar datos/ })).toBeNull();
  });
});

describe("ClientesScreen — anonymize with confirmation (Ley 172-13)", () => {
  it("non-managers see no Anonimizar control", () => {
    montar({ puedeGestionar: false, puedeVerCredito: false });
    expect(screen.queryByRole("button", { name: /Anonimizar/ })).toBeNull();
  });

  it("states what is erased and kept, asks first, then anonymizes and refreshes", async () => {
    montar();
    mockAnonimizar.mockResolvedValueOnce({
      ok: true,
      data: { id: 4, modo: "PARCIAL", conservados: ["nombre", "identificacionFiscal"] },
    });
    resolverListado(salida({ items: [JUAN], total: 1 }));

    await elegirAccionFila("Acme SRL", "Anonimizar");
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByRole("heading", { name: "Anonimizar cliente" })).toBeInTheDocument();
    expect(dialogo.textContent).toContain("irreversible");
    expect(dialogo.textContent).toContain("se rechaza mientras el cliente tenga saldo pendiente");
    expect(dialogo.textContent).toContain("se borran su nombre, teléfono, dirección y RNC/cédula");
    expect(dialogo.textContent).toContain("Se conservan su nombre y su RNC/cédula");
    expect(mockAnonimizar).not.toHaveBeenCalled();

    escribirConfirmacion(dialogo, "Acme SRL");
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Anonimizar" }));
    });

    expect(mockAnonimizar).toHaveBeenCalledTimes(1);
    expect(mockAnonimizar).toHaveBeenCalledWith({ id: 4 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("status")).toHaveTextContent("Cliente anonimizado");
  });

  it("disables the confirm button while sending (no double submit)", async () => {
    montar();
    let resolver: (v: Awaited<ReturnType<typeof anonimizarClienteAction>>) => void = () => {};
    mockAnonimizar.mockReturnValueOnce(new Promise((res) => { resolver = res; }));
    await elegirAccionFila("Acme SRL", "Anonimizar");
    const dialogo = screen.getByRole("dialog");
    const boton = within(dialogo).getByRole("button", { name: "Anonimizar" });
    escribirConfirmacion(dialogo, "Acme SRL");
    await act(async () => { fireEvent.click(boton); });
    expect(boton).toBeDisabled();
    await act(async () => { fireEvent.click(boton); });
    expect(mockAnonimizar).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolver({ ok: false, error: { code: "NO_AUTORIZADO", message: "No tiene permisos para realizar esta acción" } });
    });
  });

  it("keeps the dialog open with the catalog message when refused", async () => {
    montar();
    mockAnonimizar.mockResolvedValueOnce({
      ok: false,
      error: { code: "CLIENTE_YA_ANONIMIZADO", message: "Los datos personales del cliente ya fueron anonimizados" },
    });
    await elegirAccionFila("Acme SRL", "Anonimizar");
    const dialogo = screen.getByRole("dialog");
    escribirConfirmacion(dialogo, "Acme SRL");
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Anonimizar" }));
    });
    expect(
      await within(dialogo).findByText("Los datos personales del cliente ya fueron anonimizados"),
    ).toBeInTheDocument();
    expect(mockListar).not.toHaveBeenCalled();
  });
});

describe("ClientesScreen — anonymize typed confirmation (PR4 V2-6)", () => {
  async function abrir() {
    montar();
    await elegirAccionFila("Acme SRL", "Anonimizar");
    return screen.getByRole("dialog");
  }
  const botonConfirmar = (d: HTMLElement) =>
    within(d).getByRole("button", { name: "Anonimizar" });

  it("keeps the confirm button disabled until the typed text names the client", async () => {
    const dialogo = await abrir();
    expect(botonConfirmar(dialogo)).toBeDisabled();
    escribirConfirmacion(dialogo, "Acme");
    expect(botonConfirmar(dialogo)).toBeDisabled();
    escribirConfirmacion(dialogo, "Acme SRL");
    expect(botonConfirmar(dialogo)).toBeEnabled();
    expect(mockAnonimizar).not.toHaveBeenCalled();
  });

  it("matches ignoring case, accents and extra spaces", async () => {
    mockObtener.mockReset();
    montar({
      inicial: { ok: true, data: salida({ items: [{ ...ACME, nombre: "José Pérez" }], total: 1 }) },
    });
    await elegirAccionFila("José Pérez", "Anonimizar");
    const dialogo = screen.getByRole("dialog");
    escribirConfirmacion(dialogo, "  JOSE   perez ");
    expect(botonConfirmar(dialogo)).toBeEnabled();
  });

  it("Enter submits only when the typed name matches", async () => {
    mockAnonimizar.mockResolvedValueOnce({
      ok: true,
      data: { id: 4, modo: "COMPLETA", conservados: [] },
    });
    resolverListado(salida({ items: [JUAN], total: 1 }));
    const dialogo = await abrir();
    const campo = within(dialogo).getByLabelText(/Escriba el nombre del cliente/);
    escribirConfirmacion(dialogo, "Otro");
    await act(async () => {
      fireEvent.keyDown(campo, { key: "Enter" });
    });
    expect(mockAnonimizar).not.toHaveBeenCalled();
    escribirConfirmacion(dialogo, "acme srl");
    await act(async () => {
      fireEvent.keyDown(campo, { key: "Enter" });
    });
    expect(mockAnonimizar).toHaveBeenCalledTimes(1);
    expect(mockAnonimizar).toHaveBeenCalledWith({ id: 4 });
  });

  it("clears the typed text when the dialog is closed and reopened", async () => {
    const dialogo = await abrir();
    escribirConfirmacion(dialogo, "Acme SRL");
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await elegirAccionFila("Acme SRL", "Anonimizar");
    const nuevo = screen.getByRole("dialog");
    expect(within(nuevo).getByLabelText(/Escriba el nombre del cliente/)).toHaveValue("");
    expect(botonConfirmar(nuevo)).toBeDisabled();
  });

  it("explains that anonymization is refused while the client owes money", async () => {
    const dialogo = await abrir();
    expect(dialogo.textContent).toContain("mientras el cliente tenga saldo pendiente");
  });

  it("shows the saldo-pendiente refusal verbatim and keeps the dialog open", async () => {
    const mensaje =
      "El cliente todavía debe dinero. Debe cobrarse o saldarse antes de anonimizar sus datos";
    mockAnonimizar.mockResolvedValueOnce({
      ok: false,
      error: { code: "CLIENTE_TIENE_SALDO_PENDIENTE", message: mensaje },
    });
    const dialogo = await abrir();
    escribirConfirmacion(dialogo, "Acme SRL");
    await act(async () => {
      fireEvent.click(botonConfirmar(dialogo));
    });
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent(mensaje);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockListar).not.toHaveBeenCalled();
  });
});

describe("ClientesScreen — reactivate with confirmation (PR4 D1)", () => {
  const INACTIVO: ClienteDto = { ...ACME, activo: false, version: 7 };
  const inicialInactivo = {
    ok: true,
    data: salida({ items: [INACTIVO], total: 1 }),
  } as const;

  async function abrir() {
    montar({ inicial: inicialInactivo, filtros: { busqueda: "", estado: "inactivos" } });
    await elegirAccionFila("Acme SRL", "Reactivar");
    return screen.getByRole("dialog");
  }

  it("asks first with the name and RNC, then reactivates with {id, version} and refreshes", async () => {
    mockReactivar.mockResolvedValueOnce({ ok: true, data: { ...INACTIVO, activo: true } });
    resolverListado(salida({ items: [], total: 0 }));
    const dialogo = await abrir();
    expect(within(dialogo).getByRole("heading", { name: "Reactivar cliente" })).toBeInTheDocument();
    expect(dialogo.textContent).toContain("Acme SRL");
    expect(dialogo.textContent).toContain("131045677");
    expect(mockReactivar).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Reactivar" }));
    });

    expect(mockReactivar).toHaveBeenCalledTimes(1);
    expect(mockReactivar).toHaveBeenCalledWith({ id: 4, version: 7 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("status")).toHaveTextContent("Cliente reactivado.");
    expect(mockListar).toHaveBeenCalledTimes(1);
  });

  it("treats CLIENTE_YA_ACTIVO as success and refreshes", async () => {
    mockReactivar.mockResolvedValueOnce({
      ok: false,
      error: { code: "CLIENTE_YA_ACTIVO", message: "El cliente ya se encuentra activo" },
    });
    resolverListado(salida({ items: [], total: 0 }));
    const dialogo = await abrir();
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Reactivar" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("status")).toHaveTextContent("Cliente reactivado.");
    expect(mockListar).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open with the server message for any other refusal", async () => {
    mockReactivar.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "CONCURRENCIA_CONFLICTO",
        message: "El registro fue modificado por otro usuario. Recargue e intente de nuevo",
      },
    });
    const dialogo = await abrir();
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Reactivar" }));
    });
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent(
      "El registro fue modificado por otro usuario",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockListar).not.toHaveBeenCalled();
  });

  it("disables the confirm button while sending (no double submit)", async () => {
    let resolver: (v: Awaited<ReturnType<typeof reactivarClienteAction>>) => void = () => {};
    mockReactivar.mockReturnValueOnce(new Promise((res) => { resolver = res; }));
    const dialogo = await abrir();
    const boton = within(dialogo).getByRole("button", { name: "Reactivar" });
    await act(async () => { fireEvent.click(boton); });
    expect(boton).toBeDisabled();
    await act(async () => { fireEvent.click(boton); });
    expect(mockReactivar).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolver({ ok: false, error: { code: "NO_AUTORIZADO", message: "Solo un administrador puede reactivar clientes" } });
    });
  });

  it("an anonymized row offers neither Reactivar nor Anonimizar", async () => {
    montar({
      inicial: {
        ok: true,
        data: salida({ items: [{ ...INACTIVO, anonimizado: true }], total: 1 }),
      },
      filtros: { busqueda: "", estado: "inactivos" },
    });
    await abrirMenuFila("Acme SRL");
    expect(screen.queryByRole("menuitem", { name: "Reactivar" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Anonimizar" })).toBeNull();
  });
});
