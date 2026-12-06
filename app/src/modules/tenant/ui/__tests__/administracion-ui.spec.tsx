/**
 * @jest-environment jsdom
 *
 * Administración screen island (odd/tasks/administracion.md, T2: S2, S6).
 * The `"use server"` action module is mocked at the HTTP boundary, so the island
 * is tested against the action result contract, never a database.
 *
 * S6: three tabs, 300 ms debounced search, tri-state `activo` filter, 25/page,
 * "Página X de Y", stale-result guard and `usuario-fila-${id}` test ids. Tab
 * switching is a URL navigation (server-first), never a client-side data load.
 */

import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  AdministracionScreen,
  type ConfiguracionInicial,
  type SucursalesInicial,
  type UsuariosInicial,
} from "../AdministracionScreen";
import type { FiltrosUsuarios } from "../administracion-tabs";
import { listarUsuariosAction } from "@/modules/tenant/http/actions.administracion";

const push = jest.fn(async () => undefined);
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

jest.mock("@/modules/tenant/http/actions.usuarios", () => ({
  cambiarRolesUsuarioAction: jest.fn(),
  cambiarEstadoUsuarioAction: jest.fn(),
}));

jest.mock("@/modules/tenant/http/actions.sucursal", () => ({
  crearSucursalAction: jest.fn(),
  editarSucursalAction: jest.fn(),
}));

jest.mock("@/modules/tenant/http/actions.administracion", () => ({
  listarUsuariosAction: jest.fn(),
  listarSucursalesDeEmpresaAction: jest.fn(),
  consultarConfiguracionAction: jest.fn(),
  obtenerPermisosAdministracionAction: jest.fn(),
}));

// The new config write action (feature itbis-tasas-edit) is mocked at the
// HTTP boundary like the other write actions; its real module graph pulls
// the server-only Prisma client that jsdom cannot load.
jest.mock("@/modules/tenant/http/actions.configuracion", () => ({
  editarTasasItbisAction: jest.fn(),
}));

const mockListar = jest.mocked(listarUsuariosAction);

const FILTROS: FiltrosUsuarios = { busqueda: "", activo: "" };

function usuario(parcial: Record<string, unknown> = {}) {
  return {
    id: 10,
    nombreUsuario: "aperez",
    nombre: "Ana Pérez",
    activo: true,
    version: 1,
    sucursalNombre: "Sucursal Central",
    sucursalId: 1,
    esDeOtraSucursal: false,
    empresaNombre: "Empresa Demo",
    roles: ["Administrador"],
    rolIds: [1],
    ...parcial,
  };
}

function salidaUsuarios(parcial: Record<string, unknown> = {}) {
  return {
    items: [usuario(), usuario({ id: 11, nombreUsuario: "jperez", nombre: "Juan Pérez", activo: false, roles: ["Operador"], rolIds: [2] })],
    total: 2,
    page: 1,
    pageSize: 25,
    rolesCatalogo: [
      { id: 1, nombre: "Administrador" },
      { id: 2, nombre: "Operador" },
    ],
    ...parcial,
  };
}

function usuariosInicial(
  parcial: Record<string, unknown> = {},
): UsuariosInicial {
  return { ok: true, data: salidaUsuarios(parcial) };
}

function montar({
  tab = "usuarios" as const,
  filtros = FILTROS,
  usuarios = usuariosInicial(),
  sucursales = null,
  configuracion = null,
}: {
  tab?: "usuarios" | "sucursales" | "configuracion";
  filtros?: FiltrosUsuarios;
  usuarios?: UsuariosInicial | null;
  sucursales?: SucursalesInicial | null;
  configuracion?: ConfiguracionInicial | null;
} = {}) {
  return render(
    <AdministracionScreen
      tab={tab}
      filtrosIniciales={filtros}
      usuarios={usuarios}
      sucursales={sucursales}
      configuracion={configuracion}
      puedeGestionar={false}
      sesionUsuarioId={1}
      sesionSucursalId={1}

      roles={null}

      empresaNombre="Empresa Demo"
    />,
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  push.mockResolvedValue(undefined);
  mockListar.mockResolvedValue({ ok: true, data: salidaUsuarios() });
});

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

describe("AdministracionScreen — Usuarios tab (S2a)", () => {
  it("renders the wireframe columns, one row per user, state badges and NO Acciones column", () => {
    montar();

    for (const columna of ["Usuario", "Nombre", "Roles", "Empresa/Sucursal", "Estado"]) {
      expect(screen.getByRole("columnheader", { name: columna })).toBeInTheDocument();
    }
    expect(screen.queryByRole("columnheader", { name: "Acciones" })).not.toBeInTheDocument();

    const fila = screen.getByTestId("usuario-fila-10");
    expect(within(fila).getByText("aperez")).toBeInTheDocument();
    expect(within(fila).getByText("Ana Pérez")).toBeInTheDocument();
    expect(within(fila).getByText("Administrador")).toBeInTheDocument();
    expect(within(fila).getByText("Empresa Demo / Sucursal Central")).toBeInTheDocument();
    expect(within(fila).getByText("Activo")).toBeInTheDocument();
    expect(within(screen.getByTestId("usuario-fila-11")).getByText("Inactivo")).toBeInTheDocument();
  });

  it("shows the empty state when no user matches the filters", () => {
    montar({ usuarios: { ok: true, data: salidaUsuarios({ items: [], total: 0 }) } });

    expect(
      screen.getByText("No hay usuarios que coincidan con los filtros."),
    ).toBeInTheDocument();
  });

  it("debounces the search 300 ms and re-queries page 1 with the trimmed term", async () => {
    jest.useFakeTimers();
    montar();

    fireEvent.change(screen.getByLabelText("Buscar usuario"), {
      target: { value: "  ana  " },
    });
    expect(mockListar).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(mockListar).toHaveBeenCalledWith({ page: 1, pageSize: 25, buscar: "ana" });
  });

  it("sends activo=true and activo=false for the tri-state filter", async () => {
    montar();

    fireEvent.change(screen.getByLabelText("Filtrar por estado"), {
      target: { value: "false" },
    });
    await act(async () => {});

    expect(mockListar).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, activo: false });

    fireEvent.change(screen.getByLabelText("Filtrar por estado"), {
      target: { value: "true" },
    });
    await act(async () => {});

    expect(mockListar).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, activo: true });
  });

  it("omits activo entirely for the 'Todos' option", async () => {
    montar({ filtros: { busqueda: "", activo: "true" } });

    fireEvent.change(screen.getByLabelText("Filtrar por estado"), {
      target: { value: "" },
    });
    await act(async () => {});

    expect(mockListar).toHaveBeenLastCalledWith({ page: 1, pageSize: 25 });
  });

  it("paginates 25 per page with 'Página X de Y' and disables the buttons while pending", async () => {
    montar({ usuarios: usuariosInicial({ total: 60 }) });

    expect(screen.getByText("Página 1 de 3")).toBeInTheDocument();

    mockListar.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    });

    expect(screen.getByRole("button", { name: "Siguiente" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();
    expect(mockListar).toHaveBeenCalledWith({ page: 2, pageSize: 25 });
  });
});

describe("AdministracionScreen — tabs (S2/S6)", () => {
  it("switches to Sucursales by pushing the URL, never by loading data client-side", async () => {
    montar();

    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "Sucursales" }));
    });

    expect(push).toHaveBeenCalledWith("/administracion?tab=sucursales");
    expect(mockListar).not.toHaveBeenCalled();
  });

  it("renders the read-only branch list of the Sucursales tab", () => {
    montar({
      tab: "sucursales",
      usuarios: null,
      sucursales: {
        ok: true,
        data: [
          { id: 1, nombre: "Sucursal Central", direccion: "Calle 1", telefono: "809-555-0001", activa: true, version: 1 },
          { id: 2, nombre: "Sucursal Norte", direccion: "Calle 2", telefono: "809-555-0002", activa: true, version: 1 },
        ],
      },
    });

    expect(screen.getByTestId("sucursal-fila-1")).toHaveTextContent("Sucursal Central");
    expect(screen.getByTestId("sucursal-fila-2")).toHaveTextContent("Sucursal Norte");
  });

  it("renders NCF sequences and retentions (S2c)", () => {
    montar({
      tab: "configuracion",
      usuarios: null,
      configuracion: {
        ok: true,
        data: {
          retenciones: { isr15: "15", isr2: "2", itbis100: "100", itbis30: "30" },
          ncf: [
            {
              tipo: "B01",
              rangoInicio: "1",
              rangoFin: "100",
              secuenciaActual: "10",
              vigenciaFin: "2027-12-31T00:00:00.000Z",
              porcentajeUsado: 10,
            },
          ],
          itbisEnUso: [],
            tasaItbis: null,
            margenGlobal: { valor: null, version: null },
        },
      },
    });

    const fila = screen.getByTestId("ncf-fila-B01");
    expect(within(fila).getByText("B01")).toBeInTheDocument();
    expect(within(fila).getByText("10%")).toBeInTheDocument();
    expect(screen.getByText("Ret. ISR servicios profesionales")).toBeInTheDocument();
    expect(screen.getByText("15%")).toBeInTheDocument();
    expect(screen.queryByText(/No disponible aún/)).not.toBeInTheDocument();
  });

  const retencionesOk = { isr15: "15", isr2: "2", itbis100: "100", itbis30: "30" };

  it("renders the ITBIS rates in use with window, count and state badge (S1/S3)", () => {
    montar({
      tab: "configuracion",
      usuarios: null,
      configuracion: {
        ok: true,
        data: {
          retenciones: retencionesOk,
          ncf: [],
          itbisEnUso: [
            {
              tasaItbis: "18.00",
              vigenteDesde: "2026-01-01T04:00:00.000Z",
              vigenteHasta: null,
              productos: 5,
              vigenteHoy: true,
            },
            {
              tasaItbis: "16.00",
              vigenteDesde: "2025-01-01T04:00:00.000Z",
              vigenteHasta: "2025-12-31T04:00:00.000Z",
              productos: 2,
              vigenteHoy: false,
            },
          ],
            tasaItbis: null,
            margenGlobal: { valor: null, version: null },
        },
      },
    });

    for (const columna of ["Tasa (%)", "Vigente desde", "Vigente hasta", "Productos", "Estado"]) {
      expect(screen.getByRole("columnheader", { name: columna })).toBeInTheDocument();
    }
    const rows = screen.getAllByTestId(/^itbis-fila-/);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("18.00%")).toBeInTheDocument();
    expect(within(rows[0]).getByText("01/01/2026")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Sin fin")).toBeInTheDocument();
    expect(within(rows[0]).getByText("5")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Vigente")).toBeInTheDocument();
    expect(within(rows[1]).getByText("16.00%")).toBeInTheDocument();
    expect(within(rows[1]).getByText("31/12/2025")).toBeInTheDocument();
    expect(within(rows[1]).queryByText("Sin fin")).not.toBeInTheDocument();
    expect(within(rows[1]).getByText("No vigente")).toBeInTheDocument();
    expect(screen.queryByText(/Sin productos activos/)).not.toBeInTheDocument();
  });

  it("renders the rate-list edit card (feature itbis-tasas-edit)", () => {
    montar({
      tab: "configuracion",
      usuarios: null,
      configuracion: {
        ok: true,
        data: {
          retenciones: retencionesOk,
          ncf: [],
          itbisEnUso: [
            {
              tasaItbis: "18.00",
              vigenteDesde: "2026-01-01T04:00:00.000Z",
              vigenteHasta: null,
              productos: 1,
              vigenteHoy: true,
            },
          ],
            tasaItbis: null,
            margenGlobal: { valor: null, version: null },
        },
      },
    });

    // The card replaces the old read-only caption: the edit control exists
    // (server-enforced Administrador-only) and no delete control does.
    expect(screen.getByRole("button", { name: /Guardar lista/ })).toBeInTheDocument();
    expect(screen.queryByText(/conjunto de tasas permitidas está fijado por las reglas de producto/)).not.toBeInTheDocument();
  });

  it("renders the explicit empty state when no active product exists (S3)", () => {
    montar({
      tab: "configuracion",
      usuarios: null,
      configuracion: {
        ok: true,
        data: { retenciones: retencionesOk, ncf: [], itbisEnUso: [], tasaItbis: null, margenGlobal: { valor: null, version: null } },
      },
    });

    expect(
      screen.getByText("Sin productos activos: no hay tasas de ITBIS en uso."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId(/^itbis-fila-/)).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Tasa (%)" })).not.toBeInTheDocument();
  });
});
