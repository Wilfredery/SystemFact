import { Decimal } from "decimal.js";
import { consultarProductos } from "./consultar-productos";
import {
  contarConsultaProductosEnTx,
  consultarProductosEnTx,
  listarCategoriasProductoEnTx,
} from "../infrastructure/producto-repository";
import { LIMITE_PAGINACION_INVALIDO, PAGINA_INVALIDA } from "../domain/errors";
import { PAGINA_MAXIMA } from "@/lib/paginacion";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

jest.mock("../infrastructure/producto-repository", () => ({
  contarConsultaProductosEnTx: jest.fn(),
  consultarProductosEnTx: jest.fn(),
  listarCategoriasProductoEnTx: jest.fn(),
}));

const TASAS = ["18", "16", "0"];

const ctx: TenantCtx = {
  empresaId: 1,
  sucursalId: 1,
  usuarioId: 1,
  esAdmin: false,
};

function makeTx(): PrismaTx {
  // The application layer forwards the handle to the (mocked) repository.
  return {} as unknown as PrismaTx;
}

/** One flat repository row: the shape the consulta projection is built from. */
function fila(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    codigo: "P-007",
    nombre: "Arroz",
    descripcion: "Arroz selecto",
    categoriaId: 3,
    categoriaNombre: "Granos",
    unidadMedida: "Libra",
    precioVenta: new Decimal("125.50"),
    tasaItbis: new Decimal("18"),
    itbisVigenteDesde: new Date("2026-01-01T00:00:00.000Z"),
    itbisVigenteHasta: null as Date | null,
    itbisAplicaRetencionITBIS: true,
    activo: true,
    version: 4,
    margenPorcentaje: null as Decimal | null,
    ...overrides,
  };
}

function mockRepo(items: ReturnType<typeof fila>[], total = items.length) {
  (consultarProductosEnTx as jest.Mock).mockResolvedValue(items);
  (contarConsultaProductosEnTx as jest.Mock).mockResolvedValue(total);
  (listarCategoriasProductoEnTx as jest.Mock).mockResolvedValue([
    { id: 3, nombre: "Granos" },
  ]);
}

describe("consultarProductos", () => {
  it("S4: returns the list and flags a retired stored rate without throwing", async () => {
    mockRepo([fila(), fila({ id: 8, tasaItbis: new Decimal("7") })]);

    const result = await consultarProductos(makeTx(), ctx, { page: 1, limit: 25 }, TASAS, true);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.tasasItbis).toEqual(TASAS);
    expect(result.data.items.map((i) => [i.tasaItbis, i.tasaVigente])).toEqual([
      ["18", true],
      ["7", false],
    ]);
  });

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("S1: returns the enriched projection (category name, unit, Decimal price, ITBIS with vigencia and version)", async () => {
    mockRepo([fila()]);

    const result = await consultarProductos(makeTx(), ctx, { page: 1, limit: 25 }, TASAS, true);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items).toEqual([
      {
        id: 7,
        codigo: "P-007",
        nombre: "Arroz",
        descripcion: "Arroz selecto",
        categoriaId: 3,
        categoria: "Granos",
        unidadMedida: "Libra",
        precioVenta: "125.50",
        tasaItbis: "18",
        tasaVigente: true,
        itbisVigenteDesde: "2026-01-01T00:00:00.000Z",
        itbisVigenteHasta: null,
        itbisAplicaRetencionITBIS: true,
        activo: true,
        version: 4,
        margenPorcentaje: null,
      },
    ]);
    expect(result.data.total).toBe(1);
    expect(result.data.page).toBe(1);
    expect(result.data.limit).toBe(25);
    expect(result.data.categorias).toEqual([{ id: 3, nombre: "Granos" }]);
  });

  // Audit PR-3 (S4): the listing is the ONE leak path for the product's own
  // margin (the POS picker rides a narrower projection that never carried it),
  // so the flag must null it for every caller outside ROLES_GESTION_PRODUCTOS.
  it("S4: the list withholds margenPorcentaje from a restricted caller and keeps it for a manager", async () => {
    mockRepo([fila({ margenPorcentaje: new Decimal("30") })]);

    const restringido = await consultarProductos(makeTx(), ctx, { page: 1, limit: 25 }, TASAS, false);
    expect(restringido.ok).toBe(true);
    if (restringido.ok) expect(restringido.data.items[0].margenPorcentaje).toBeNull();

    const gestor = await consultarProductos(makeTx(), ctx, { page: 1, limit: 25 }, TASAS, true);
    expect(gestor.ok).toBe(true);
    if (gestor.ok) expect(gestor.data.items[0].margenPorcentaje).toBe("30.00");
  });

  it("S1: a product with a closing ITBIS validity keeps it as an ISO instant", async () => {
    mockRepo([fila({ itbisVigenteHasta: new Date("2027-12-31T12:00:00.000Z") })]);

    const result = await consultarProductos(makeTx(), ctx, { page: 1, limit: 25 }, TASAS, true);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items[0].itbisVigenteHasta).toBe("2027-12-31T12:00:00.000Z");
  });

  it("S4: defaults to active products only, keeps incluirInactivos for old callers, and an explicit estado wins", async () => {
    mockRepo([]);

    await consultarProductos(makeTx(), ctx, { page: 1, limit: 25 }, TASAS, true);
    expect((consultarProductosEnTx as jest.Mock).mock.calls[0][2]).toMatchObject({
      estado: "activos",
      page: 1,
      limit: 25,
    });

    (consultarProductosEnTx as jest.Mock).mockClear();
    await consultarProductos(makeTx(), ctx, { page: 1, limit: 25, incluirInactivos: true }, TASAS, true);
    expect((consultarProductosEnTx as jest.Mock).mock.calls[0][2]).toMatchObject({
      estado: "todos",
    });

    (consultarProductosEnTx as jest.Mock).mockClear();
    await consultarProductos(makeTx(), ctx, {
      page: 1,
      limit: 25,
      incluirInactivos: true,
      estado: "inactivos",
    }, TASAS, true);
    expect((consultarProductosEnTx as jest.Mock).mock.calls[0][2]).toMatchObject({
      estado: "inactivos",
    });
  });

  it("S1: the search term and the category filter reach both the page and the count query", async () => {
    mockRepo([], 30);

    await consultarProductos(makeTx(), ctx, {
      page: 2,
      limit: 10,
      busqueda: "  arroz ",
      categoriaId: 3,
      estado: "todos",
    }, TASAS, true);

    const esperado = { page: 2, limit: 10, busqueda: "  arroz ", categoriaId: 3, estado: "todos" };
    expect((consultarProductosEnTx as jest.Mock).mock.calls[0][2]).toMatchObject(esperado);
    expect((contarConsultaProductosEnTx as jest.Mock).mock.calls[0][2]).toMatchObject(esperado);
  });

  it("S4: a page past the end is clamped to the last page instead of rendering an empty table", async () => {
    mockRepo([fila()], 1);

    const result = await consultarProductos(makeTx(), ctx, { page: 3, limit: 25 }, TASAS, true);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.page).toBe(1);
    expect((consultarProductosEnTx as jest.Mock).mock.calls[0][2]).toMatchObject({ page: 1 });
  });

  it("S4: rejects a limit above 100 and a page below 1 before touching the repository", async () => {
    const alto = await consultarProductos(makeTx(), ctx, { page: 1, limit: 101 }, TASAS, true);
    expect(alto.ok).toBe(false);
    if (!alto.ok) expect(alto.code).toBe(LIMITE_PAGINACION_INVALIDO);

    const cero = await consultarProductos(makeTx(), ctx, { page: 0, limit: 25 }, TASAS, true);
    expect(cero.ok).toBe(false);
    if (!cero.ok) expect(cero.code).toBe(PAGINA_INVALIDA);

    expect(consultarProductosEnTx).not.toHaveBeenCalled();
    expect(contarConsultaProductosEnTx).not.toHaveBeenCalled();
  });
});

describe("consultarProductos page ceiling (audit PR-7 S6)", () => {
  it("refuses a page above PAGINA_MAXIMA with PAGINA_INVALIDA before counting", async () => {
    mockRepo([fila()]);
    const r = await consultarProductos(makeTx(), ctx, { page: PAGINA_MAXIMA + 1, limit: 25 }, TASAS, true);
    expect(!r.ok && r.code).toBe(PAGINA_INVALIDA);
  });
});
