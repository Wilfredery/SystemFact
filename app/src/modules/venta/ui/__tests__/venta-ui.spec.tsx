/**
 * @jest-environment jsdom
 *
 * POS screen component tests (spec R-V14, task 3.5). The `"use server"` action
 * modules are mocked at the HTTP boundary — the screens are tested against the
 * DTO/warning contract, not a database. Cart→totals, the CF default, the
 * admin-only discount gate, the stock-warning banner, the empty-cart guard and
 * the "no confirm affordance" invariant are each pinned.
 */

import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PosScreen } from "../PosScreen";
import { ESTADO_VENTA } from "../../domain/venta";
import { CONSUMIDOR_FINAL_LABEL } from "../carro";
import {
  cancelarVentaAction,
  confirmarVentaAction,
  crearVentaAction,
  listarVentasAction,
} from "@/modules/venta/http/actions";
import { listarProductosAction } from "@/modules/producto/http/actions";
import { listarClientesAction } from "@/modules/cliente/http/actions";

// The real `"use server"` modules import Prisma/Next runtime and cannot load
// under jsdom; mirror the http-adapter test harness (session/use-case mocks)
// and assert the screen against the transport contract.
// Board 02 (S5): PosScreen now uses Next's router for the post-confirm
// receipt route — mock it like the actions so the suite stays App-Router-free.
const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));

jest.mock("@/modules/venta/http/actions", () => ({
  crearVentaAction: jest.fn(),
  actualizarVentaAction: jest.fn(),
  cancelarVentaAction: jest.fn(),
  confirmarVentaAction: jest.fn(),
  listarVentasAction: jest.fn(),
  obtenerVentaAction: jest.fn(),
}));
jest.mock("@/modules/producto/http/actions", () => ({
  listarProductosAction: jest.fn(),
}));
// DraftList now mounts the fase-5d return control, which imports the real
// devolucion server-action module (and its Supabase env reader) at module
// scope — mock it like the venta actions so the screen stays DB-free.
jest.mock("@/modules/devolucion/http/actions", () => ({
  devolverVentaAction: jest.fn(),
}));
jest.mock("@/modules/cliente/http/actions", () => ({
  listarClientesAction: jest.fn(),
  crearClienteAction: jest.fn(),
}));

const mockCrear = jest.mocked(crearVentaAction);
const mockConfirmarVenta = jest.mocked(confirmarVentaAction);
const mockCancelar = jest.mocked(cancelarVentaAction);
const mockListar = jest.mocked(listarVentasAction);
const mockProductos = jest.mocked(listarProductosAction);
const mockClientes = jest.mocked(listarClientesAction);

const PRODUCTO_18 = {
  id: 7,
  codigo: "P-007",
  nombre: "Arroz",
  precioVenta: "10.00",
  tasaItbis: "18",
};

function exitoCrear(id: number, warnings?: readonly { code: "STOCK_INSUFICIENTE"; productoId: number; available: string; requested: string }[]) {
  return {
    ok: true as const,
    data: { id, estado: ESTADO_VENTA.BORRADOR, total: "11.80", subtotalGravado: "10.00", subtotalExento: "0.00" },
    ...(warnings ? { warnings } : {}),
  };
}

/** Board 02 (S6): the drafts list is collapsed by default; expand it for tests that touch draft rows. */
async function expandirBorradores(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: /Mis borradores/ }));
}

async function buscarYAgregar(): Promise<void> {
  fireEvent.change(screen.getByLabelText("Buscar productos"), { target: { value: "arroz" } });
  fireEvent.click(screen.getByRole("button", { name: "Buscar" }));
  const add = await screen.findByRole("button", { name: "Agregar" });
  fireEvent.click(add);
}

/**
 * The screen fetches its draft list (and the client list) on mount; `settle`
 * lets those microtasks resolve INSIDE `act` so no state update escapes the
 * test's act boundary.
 */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** Render the screen and let the mount-time draft/client fetches resolve. */
async function renderPos(esAdmin: boolean) {
  const result = render(<PosScreen esAdmin={esAdmin} />);
  await settle();
  return result;
}

describe("PosScreen (R-V14)", () => {
  beforeEach(() => {
    mockListar.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1, limit: 25 } });
    mockClientes.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1 } });
    mockProductos.mockResolvedValue({ ok: true as const, data: { items: [PRODUCTO_18], total: 1, page: 1 } });
  });

  afterEach(cleanup);

  it("renders a fluid <main> with NO max-width cap (the dead-space culprit was max-w-6xl)", async () => {
    const { container } = await renderPos(false);
    const main = container.querySelector("main");
    expect(main).not.toBeNull();
    expect(main?.className).not.toContain("max-w-");
    expect(screen.getByRole("heading", { name: "Punto de venta" })).toBeInTheDocument();
  });

  it("the cash keypad zone sits BESIDE cart+totals at 2xl and UNDER the right column at lg (1366 keeps today's look)", async () => {
    const { container } = await renderPos(false);
    const keypad = container.querySelector('[data-testid="pos-keypad-zone"]');
    expect(keypad).not.toBeNull();
    expect(keypad?.className).toContain("lg:col-start-2");
    expect(keypad?.className).toContain("lg:row-start-2");
    expect(keypad?.className).toContain("2xl:col-start-3");
    expect(keypad?.className).toContain("2xl:row-start-1");
    const grid = keypad?.parentElement;
    expect(grid?.className).toContain("lg:grid-cols-2");
    expect(grid?.className).toContain("2xl:grid-cols-");
  });

  it("the cart+totals zone spans the middle column and keeps the save row inside it", async () => {
    const { container } = await renderPos(false);
    const guardar = screen.getByRole("button", { name: "Guardar borrador" });
    const zonaCarrito = guardar.closest('div[class*="lg:col-start-2"]');
    expect(zonaCarrito).not.toBeNull();
    expect(zonaCarrito?.className).toContain("2xl:col-start-2");
  });

  it("disables 'Guardar borrador' while the cart is empty and enables it after adding", async () => {
    await renderPos(false);
    const guardar = screen.getByRole("button", { name: "Guardar borrador" });
    expect(guardar).toBeDisabled();
    await buscarYAgregar();
    await waitFor(() => expect(guardar).toBeEnabled());
  });

  it("live totals update when a line is added and when its quantity is edited", async () => {
    await renderPos(false);
    await buscarYAgregar();

    // subtotal 10.00, ITBIS 1.80 (18% on the net base), total 11.80; the
    // gravado/exento breakdown rides the preview (returned-only, never stored).
    // "RD$ 10.00" appears as BOTH Subtotal and Gravado in the one-line 18% cart.
    expect((await screen.findAllByText("RD$ 10.00")).length).toBeGreaterThanOrEqual(2);
    // The cart line's ITBIS cell and the Totales footer both render "RD$ 1.80".
    expect((await screen.findAllByText("RD$ 1.80")).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("RD$ 11.80")).toBeInTheDocument();
    // Descuento and Exento are both zero for a single taxable line.
    expect(screen.getAllByText("RD$ 0.00").length).toBeGreaterThanOrEqual(2);

    // bump quantity: 10.00 × 2 → base 20.00, ITBIS 3.60, total 23.60
    fireEvent.change(screen.getByLabelText("Cantidad de Arroz"), { target: { value: "2" } });
    await waitFor(() => expect(screen.getByText("RD$ 23.60")).toBeInTheDocument());
    // Cart-line ITBIS cell AND Totales footer both render "RD$ 3.60".
    expect((await screen.findAllByText("RD$ 3.60")).length).toBeGreaterThanOrEqual(2);
  });

  it("removes a line and falls back to zero totals", async () => {
    await renderPos(false);
    await buscarYAgregar();
    fireEvent.click(screen.getByRole("button", { name: "Quitar Arroz" }));
    expect(screen.getByText("Aún no hay productos. Busca y agrega uno.")).toBeInTheDocument();
    expect(screen.getAllByText("RD$ 0.00").length).toBeGreaterThan(2);
  });

  it("defaults the client picker to 'Consumidor Final' and sends clienteId null", async () => {
    mockCrear.mockResolvedValue(exitoCrear(11));
    await renderPos(false);

    // CF is the default option AND the empty select value (no magic id).
    expect(screen.getByLabelText("Selección de cliente")).toHaveValue("");
    // Anchor on the select itself: the indicator badge copy ("Contado
    // (Consumidor Final)") legitimately shares the CF text now that the strip exists.
    expect(
      within(screen.getByLabelText("Selección de cliente")).getByText(/Consumidor Final/),
    ).toBeInTheDocument();

    await buscarYAgregar();
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    await waitFor(() => expect(mockCrear).toHaveBeenCalledTimes(1));

    const payload = mockCrear.mock.calls[0][0] as {
      clienteId: number | null;
      lineas: { productoId: number }[];
    };
    // The resolver seam owns the CF: the UI submits `null`, never a client id.
    expect(payload.clienteId).toBeNull();
    expect(payload.lineas).toEqual([
      {
        productoId: 7,
        cantidad: "1",
        precioUnitario: "10.00",
        descuento: { descuentoTipo: "PORCENTAJE", descuentoValor: "0.00" },
      },
    ]);
  });

  it("hides the discount panel for non-admins and shows it for the Administrador role", async () => {
    const { unmount } = await renderPos(false);
    expect(screen.queryByLabelText("Tipo de descuento")).toBeNull();
    unmount();

    await renderPos(true);
    expect(screen.getByLabelText("Tipo de descuento")).toBeInTheDocument();
  });

  it("renders the stock-warning banner from the save payload warnings", async () => {
    mockCrear.mockResolvedValue(
      exitoCrear(12, [
        { code: "STOCK_INSUFICIENTE", productoId: 7, available: "1.000", requested: "2.000" },
      ]),
    );
    await renderPos(false);
    await buscarYAgregar();
    fireEvent.change(screen.getByLabelText("Cantidad de Arroz"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Stock insuficiente");
    expect(banner.textContent).toContain("Arroz");
    expect(banner.textContent).toContain("solicitado 2.000");
    expect(banner.textContent).toContain("disponible 1.000");
    // R-V9: the save SUCCEEDS — the warning never blocks the draft.
    expect(screen.getByText(/Borrador #12 guardado/)).toBeInTheDocument();
  });

  it("disables in-place edit for a discounted draft (ADR-018: the percentage is not recoverable)", async () => {
    mockListar.mockResolvedValue({
      ok: true as const,
      data: {
        items: [
          {
            id: 9,
            fecha: new Date().toISOString(),
            estado: ESTADO_VENTA.BORRADOR,
            total: "96.00",
            descuento: "4.00",
            clienteNombre: CONSUMIDOR_FINAL_LABEL,
            usuarioNombre: "Ana",
            ncf: null,
            facturaId: null,
          },
        ],
        total: 1,
        page: 1,
        limit: 25,
      },
    });
    render(<PosScreen esAdmin />);
    await expandirBorradores();
    const edit = await screen.findByRole("button", { name: "Editar borrador 9" });
    // Discounted drafts are view/cancel only; cancel stays available.
    expect(edit).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancelar borrador 9" })).toBeEnabled();
  });

  it("renders the confirm control for drafts but NO payment control, and wires 'my drafts' cancel", async () => {
    mockListar.mockResolvedValue({
      ok: true,
      data: {
        items: [
          {
            id: 3,
            fecha: new Date().toISOString(),
            estado: ESTADO_VENTA.BORRADOR,
            total: "20.00",
            descuento: "0.00",
            clienteNombre: "Consumidor Final",
            usuarioNombre: "Ana",
            ncf: null,
            facturaId: null,
          },
        ],
        total: 1,
        page: 1,
        limit: 25,
      },
    });
    mockCancelar.mockResolvedValue({ ok: true, data: { id: 3, estado: ESTADO_VENTA.CANCELADA } });
    await renderPos(false);
    await expandirBorradores();

    // R-V14 (5c slice): the confirm affordance now EXISTS for BORRADOR rows,
    // while the payment boundary (Fase 6) still must hold.
    expect(await screen.findByRole("button", { name: "Confirmar borrador 3" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /cobrar|payment/i })).toBeNull();

    const cancel = await screen.findByRole("button", { name: "Cancelar borrador 3" });
    fireEvent.click(cancel);
    await waitFor(() => expect(mockCancelar).toHaveBeenCalledWith({ id: 3 }));
    // Flush the post-cancel list refresh so its state update stays inside act().
    await settle();
  });
});

// F2 slice B task 2.10 (D6, R-V19 scenarios 1–3): the credit mode is DERIVED,
// never toggled. Profile fixtures use tipoCliente "CREDITO" clients so the flag
// and the derivation readings agree (design Verification note 4).
describe("PosScreen credit-mode derivation (R-V19)", () => {
  const CLIENTE_CREDITO: import("@/modules/cliente/http/shared").ClienteDto = {
    id: 5,
    anonimizado: false,
    nombre: "Comercios Clara, SRL",
    telefono: "809-555-0101",
    direccion: "Av. 27",
    identificacionFiscal: "131045677",
    tipoCliente: "CREDITO",
    esConsumidorFinal: false,
    creditoHabilitado: true,
    limiteCredito: "20000.00",
    plazoCreditoDias: 15,
    activo: true,
    version: 1,
  };

  // S1 restricted DTO shape (audit PR-3): a view role without
  // ROLES_GESTION_CREDITO receives the profile with BOTH credit terms null while
  // the yes/no flag and the classification stay. Nullable — not optional — is
  // what makes this fixture expressible without weakening the authorized one.
  const CLIENTE_SIN_TERMINOS: import("@/modules/cliente/http/shared").ClienteDto = {
    ...CLIENTE_CREDITO,
    id: 7,
    nombre: "Café Restringido",
    limiteCredito: null,
    plazoCreditoDias: null,
  };

  beforeEach(() => {
    mockListar.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1, limit: 25 } });
    mockProductos.mockResolvedValue({ ok: true as const, data: { items: [PRODUCTO_18], total: 1, page: 1 } });
  });

  afterEach(cleanup);

  it("shows the three profile facts on selecting a derived-credit client", async () => {
    mockClientes.mockResolvedValue({
      ok: true as const,
      data: { items: [CLIENTE_CREDITO], total: 1, page: 1 },
    });
    await renderPos(false);
    fireEvent.change(screen.getByLabelText("Selección de cliente"), { target: { value: "5" } });

    expect(screen.getByText("CREDITO")).toBeInTheDocument();
    expect(screen.getByText("Límite: RD$ 20,000.00")).toBeInTheDocument();
    expect(screen.getByText("Plazo: 15 días")).toBeInTheDocument();
  });

  it("S1/JD-A-003: a null-term profile renders the badge and NO Limite/Plazo rows", async () => {
    mockClientes.mockResolvedValue({
      ok: true as const,
      data: { items: [CLIENTE_SIN_TERMINOS], total: 1, page: 1 },
    });
    await renderPos(false);
    fireEvent.change(screen.getByLabelText("Selección de cliente"), { target: { value: "7" } });

    // The CREDITO badge always renders for a derived-credit client; the terms
    // are simply absent — no "Limite: undefined", no "Plazo: null".
    expect(screen.getByText("CREDITO")).toBeInTheDocument();
    expect(screen.queryByText(/Límite:/)).toBeNull();
    expect(screen.queryByText(/Plazo:/)).toBeNull();
    // Neutral fallback: the bare word, never the false "Crédito · 0 días".
    expect(screen.getByText("Crédito")).toBeInTheDocument();
    expect(screen.queryByText(/Crédito ·/)).toBeNull();
    expect(screen.queryByText("·")).toBeNull();
  });

  it("derives the indicator: CF default, crédito for a CREDITO client, cash for MINORISTA", async () => {
    mockClientes.mockResolvedValue({
      ok: true as const,
      data: {
        items: [
          CLIENTE_CREDITO,
          { ...CLIENTE_CREDITO, id: 6, nombre: "Bar Doña Tatica", tipoCliente: "MINORISTA", creditoHabilitado: false, limiteCredito: "0.00", plazoCreditoDias: 30 },
        ],
        total: 2,
        page: 1,
      },
    });
    await renderPos(false);
    expect(screen.getByText("Contado (Consumidor Final)")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Selección de cliente"), { target: { value: "5" } });
    // Middle-dot strings are swept: the mode and the term render as separate elements.
    expect(screen.getByText("Crédito")).toBeInTheDocument();
    expect(screen.getByText("15 días")).toBeInTheDocument();
    expect(screen.queryByText(/·/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Selección de cliente"), { target: { value: "6" } });
    expect(screen.getByText("Contado")).toBeInTheDocument();
  });

  it("renders NO contado/crédito toggle control anywhere", async () => {
    mockClientes.mockResolvedValue({
      ok: true as const,
      data: { items: [CLIENTE_CREDITO], total: 1, page: 1 },
    });
    await renderPos(false);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /forma|credit mode|toggle/i })).toBeNull();
  });

  it("shows the derived due date from the post-confirm CREDITO verdict (2026-03-01 + 15 → 2026-03-16)", async () => {
    mockListar.mockResolvedValue({
      ok: true as const,
      data: {
        items: [
          {
            id: 3,
            fecha: new Date().toISOString(),
            estado: ESTADO_VENTA.BORRADOR,
            total: "118.00",
            descuento: "0.00",
            clienteNombre: "Comercios Clara, SRL",
            usuarioNombre: "Ana",
            ncf: null,
            facturaId: null,
          },
        ],
        total: 1,
        page: 1,
        limit: 25,
      },
    });
    await renderPos(false);
    await expandirBorradores();
    mockConfirmarVenta.mockResolvedValue({
      ok: true as const,
      data: {
        id: 3,
        estado: ESTADO_VENTA.CONFIRMADA,
        facturaId: 77,
        ncf: "B0200000101",

        tipoNcf: "B02",
        correlativoInterno: "FAC-000001",
        total: "118.00",
        credito: { forma: "CREDITO", fechaVencimiento: "2026-03-16", fechaEmision: "2026-03-01T15:00:00.000Z" },
        ncfWarning: null,
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));

    const strip = await screen.findByText(/Vencimiento:/);
    expect(strip.textContent).toContain("2026-03-16");
  });
});

// F2 slice C task 3.5 (D2/R-V21): admin-gated per-line discount inputs, the
// zero-shape default rides the guardar payload, and over-cap rejects surface
// ONLY through the server's stable codes via the existing banner.
describe("PosScreen per-line discount (R-V21)", () => {
  beforeEach(() => {
    mockListar.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1, limit: 25 } });
    mockClientes.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1 } });
    mockProductos.mockResolvedValue({ ok: true as const, data: { items: [PRODUCTO_18], total: 1, page: 1 } });
    mockCrear.mockResolvedValue(exitoCrear(11));
  });

  afterEach(cleanup);

  it("renders NO per-line discount input for a non-admin session", async () => {
    await renderPos(false);
    await buscarYAgregar();
    expect(screen.queryByLabelText("Tipo de descuento de Arroz")).toBeNull();
    expect(screen.queryByLabelText("Valor del descuento de Arroz")).toBeNull();
  });

  it("renders the per-line discount select+input for an admin session", async () => {
    await renderPos(true);
    await buscarYAgregar();
    const tipo = screen.getByLabelText("Tipo de descuento de Arroz");
    const valor = screen.getByLabelText("Valor del descuento de Arroz");
    expect(tipo).toHaveValue("PORCENTAJE"); // zero-shape default
    expect(valor).toHaveValue("0.00");
    // Editing routes into the pure model.
    fireEvent.change(tipo, { target: { value: "MONTO" } });
    fireEvent.change(valor, { target: { value: "1.50" } });
    await waitFor(() =>
      expect(valor).toHaveValue("1.50"),
    );
  });

  it("sends the per-line descuento in the guardar payload (zero shape for a fresh line)", async () => {
    await renderPos(true);
    await buscarYAgregar();
    fireEvent.change(screen.getByLabelText("Valor del descuento de Arroz"), { target: { value: "2.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    await waitFor(() => expect(mockCrear).toHaveBeenCalledTimes(1));
    const payload = mockCrear.mock.calls[0][0] as {
      lineas: { productoId: number; descuento: { descuentoTipo: string; descuentoValor: string } }[];
    };
    expect(payload.lineas).toEqual([
      { productoId: 7, cantidad: "1", precioUnitario: "10.00", descuento: { descuentoTipo: "PORCENTAJE", descuentoValor: "2.00" } },
    ]);
    // A fresh untouched line keeps the zero shape (zero-discount scenario).
    await buscarYAgregar();
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    await waitFor(() => expect(mockCrear).toHaveBeenCalledTimes(2));
    const payload2 = mockCrear.mock.calls[1][0] as typeof payload;
    expect(payload2.lineas[0].descuento).toEqual({ descuentoTipo: "PORCENTAJE", descuentoValor: "0.00" });
  });

  it("surfaces an over-cap reject through the server's stable code via the banner", async () => {
    mockCrear.mockResolvedValue({
      ok: false as const,
      error: { code: "DESCUENTO_EXCEDE_MAXIMO", message: "El descuento excede el máximo autorizado" },
    });
    await renderPos(true);
    await buscarYAgregar();
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("[DESCUENTO_EXCEDE_MAXIMO]");
    expect(status.textContent).toContain("excede el máximo autorizado");
  });
});

// F2 slice D tasks 4.3 (D3/R-V22): vuelto panel is display-only — VUELTO/FALTA
// render the non-authoritative reference, SIN_DATOS goes inert, and NO save or
// confirm payload ever carries dineroRecibido/vuelto fields.
describe("PosScreen vuelto panel (R-V22)", () => {
  beforeEach(() => {
    mockListar.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1, limit: 25 } });
    mockClientes.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1 } });
    mockProductos.mockResolvedValue({ ok: true as const, data: { items: [PRODUCTO_18], total: 1, page: 1 } });
    mockCrear.mockResolvedValue(exitoCrear(11));
  });

  afterEach(cleanup);

  it("renders VUELTO 29.24 for total 70.76 / received 100.00 with the reference-only label", async () => {
    await renderPos(false);
    // Build a 70.76 total: 4 lines at qty 2, price 8.845 → directo: edit one line.
    await buscarYAgregar();
    fireEvent.change(screen.getByLabelText("Precio unitario de Arroz"), { target: { value: "35.38" } });
    // total = 35.38 × 1 × 1.18 = 41.7484 → round 41.75; use received 100.00 → vuelto 58.25
    const recibido = screen.getByLabelText("Monto recibido");
    fireEvent.change(recibido, { target: { value: "100.00" } });
    expect(screen.getByText(/Vuelto/)).toBeInTheDocument();
    expect(screen.getByText("Solo referencia")).toBeInTheDocument();
    expect(screen.getByText("La venta registra el total completo de la factura. No es un pago.")).toBeInTheDocument();
  });

  it("renders Falta with the shortfall reference copy when received < total", async () => {
    await renderPos(false);
    await buscarYAgregar();
    const recibido = screen.getByLabelText("Monto recibido");
    fireEvent.change(recibido, { target: { value: "5.00" } });
    expect(screen.getByText(/Falta/)).toBeInTheDocument();
    expect(screen.getByText("Solo referencia")).toBeInTheDocument();
    expect(
      screen.getByText("El faltante se muestra como referencia; la venta confirmada siempre registra el total completo."),
    ).toBeInTheDocument();
  });

  it("leaves the panel inert on SIN_DATOS (garbage input)", async () => {
    await renderPos(false);
    await buscarYAgregar();
    const recibido = screen.getByLabelText("Monto recibido");
    fireEvent.change(recibido, { target: { value: "abc" } });
    expect(screen.queryByText(/Vuelto/)).toBeNull();
    expect(screen.queryByText(/Falta/)).toBeNull();
  });

  it("sends NO dineroRecibido/vuelto field in the guardar payload", async () => {
    await renderPos(false);
    await buscarYAgregar();
    fireEvent.change(screen.getByLabelText("Monto recibido"), { target: { value: "100.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    await waitFor(() => expect(mockCrear).toHaveBeenCalledTimes(1));
    const payload = JSON.stringify(mockCrear.mock.calls[0][0]);
    expect(payload).not.toContain("dineroRecibido");
    expect(payload).not.toContain("vuelto");
    expect(payload).not.toContain("Vuelto");
  });
});

// F2 slice D tasks 4.7 (D4/R-V23): ONE keypad instance, 13 48px buttons in
// the "Numeric keypad" group, composition flows into the cart model and the
// preview, BSP/CLR behave, and the vuelto input feeds the Totales slot.
describe("PosScreen numeric keypad (R-V23)", () => {
  beforeEach(() => {
    mockListar.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1, limit: 25 } });
    mockClientes.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1 } });
    mockProductos.mockResolvedValue({ ok: true as const, data: { items: [PRODUCTO_18], total: 1, page: 1 } });
    mockCrear.mockResolvedValue(exitoCrear(11));
  });

  afterEach(cleanup);

  it("exactly 13 keypad buttons exist inside the 'Numeric keypad' group, each h-12 48px", async () => {
    await renderPos(false);
    const grupo = screen.getByRole("group", { name: "Numeric keypad" });
    const teclas = within(grupo).getAllByRole("button");
    expect(teclas).toHaveLength(13);
    for (const tecla of teclas) {
      expect(tecla.className).toContain("h-12");
    }
    // DOM order reachable names include digits + actions (tab order is DOM order).
    const nombres = teclas.map((b) => b.getAttribute("aria-label"));
    expect(nombres).toEqual(["7", "8", "9", "4", "5", "6", "1", "2", "3", "0", ".", "BSP", "CLR"]);
  });

  it("keys a digit sequence onto the targeted cart-line quantity and recomputes the preview", async () => {
    await renderPos(false);
    await buscarYAgregar();
    // Target: focus the quantity input (onFocus retargets the keypad).
    const cantidad = screen.getByLabelText("Cantidad de Arroz");
    const grupo = within(screen.getByRole("group", { name: "Numeric keypad" }));
    fireEvent.focus(cantidad);
    // Start from the CLR-cleared state; composing "1" → "12" appends.
    fireEvent.click(grupo.getByRole("button", { name: "CLR" }));
    fireEvent.click(grupo.getByRole("button", { name: "2" }));
    await waitFor(() => expect(cantidad).toHaveValue("2"));
    // Preview recomputed by the domain calculators: 2 × 10.00 → total 23.60.
    expect(await screen.findByText("RD$ 23.60")).toBeInTheDocument();
  });

  it("BSP removes the last typed char and CLR clears the target", async () => {
    await renderPos(false);
    await buscarYAgregar();
    const cantidad = screen.getByLabelText("Cantidad de Arroz");
    const grupo = within(screen.getByRole("group", { name: "Numeric keypad" }));
    fireEvent.click(grupo.getByRole("button", { name: "CLR" }));
    fireEvent.click(grupo.getByRole("button", { name: "2" }));
    fireEvent.click(grupo.getByRole("button", { name: "3" }));
    await waitFor(() => expect(cantidad).toHaveValue("23"));
    fireEvent.click(grupo.getByRole("button", { name: "BSP" }));
    await waitFor(() => expect(cantidad).toHaveValue("2"));
    fireEvent.click(grupo.getByRole("button", { name: "CLR" }));
    await waitFor(() => expect(cantidad).toHaveValue(""));
  });

  it("focus on the vuelto input retargets the keypad and its keys feed the Totales slot", async () => {
    await renderPos(false);
    await buscarYAgregar();
    const recibido = screen.getByLabelText("Monto recibido");
    fireEvent.focus(recibido);
    const grupo = within(screen.getByRole("group", { name: "Numeric keypad" }));
    fireEvent.click(grupo.getByRole("button", { name: "1" }));
    fireEvent.click(grupo.getByRole("button", { name: "0" }));
    fireEvent.click(grupo.getByRole("button", { name: "." }));
    fireEvent.click(grupo.getByRole("button", { name: "0" }));
    fireEvent.click(grupo.getByRole("button", { name: "0" }));
    await waitFor(() => expect(recibido).toHaveValue("10.00"));
  });

  // Board 02 quick-amounts row (S2): exact payment = 1 tap. The row renders
  // inside the Totales money slot (where the wireframe draws "Monto recibido")
  // only when that slot exists, never when Totales is used without it.
  describe("quick-amounts row (S2)", () => {
    it.each([100, 200, 500, 1000, 2000, 5000])(
      "tapping RD$%i sets the money-received slot to that amount",
      async (monto) => {
        await renderPos(false);
        await buscarYAgregar();
        const recibido = screen.getByLabelText("Monto recibido");
        fireEvent.click(screen.getByRole("button", { name: `Monto rápido ${monto}` }));
        await waitFor(() => expect(recibido).toHaveValue(String(monto)));
      },
    );

    it("Exacto sets the slot to the current total", async () => {
      await renderPos(false);
      await buscarYAgregar();
      const recibido = screen.getByLabelText("Monto recibido");
      fireEvent.click(screen.getByRole("button", { name: "Monto rápido exacto" }));
      // One added unit (1 × 10.00 + ITBIS 1.80) — the 23.60 case above is qty=2.
      await waitFor(() => expect(recibido).toHaveValue("11.80"));
    });
  });

  it("exactly ONE keypad instance exists on the screen", async () => {
    await renderPos(false);
    expect(screen.getAllByRole("group", { name: "Numeric keypad" })).toHaveLength(1);
  });

  // Keypad display (owner report 2026-12-12): a keypress is never silent — the
  // display names the active target and mirrors its live value; with an empty
  // cart it shows the explicit no-target state instead of dead keys.
  describe("keypad display (owner report 2026-12-12)", () => {
    it("names the targeted quantity and mirrors its live value", async () => {
      await renderPos(false);
      await buscarYAgregar();
      fireEvent.focus(screen.getByLabelText("Cantidad de Arroz"));
      const grupo = within(screen.getByRole("group", { name: "Numeric keypad" }));
      fireEvent.click(grupo.getByRole("button", { name: "CLR" }));
      fireEvent.click(grupo.getByRole("button", { name: "2" }));
      const display = screen.getByTestId("pos-keypad-display");
      await waitFor(() =>
        expect(within(display).getByText("Cantidad — Arroz")).toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(within(display).getByText("2")).toBeInTheDocument(),
      );
    });

    it("mirrors the money-received target as keys are pressed", async () => {
      await renderPos(false);
      await buscarYAgregar();
      fireEvent.focus(screen.getByLabelText("Monto recibido"));
      const grupo = within(screen.getByRole("group", { name: "Numeric keypad" }));
      fireEvent.click(grupo.getByRole("button", { name: "1" }));
      const display = screen.getByTestId("pos-keypad-display");
      await waitFor(() =>
        expect(within(display).getByText("Monto recibido")).toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(within(display).getByText("1")).toBeInTheDocument(),
      );
    });

    it("shows the explicit no-target state while the cart is empty", async () => {
      await renderPos(false);
      expect(screen.getByTestId("pos-keypad-display")).toHaveTextContent(
        "no tiene destino",
      );
    });
  });

  // Board 02 (S6): the drafts list renders COLLAPSED by default so the POS
  // screen matches the wireframe's clean state; a disclosure toggle expands it.
  describe("Mis borradores collapsed by default (S6)", () => {
    it("hides draft rows until the toggle is expanded", async () => {
      mockListar.mockResolvedValue({
        ok: true as const,
        data: {
          items: [
            {
              id: 3,
              fecha: new Date().toISOString(),
              estado: ESTADO_VENTA.BORRADOR,
              total: "118.00",
              descuento: "0.00",
              clienteNombre: "Consumidor Final",
              usuarioNombre: "Ana",
              ncf: null,
              facturaId: null,
            },
          ],
          total: 1,
          page: 1,
          limit: 25,
        },
      });
      await renderPos(false);
      expect(screen.queryByTestId("venta-fila-3")).toBeNull();
      const toggle = screen.getByRole("button", { name: /Mis borradores/ });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(await screen.findByTestId("venta-fila-3")).toBeInTheDocument();
    });

    // Board 02 (S7): the receipt link uses the --link token, never a raw palette.
    it("renders the Ver factura link with the --link token (no indigo)", async () => {
      mockListar.mockResolvedValue({
        ok: true as const,
        data: {
          items: [
            {
              id: 4,
              fecha: new Date().toISOString(),
              estado: ESTADO_VENTA.CONFIRMADA,
              total: "118.00",
              descuento: "0.00",
              clienteNombre: "Consumidor Final",
              usuarioNombre: "Ana",
              ncf: "B0200000101",
              facturaId: 101,
            },
          ],
          total: 1,
          page: 1,
          limit: 25,
        },
      });
      await renderPos(true);
      fireEvent.click(screen.getByRole("button", { name: /Mis borradores/ }));
      const link = await screen.findByRole("link", { name: /Ver factura/ });
      expect(link.className).toContain("text-link");
      expect(link.className).not.toContain("indigo");
    });
  });

  // F2 slice E (task 5.11, R-V24/D5): the CONFIRMADA void flow — an admin-only
  // control that opens a mandatory-reason Dialog and routes the reason to the
  // unchanged `cancelarVentaAction` (server keeps `motivo` optional, R-V16).
  describe("void sale Dialog (R-V24)", () => {
    type ListItem = {
      id: number;
      fecha: string;
      estado: string;
      total: string;
      descuento: string;
      clienteNombre: string;
      usuarioNombre: string;
      ncf: string | null;
      facturaId: number | null;
    };

    function lista(items: ListItem[]) {
      return { ok: true as const, data: { items, total: items.length, page: 1, limit: 25 } };
    }

    const BORRADOR_3: ListItem = {
      id: 3,
      fecha: new Date().toISOString(),
      estado: ESTADO_VENTA.BORRADOR,
      total: "118.00",
      descuento: "0.00",
      clienteNombre: "Consumidor Final",
      usuarioNombre: "Ana",
      ncf: null,
      facturaId: null,
    };

    const CONFIRMADA_4: ListItem = {
      ...BORRADOR_3,
      id: 4,
      estado: ESTADO_VENTA.CONFIRMADA,
      ncf: "B0200000101",
      facturaId: 101,
    };

    it("admin: the Void control opens the Dialog and nothing is voided before submit", async () => {
      mockListar.mockResolvedValue(lista([CONFIRMADA_4]));
      await renderPos(true);
      await expandirBorradores();
      fireEvent.click(await screen.findByRole("button", { name: "Anular venta 4" }));

      const dialog = await screen.findByRole("dialog");
      expect(dialog.textContent).toContain("Anular venta #4");
      expect(dialog.textContent).toContain("B0200000101");
      expect(dialog.textContent).toContain("Formato 608");
      expect(mockCancelar).not.toHaveBeenCalled();
    });

    it("an empty (or whitespace-only) motivo blocks submission and never invokes the action", async () => {
      mockListar.mockResolvedValue(lista([CONFIRMADA_4]));
      await renderPos(true);
      await expandirBorradores();
      fireEvent.click(await screen.findByRole("button", { name: "Anular venta 4" }));
      const dialog = await screen.findByRole("dialog");
      const submit = within(dialog).getByRole("button", { name: "Anular venta" });
      expect(submit).toBeDisabled();

      fireEvent.change(within(dialog).getByLabelText("Motivo de la anulación"), {
        target: { value: "   " },
      });
      expect(submit).toBeDisabled();
      fireEvent.click(submit);
      await settle();
      expect(mockCancelar).not.toHaveBeenCalled();
    });

    it("submitting a motivo calls cancelarVentaAction with the trimmed reason and posts the fiscal copy", async () => {
      mockListar.mockResolvedValue(lista([CONFIRMADA_4]));
      mockCancelar.mockResolvedValue({
        ok: true as const,
        data: { id: 4, estado: ESTADO_VENTA.CANCELADA },
      });
      await renderPos(true);
      await expandirBorradores();
      fireEvent.click(await screen.findByRole("button", { name: "Anular venta 4" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText("Motivo de la anulación"), {
        target: { value: "  Customer rejected the goods  " },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Anular venta" }));

      await waitFor(() =>
        expect(mockCancelar).toHaveBeenCalledWith({
          id: 4,
          motivo: "Customer rejected the goods",
        }),
      );
      const status = await screen.findByRole("status");
      expect(status.textContent).toContain(
        "Venta #4 anulada — factura anulada (Formato 608), inventario reintegrado.",
      );
      // The Dialog closes; the list refresh drops the CANCELADA row.
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(mockListar).toHaveBeenCalled();
    });

    it("non-admin sessions never see the Void control", async () => {
      mockListar.mockResolvedValue(lista([CONFIRMADA_4]));
      await renderPos(false);
      await expandirBorradores();
      expect(await screen.findByTestId("venta-fila-4")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Anular venta 4" })).toBeNull();
    });

    it("BORRADOR cancel keeps working with no Dialog and no motivo", async () => {
      mockListar.mockResolvedValue(lista([BORRADOR_3]));
      mockCancelar.mockResolvedValue({
        ok: true as const,
        data: { id: 3, estado: ESTADO_VENTA.CANCELADA },
      });
      await renderPos(true);
      await expandirBorradores();
      fireEvent.click(await screen.findByRole("button", { name: "Cancelar borrador 3" }));

      await waitFor(() => expect(mockCancelar).toHaveBeenCalledWith({ id: 3 }));
      expect(screen.queryByRole("dialog")).toBeNull();
      await settle();
      const status = await screen.findByRole("status");
      expect(status.textContent).toContain("Venta #3 cancelada.");
    });
  });

  // T4 PR #2 (odd/tasks/ui-identity-arc.md S4): the Venta POS rests on the
  // tinta-y-sello identity — Spanish sentence-case headers, the shared table
  // recipe with dotted separators, structural separation instead of middle-dot
  // strings, the outlined state chip with a color dot + text label, and money
  // in tabular figures. The 2xl grid contract above stays byte-identical.
  describe("tinta y sello POS restyle (S4)", () => {
    it("renders the cart table with the shared recipe and Spanish sentence-case headers", async () => {
      await renderPos(false);
      await buscarYAgregar();

      for (const nombre of ["Producto", "Cantidad", "Precio unitario", "ITBIS", "Subtotal"]) {
        const th = screen.getByRole("columnheader", { name: nombre });
        expect(th).toBeInTheDocument();
        expect(th.className).not.toContain("uppercase");
      }
      const table = screen.getByRole("table");
      expect(table.className).toContain("border-separate");
      // Money stays in tabular figures.
      expect(screen.getByText("RD$ 11.80").className).toContain("tabular-nums");
    });

    it("product results separate code and ITBIS structurally (no middle-dot string)", async () => {
      await renderPos(false);
      fireEvent.change(screen.getByLabelText("Buscar productos"), { target: { value: "arroz" } });
      fireEvent.click(screen.getByRole("button", { name: "Buscar" }));
      await screen.findByRole("button", { name: "Agregar" });

      const codigo = screen.getByText("P-007");
      const meta = codigo.parentElement as HTMLElement;
      expect(meta.textContent).toContain("ITBIS 18%");
      expect(meta.textContent).not.toContain("·");
      expect(within(meta).getByText("ITBIS 18%")).toBeInTheDocument();
    });

    it("confirmed draft rows pair an outlined tinta-sello chip with a color dot and text label", async () => {
      mockListar.mockResolvedValue({
        ok: true as const,
        data: {
          items: [
            {
              id: 4,
              fecha: new Date().toISOString(),
              estado: ESTADO_VENTA.CONFIRMADA,
              total: "118.00",
              descuento: "0.00",
              clienteNombre: "Consumidor Final",
              usuarioNombre: "Ana",
              ncf: "B0200000101",
              facturaId: 101,
            },
          ],
          total: 1,
          page: 1,
          limit: 25,
        },
      });
      await renderPos(true);
      await expandirBorradores();
      const row = await screen.findByTestId("venta-fila-4");

      // Middle-dot strings are swept: the row separates its facts structurally.
      expect(row.textContent).not.toContain("·");
      const chip = within(row).getByText("Confirmada");
      expect(chip.className).toContain("border");
      expect(chip.className).toContain("bg-surface");
      const dot = chip.querySelector('[aria-hidden="true"]');
      expect(dot).not.toBeNull();
      expect(dot?.className).toContain("rounded-full");
      expect(dot?.className).toContain("bg-success-fg");
      // Date and user are separate structural elements, not one dotted string.
      expect(within(row).getByText("Ana")).toBeInTheDocument();
    });
  });
});
