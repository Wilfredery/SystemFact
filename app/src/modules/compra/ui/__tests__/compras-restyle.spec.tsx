/**
 * @jest-environment jsdom
 *
 * Compras — tinta y sello identity (odd/tasks/ui-identity-arc.md S4, T4 PR #5;
 * design/ui-identity/03-tinta-sello.html).
 *
 * The Compras family contract:
 *   • every purchase state renders the shared outlined chip pairing a color dot
 *     with its readable text label (never a color-only pill);
 *   • middle-dot joins become structural separations (confirmation banners,
 *     edit header, CxP summary and pagination);
 *   • the CxP result panel steps onto the muted rounded-md sheet;
 *   • no middle dot, arrow, raw hex or new ALL-CAPS enters the module UI;
 *   • the page renders its sans h1 "Compras" and keeps the full-width shell.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ComprasScreen, type ComprasInicial } from "../ComprasScreen";
import { CompraFormulario } from "../CompraFormulario";
import { CxpPanel } from "../CxpPanel";
import type { CompraFila, FiltrosCompras } from "../compras-filtros";
import type { CompraDetalleEditable } from "../compra-form-utils";
import {
  confirmarCompraAction,
  crearCompraAction,
  listarComprasAction,
} from "@/modules/compra/http/actions";
import { listarProveedoresAction } from "@/modules/proveedor/http/actions";
import { consultarProductosAction } from "@/modules/producto/http/actions";

jest.mock("@/modules/proveedor/http/actions", () => ({
  listarProveedoresAction: jest.fn(),
}));

jest.mock("@/modules/producto/http/actions", () => ({
  consultarProductosAction: jest.fn(),
}));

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

const mockListar = jest.mocked(listarComprasAction);
const mockConfirmar = jest.mocked(confirmarCompraAction);
const mockCrear = jest.mocked(crearCompraAction);
const mockProveedores = jest.mocked(listarProveedoresAction);
const mockProductos = jest.mocked(consultarProductosAction);

const FILTROS: FiltrosCompras = { proveedorBusqueda: "", estado: "", tipoCompra: "" };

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

function fila(
  over: Partial<CompraFila> & { id: number; estado: string },
): CompraFila {
  return {
    correlativoInterno: "CMP-000007",
    tipoCompra: "MERCANCIA",
    ncf: null,
    total: "236.00",
    fecha: "2026-11-10T14:00:00.000Z",
    proveedorNombre: "Distribuidora Norte",
    ...over,
  };
}

const BORRADOR = fila({
  id: 7,
  estado: "BORRADOR",
  correlativoInterno: "CMP-000007",
});
const PENDIENTE = fila({
  id: 8,
  estado: "PENDIENTE",
  correlativoInterno: "CMP-000008",
});
const RECIBIDA = fila({
  id: 9,
  estado: "RECIBIDA",
  correlativoInterno: "CMP-000009",
});
const CANCELADA = fila({
  id: 10,
  estado: "CANCELADA",
  correlativoInterno: "CMP-000010",
});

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
      cantidad: "2.000",
      costoUnitario: "100.00",
      tasaItbis: "18",
      itbisLinea: "36.00",
      subtotalLinea: "200.00",
    },
  ],
};

function montar({
  items = [BORRADOR, PENDIENTE, RECIBIDA, CANCELADA],
  puedeGestionar = true,
}: {
  items?: readonly CompraFila[];
  puedeGestionar?: boolean;
} = {}) {
  const inicial: ComprasInicial = {
    ok: true,
    data: { items: [...items], total: items.length, page: 1 },
  };
  return render(
    <ComprasScreen
      inicial={inicial}
      filtrosIniciales={FILTROS}
      puedeGestionar={puedeGestionar}
      sucursalNombre="Sucursal Central"
    />,
  );
}

type PaginaCxP = Parameters<typeof CxpPanel>[0]["pagina"];

function paginaCxP(parcial: Partial<PaginaCxP> = {}): PaginaCxP {
  return {
    filas: [
      {
        compraId: 31,
        proveedorId: 4,
        proveedorNombre: "Distribuidora Norte",
        sucursalId: 1,
        sucursalNombre: "Principal",
        fechaSD: "2026-11-09",
        estado: "PENDIENTE",
        total: "1234.50",
        pagado: "234.50",
        saldoPendiente: "1000.00",
      },
      {
        compraId: 32,
        proveedorId: 5,
        proveedorNombre: "Suplidor Sur",
        sucursalId: 2,
        sucursalNombre: "Sucursal Este",
        fechaSD: "2026-11-10",
        estado: "RECIBIDA",
        total: "5000.00",
        pagado: "5000.00",
        saldoPendiente: "0.00",
      },
    ],
    total: 30,
    page: 1,
    pageSize: 25,
    totalPages: 2,
    resumen: { saldoTotal: "6000.00", comprasAbiertas: "30" },
    ...parcial,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockListar.mockResolvedValue({
    ok: true,
    data: {
      items: [BORRADOR, PENDIENTE, RECIBIDA, CANCELADA],
      total: 4,
      page: 1,
    },
  });
  mockProveedores.mockResolvedValue({
    ok: true,
    data: { items: [PROVEEDOR_FORMAL], total: 1, page: 1 },
  });
  mockProductos.mockResolvedValue({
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
  mockConfirmar.mockResolvedValue({
    ok: true,
    data: {
      id: 7,
      estado: "PENDIENTE",
      correlativoInterno: "CMP-000007",
      total: "236.00",
      retencionIsr: "20.92",
      retencionItbis: "36.00",
    },
  });
  mockCrear.mockResolvedValue({
    ok: true,
    data: {
      id: 9,
      estado: "BORRADOR",
      correlativoInterno: "CMP-000009",
      total: "236.00",
    },
  });
});

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

describe("Compras — estado chips pair a dot with their label (S4, T4 PR #5)", () => {
  it("renders an outlined tinta-sello chip for every frozen purchase state", () => {
    const { container } = montar({ puedeGestionar: false });

    const esperados = [
      { id: 7, etiqueta: "Borrador", punto: "bg-ink-muted" },
      { id: 8, etiqueta: "Pendiente", punto: "bg-warn" },
      { id: 9, etiqueta: "Recibida", punto: "bg-success-fg" },
      { id: 10, etiqueta: "Cancelada", punto: "bg-danger" },
    ];
    for (const { id, etiqueta, punto } of esperados) {
      const filaCompra = screen.getByTestId(`compra-fila-${id}`);
      const chip = within(filaCompra).getByText(etiqueta);
      expect(chip.className).toContain("rounded-md");
      expect(chip.className).toContain("border");
      expect(chip.className).toContain("border-ink/55");
      expect(chip.className).toContain("bg-surface");
      expect(chip.className).toContain("text-ink");
      const dot = chip.querySelector('[aria-hidden="true"]');
      expect(dot).not.toBeNull();
      expect(dot?.className).toContain("rounded-full");
      expect(dot?.className).toContain(punto);
      // Old color-only pills (colored background + text pair) are gone.
      expect(
        filaCompra.querySelector('[class*="bg-warn-bg"], [class*="bg-success-bg"]'),
      ).toBeNull();
    }
    expect(container.textContent ?? "").not.toContain("·");
  });
});

describe("Compras — middle dots swept into structural separations (S4, T4 PR #5)", () => {
  it("separates the confirmation banner facts structurally, with tabular figures", async () => {
    montar({ items: [BORRADOR] });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirmar CMP-000007" }));
    });

    const aviso = screen.getByRole("status");
    expect(aviso.textContent ?? "").not.toContain("·");
    expect(aviso).toHaveTextContent("Compra CMP-000007 confirmada.");
    expect(aviso).toHaveTextContent("Retención ISR RD$ 20.92");
    expect(aviso).toHaveTextContent("Retención ITBIS RD$ 36.00");
    const figuras = [...aviso.querySelectorAll("span")].filter((span) =>
      /Retención/.test(span.textContent ?? ""),
    );
    expect(figuras).toHaveLength(2);
    for (const figura of figuras) {
      expect(figura.className).toContain("border-l");
      expect(figura.className).toContain("border-dotted");
      expect(figura.className).toContain("tabular-nums");
    }
  });

  it("separates the edit header correlativo and estado structurally", async () => {
    render(
      <CompraFormulario
        compra={COMPRA_BORRADOR}
        sucursalNombre="Sucursal Central"
        onGuardado={jest.fn()}
        onActualizado={jest.fn()}
        onCancelar={jest.fn()}
      />,
    );
    await screen.findByRole("option", { name: /Distribuidora Norte/ });

    const estado = screen.getByTestId("compra-estado");
    expect(estado.textContent ?? "").not.toContain("·");
    expect(estado).toHaveTextContent("CMP-000007");
    expect(estado).toHaveTextContent("Borrador");
    const etiqueta = within(estado).getByText("Borrador");
    expect(etiqueta.className).toContain("border-l");
    expect(etiqueta.className).toContain("border-line");
  });

  it("separates the form confirmation retentions structurally, with tabular figures", async () => {
    render(
      <CompraFormulario
        compra={null}
        sucursalNombre="Sucursal Central"
        onGuardado={jest.fn()}
        onActualizado={jest.fn()}
        onCancelar={jest.fn()}
      />,
    );
    await screen.findByRole("option", { name: /Distribuidora Norte/ });
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "3" } });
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
    fireEvent.change(screen.getByLabelText("Cantidad línea 1"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Costo unitario línea 1"), {
      target: { value: "100" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirmar Compra" }));
    });

    const confirmada = screen.getByTestId("compra-confirmada");
    expect(confirmada.textContent ?? "").not.toContain("·");
    expect(confirmada).toHaveTextContent("Retención ISR RD$ 20.92");
    expect(confirmada).toHaveTextContent("Retención ITBIS RD$ 36.00");
    const figuras = [...confirmada.querySelectorAll("span")].filter((span) =>
      /Retención/.test(span.textContent ?? ""),
    );
    expect(figuras).toHaveLength(2);
    for (const figura of figuras) {
      expect(figura.className).toContain("border-l");
      expect(figura.className).toContain("border-dotted");
      expect(figura.className).toContain("tabular-nums");
    }
  });

  it("CxP summary and pagination separate their figures structurally, and the panel takes the result surface", () => {
    const { container } = render(
      <CxpPanel pagina={paginaCxP()} hrefPagina={(page) => `/compras?cxpPage=${page}`} />,
    );

    const seccion = screen.getByRole("region", { name: "Cuentas por pagar" });
    expect(seccion.className).toContain("rounded-md");
    expect(seccion.className).toContain("border-line");
    expect(seccion.className).toContain("bg-surface-muted");
    expect(seccion.className).not.toContain("rounded-lg");

    expect(container.textContent ?? "").not.toContain("·");
    const saldo = screen.getByText("Saldo pendiente total: RD$ 6,000.00");
    expect(saldo.className).toContain("tabular-nums");
    const abiertas = screen.getByText("30 compras abiertas");
    expect(abiertas.className).toContain("border-l");
    expect(abiertas.className).toContain("border-dotted");

    const nav = screen.getByRole("navigation", { name: "Paginación cuentas por pagar" });
    expect(within(nav).getByText("Página 1 de 2")).toBeInTheDocument();
    const resultados = within(nav).getByText("30 resultados");
    expect(resultados.className).toContain("border-l");
    expect(resultados.className).toContain("border-dotted");
    expect(within(nav).getByRole("link", { name: "Siguiente" })).toBeInTheDocument();
  });

  it("CxP estado cells reuse the shared tinta-sello chip", () => {
    render(<CxpPanel pagina={paginaCxP()} hrefPagina={(page) => `/compras?cxpPage=${page}`} />);

    const pendiente = within(screen.getByTestId("cxp-fila-31")).getByText("Pendiente");
    expect(pendiente.className).toContain("rounded-md");
    expect(pendiente.className).toContain("border-ink/55");
    const punto = pendiente.querySelector('[aria-hidden="true"]');
    expect(punto?.className).toContain("rounded-full");
    expect(punto?.className).toContain("bg-warn");

    const recibida = within(screen.getByTestId("cxp-fila-32")).getByText("Recibida");
    expect(recibida.className).toContain("border-ink/55");
    expect(recibida.querySelector('[aria-hidden="true"]')?.className).toContain(
      "bg-success-fg",
    );
  });

  it("leaves no middle dot, arrow, raw hex or new ALL-CAPS in the compra UI sources", () => {
    const RAIZ = path.join(__dirname, "..");
    const archivos = readdirSync(RAIZ)
      .filter((archivo) => /\.(ts|tsx)$/.test(archivo))
      .sort();
    const ofensas = archivos.flatMap((archivo) => {
      const fuente = readFileSync(path.join(RAIZ, archivo), "utf8");
      const problemas = [
        ...(fuente.match(/[·←→]/g) ?? []),
        ...(fuente.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []),
        ...(fuente.match(/\buppercase\b/g) ?? []),
      ];
      return problemas.map((problema) => `${archivo}: ${problema}`);
    });
    expect(ofensas).toEqual([]);
  });
});

describe("Compras — page h1 (S4, T4 PR #5)", () => {
  it("the /compras page renders its sans h1 and keeps the full-width fluid shell", () => {
    const pagina = readFileSync(
      path.join(__dirname, "..", "..", "..", "..", "app", "(app)", "compras", "page.tsx"),
      "utf8",
    );
    const h1 = /<h1\b[^>]*>\s*Compras\s*<\/h1>/.exec(pagina);
    expect(h1).not.toBeNull();
    expect(h1?.[0]).not.toContain("font-serif");
    const main = /<main\b[^>]*className="([^"]*)"/.exec(pagina);
    expect(main?.[1]).toContain("w-full");
    expect(main?.[1]).not.toContain("max-w-");
  });
});
