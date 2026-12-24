/**
 * @jest-environment jsdom
 *
 * Board 05 (Compras) UI alignment tests — odd/tasks/uiux-alignment.md S26–S29.
 *
 * S26: the form carries the nota-fiscal banner from wireframe 05b, static copy
 * naming the NCF kind of the chosen receipt (B01/B11) and the retention law
 * articles, rendered before any NCF exists (a draft has none yet).
 *
 * S28: (retired 2026-12-24, owner decision) the numeric keypad was removed;
 * quantity and unit-cost fields are plain inputs with the native decimal
 * keyboard (`inputmode="decimal"`).
 *
 * S29: no raw-palette classes remain in the compra UI files — every color
 * routes through the system.md tokens (`--ink`, `--surface`, `--line`,
 * `--warn`, `--danger`, `--success`, `--accent`).
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CompraFormulario } from "../CompraFormulario";
import type { CompraDetalleEditable } from "../compra-form-utils";
import "@/modules/compra/http/actions";
import { listarProveedoresAction } from "@/modules/proveedor/http/actions";
import { consultarProductosAction } from "@/modules/producto/http/actions";

jest.mock("@/modules/compra/http/actions", () => ({
  crearCompraAction: jest.fn(),
  actualizarCompraAction: jest.fn(),
  confirmarCompraAction: jest.fn(),
  cancelarCompraAction: jest.fn(),
  recibirCompraAction: jest.fn(),
  listarComprasAction: jest.fn(),
  obtenerCompraAction: jest.fn(),
  obtenerPermisosCompraAction: jest.fn(),
}));

jest.mock("@/modules/proveedor/http/actions", () => ({
  listarProveedoresAction: jest.fn(),
}));

jest.mock("@/modules/producto/http/actions", () => ({
  consultarProductosAction: jest.fn(),
}));

const mockProveedores = jest.mocked(listarProveedoresAction);

const PROVEEDOR_FORMAL = {
  id: 3,
  nombre: "Distribuidora Norte",
  contacto: "Ana",
  telefono: "8090000000",
  rnc: "138000001",
  tipoProveedor: "FORMAL",
  tipoPersona: "JURIDICA",
  activo: true,
};

const PROVEEDOR_INFORMAL = {
  id: 4,
  nombre: "Suplidor Sur",
  contacto: "Luis",
  telefono: "8091111111",
  rnc: null,
  tipoProveedor: "INFORMAL",
  tipoPersona: "FISICA",
  activo: true,
};

const PRODUCTO = {
  id: 11,
  codigo: "A001",
  nombre: "Arroz Selecto",
  descripcion: null,
  categoriaId: 1,
  categoria: "Granos",
  unidadMedida: "Libra",
  precioVenta: "10.00",
  tasaItbis: "18" as const,
  tasaVigente: true,
  itbisVigenteDesde: "2026-01-01T00:00:00.000Z",
  itbisVigenteHasta: null,
  itbisAplicaRetencionITBIS: true,
  activo: true,
  version: 1,
  margenPorcentaje: null,
};

const COMPRA_BORRADOR: CompraDetalleEditable = {
  id: 7,
  correlativoInterno: "CMP-000007",
  estado: "BORRADOR",
  tipoCompra: "MERCANCIA",
  fecha: "2026-11-10T14:00:00.000Z",
  proveedor: { id: 3, nombre: "Distribuidora Norte" },
  lineas: [
    {
      productoId: 11,
      productoNombre: "Arroz Selecto",
      cantidad: "2",
      costoUnitario: "10",
      tasaItbis: "18",
      itbisLinea: "3.60",
      subtotalLinea: "20.00",
    },
  ],
};

function montar(compra: CompraDetalleEditable | null = null) {
  return render(
    <CompraFormulario
      compra={compra}
      sucursalNombre="Sucursal Central"
      onGuardado={jest.fn()}
      onActualizado={jest.fn()}
      onCancelar={jest.fn()}
    />,
  );
}

async function elegirProveedor(id: string) {
  await screen.findByRole("option", { name: /Distribuidora Norte/ });
  fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: id } });
}

async function elegirProducto() {
  jest.useFakeTimers();
  fireEvent.change(screen.getByLabelText("Producto línea 1"), {
    target: { value: "arroz" },
  });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  jest.useRealTimers();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "A001 — Arroz Selecto" }));
  });
}

beforeEach(() => {
  mockProveedores.mockResolvedValue({
    ok: true,
    data: { items: [PROVEEDOR_FORMAL, PROVEEDOR_INFORMAL], total: 2, page: 1 },
  });
  jest.mocked(consultarProductosAction).mockResolvedValue({
    ok: true,
    data: {
      items: [PRODUCTO],
      total: 1,
      page: 1,
      limit: 25,
      categorias: [],
      tasasItbis: ["18", "16", "0"],
    },
  });
});

afterEach(cleanup);

describe("Board 05 — nota-fiscal banner (S26)", () => {
  it("names the B01 kind for the default MERCANCIA purchase (owner L21: dynamic kind)", async () => {
    montar();
    await elegirProveedor("3");
    const banner = await screen.findByTestId("compra-nota-fiscal");
    expect(banner).toHaveTextContent("NCF tipo B01 (Compra Formal)");
    expect(banner).toHaveTextContent("Retención ISR 2% (Art. 106 CT)");
    expect(banner).toHaveTextContent("100% del ITBIS (Art. 339 CT)");
  });

  it("follows the SAME source as the Comprobante line when the type changes (owner L21)", async () => {
    montar();
    await elegirProveedor("4");
    const banner = await screen.findByTestId("compra-nota-fiscal");
    expect(banner).toHaveTextContent("NCF tipo B01 (Compra Formal)");

    const tipo = screen.getByLabelText("Tipo de compra");
    fireEvent.change(tipo, { target: { value: "SERVICIO_TECNICO" } });
    expect(screen.getByTestId("compra-nota-fiscal")).toHaveTextContent(
      "NCF tipo B11 (Compra Informal)",
    );
    // Same source as the Comprobante line: never contradictory.
    expect(screen.getByTestId("compra-comprobante")).toHaveTextContent("B11 — Informal");
  });

  it("is a labelled note with the warn ring (JD-A-006/007, JD-B-108 pins)", async () => {
    montar();
    const banner = await screen.findByTestId("compra-nota-fiscal");
    expect(banner).toHaveAttribute("role", "note");
    expect(banner.className).toContain("ring-1");
    expect(banner.className).toContain("ring-warn");
  });
});

describe("Board 05 — no on-screen keypad (owner 2026-12-24)", () => {
  it("never renders a keypad when quantity or cost take focus, and typed input works", async () => {
    montar();
    await elegirProveedor("3");
    await elegirProducto();

    const cantidad = screen.getByLabelText("Cantidad línea 1");
    const costo = screen.getByLabelText("Costo unitario línea 1");
    expect(cantidad).toHaveAttribute("inputmode", "decimal");
    expect(costo).toHaveAttribute("inputmode", "decimal");

    fireEvent.focus(cantidad);
    expect(screen.queryByRole("group", { name: /Teclado numérico/ })).toBeNull();
    fireEvent.change(cantidad, { target: { value: "2.5" } });
    expect(cantidad).toHaveValue("2.5");

    fireEvent.focus(costo);
    expect(screen.queryByRole("group", { name: /Teclado numérico/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "CLR" })).toBeNull();
    fireEvent.change(costo, { target: { value: "4.75" } });
    expect(costo).toHaveValue("4.75");
  });

  it("an edited draft keeps its stored values and typing replaces them without any keypad", async () => {
    montar(COMPRA_BORRADOR);
    await elegirProveedor("3");

    const cantidad = screen.getByLabelText("Cantidad línea 1");
    expect(cantidad).toHaveValue("2");
    fireEvent.focus(cantidad);
    expect(screen.queryByRole("group", { name: /Teclado numérico/ })).toBeNull();
    fireEvent.change(cantidad, { target: { value: "5" } });
    expect(cantidad).toHaveValue("5");
  });
});

describe("Board 05 — F0 token retrofit (S29)", () => {
  const RAIZ = path.join(__dirname, "..");

  const FILES = [
    "ComprasScreen.tsx",
    "CompraFormulario.tsx",
    "CxpPanel.tsx",
    "ConfirmarCancelacionCompra.tsx",
    "compra-form-utils.ts",
    // The route shell is part of the retrofit (JD-B-103).
    path.join(RAIZ, "../../../app/(app)/compras/page.tsx"),
  ];

  const RAW_PALETTE =
    /(?:text|bg|border|ring|divide|from|to|placeholder|fill|stroke|shadow|outline|accent|caret|decoration)-(?:zinc|red|emerald|amber|indigo|gray|slate|neutral|stone|white|black|blue|green|orange|violet|purple|yellow|sky|rose|teal|cyan|lime|pink|fuchsia)-?[^\s"'`]*/g;

  const ARBITRARY_HEX = /(?:text|bg|border|ring)-\[#[^\]]+\]/g;

  it("keeps zero raw-palette classes in the compra UI files", () => {
    const ofensas = FILES.flatMap((archivo) => {
      const fuente = readFileSync(path.isAbsolute(archivo) ? archivo : path.join(RAIZ, archivo), "utf8");
      const coincidencias = [...(fuente.match(RAW_PALETTE) ?? []), ...(fuente.match(ARBITRARY_HEX) ?? [])];
      return coincidencias.map((coincidencia) => `${archivo}: ${coincidencia}`);
    });
    expect(ofensas).toEqual([]);
  });
});
