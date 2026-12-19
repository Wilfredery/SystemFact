/**
 * @jest-environment jsdom
 *
 * Cobros UI (fase-6 PR-4, R-C7 / R-C4 / R-C1-C2 boundary; R-C9 server page).
 * Same boundary-mock convention as `devolucion/ui/__tests__/return-ui.spec.tsx`
 * and venta's `confirm-ui.spec.tsx`: the `"use server"` actions are replaced
 * with jest.fn() so the screens render against the HTTP DTO contract only —
 * never a database.
 *
 * Pins:
 *   • the board renders the SERVER page's classified buckets (R-C9: paged
 *     metadata `{filas, total, page, pageSize, totalPages}`), navigates by
 *     page number honoring `totalPages`, and hides a settled row via the pure
 *     client classifier — consuming ONLY `consultarSaldoCxcAction` (R-B1/R-C9);
 *   • the statement reads the WHOLE account through the dedicated
 *     `consultarEstadoDeCuentaAction` (R-C7, the board's outstanding-filtered
 *     page would lose the settled rows);
 *   • the payment form's submit is DISABLED ON THE FIRST CLICK (R-C7 non-droppable
 *     line): a rapid double-click fires `registrarCobroAction` exactly once;
 *   • a stable catalog error code surfaces verbatim, no stack traces;
 *   • the reprint shows a NON-FISCAL receipt (R-C4) and maps a missing number to
 *     `PAGO_NO_ENCONTRADO`.
 */

import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { CxcBoardScreen } from "@/modules/cobros/ui/CxcBoardScreen";
import { EstadoDeCuentaScreen } from "@/modules/cobros/ui/EstadoDeCuentaScreen";
import { ReciboReprintScreen } from "@/modules/cobros/ui/ReciboReprintScreen";
import { DetalleFacturaScreen } from "@/modules/cobros/ui/DetalleFacturaScreen";
import {
  consultarEstadoDeCuentaAction,
  consultarSaldoCxcAction,
  obtenerDetalleCxcAction,
  registrarCobroAction,
  consultarReciboAction,
} from "@/modules/cobros/http/actions";
import type {
  ContadoresTableroCxc,
  ProximaAVencer,
  ResumenTableroCxc,
  SaldoCxCVistaPagina,
  SaldoCxCVistaTablero,
} from "@/modules/cobros/application/consultar-saldo-cxc";
import type { DetalleCxcVista } from "@/modules/cobros/application/consultar-detalle-cxc";

// next/link renders a plain anchor in the test host (no App Router context).
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    children,
    ...rest
  }: {
    readonly href?: string;
    readonly children?: ReactNode;
  }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require("react");
    return React.createElement("a", { href: href ?? "#", ...rest }, children);
  },
}));
// The reprint-by-number entry navigates via the client router, and the bucket
// chips write `?vista=` through it — so the mock exposes a stable spy plus the
// current pathname/querystring the island reads.
const mockReplace = jest.fn();
let mockPathname = "/cobros/cxc-board";
let mockBusquedaUrl = "";

jest.mock("next/navigation", () => ({
  __esModule: true,
  useRouter: () => ({ push: jest.fn(), replace: mockReplace, refresh: jest.fn() }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockBusquedaUrl),
}));

jest.mock("@/modules/cobros/http/actions", () => ({
  consultarSaldoCxcAction: jest.fn(),
  consultarEstadoDeCuentaAction: jest.fn(),
  obtenerDetalleCxcAction: jest.fn(),
  registrarCobroAction: jest.fn(),
  consultarReciboAction: jest.fn(),
}));

const mockSaldo = jest.mocked(consultarSaldoCxcAction);
const mockEstado = jest.mocked(consultarEstadoDeCuentaAction);
const mockDetalle = jest.mocked(obtenerDetalleCxcAction);
const mockCobro = jest.mocked(registrarCobroAction);
const mockRecibo = jest.mocked(consultarReciboAction);

function fila(
  over: Partial<SaldoCxCVistaTablero> & { facturaId: number },
): SaldoCxCVistaTablero {
  return {
    clienteId: 10,
    clienteNombre: "Ferretería del Valle",
    dias: 12,
    total: "1000.00",
    cobrosAplicados: "0.00",
    saldoPendiente: "1000.00",
    estadoPago: "PENDIENTE",
    enMora: false,
    vencimiento: "2026-01-31",
    creditoHabilitado: true,
    limiteCredito: "5000.00",
    ...over,
  };
}

/** The KPI strip's global figures (S11) — never page-scoped. */
const RESUMEN: ResumenTableroCxc = {
  totalPendiente: "1600.00",
  facturasPendientes: 3,
  enMora: 1,
  saldoEnMora: "1000.00",
};

/** One "Próximas a vencer" entry (S12). */
function proxima(over: Partial<ProximaAVencer> & { facturaId: number }): ProximaAVencer {
  return {
    clienteId: 10,
    clienteNombre: "Ferretería del Valle",
    saldoPendiente: "600.00",
    vencimiento: "2026-02-10",
    diasHastaVencimiento: -3,
    proximidad: "PROXIMA",
    ...over,
  };
}

/** Wrap one page's rows into the typed server metadata payload (R-C9/D4). */
function servida(
  filas: readonly SaldoCxCVistaTablero[],
  over: Partial<Omit<SaldoCxCVistaPagina, "filas">> = {},
): SaldoCxCVistaPagina {
  return {
    filas,
    total: filas.length,
    page: 1,
    pageSize: 25,
    totalPages: 1,
    resumen: RESUMEN,
    proximas: [],
    // The bucket counters (cobros-bucket-filter S3) — search-scoped tenant counts
    // from the SAME count statement as the KPI strip, never page-scoped.
    contadores: CONTADORES,
    ...over,
  };
}

/** The four chip counters of the fake tenant: 1 mora / 1 parcial / 1 al día. */
const CONTADORES: ContadoresTableroCxc = {
  enMora: 1,
  parcial: 1,
  pendiente: 1,
  todas: 3,
};

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  mockSaldo.mockReset();
  mockEstado.mockReset();
  mockDetalle.mockReset();
  mockCobro.mockReset();
  mockRecibo.mockReset();
  mockReplace.mockReset();
  mockPathname = "/cobros/cxc-board";
  mockBusquedaUrl = "";
});
afterEach(cleanup);

describe("CxC board (R-C9 server page, buckets classified per page)", () => {
  it("the detail screen surfaces a stable error and stops loading when its read throws (step B pre-commit review)", async () => {
    mockDetalle.mockRejectedValue(new Error("transport down"));
    render(<DetalleFacturaScreen facturaId={12} />);
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain("CONEXION_FALLIDA");
    expect(screen.queryByText("Cargando factura…")).toBeNull();
  });

  it("surfaces a stable error and stops loading when the board read throws (button-color-semantics L4, pre-commit review)", async () => {
    mockSaldo.mockRejectedValue(new Error("transport down"));
    render(<CxcBoardScreen />);
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain("CONEXION_FALLIDA");
    expect(screen.queryByText("Cargando cuentas por cobrar…")).toBeNull();
  });

  it("renders the server page's buckets and hides a settled row via the pure classifier", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([
        fila({ facturaId: 1 }),
        fila({ facturaId: 2, estadoPago: "PARCIAL", cobrosAplicados: "400.00", saldoPendiente: "600.00" }),
        fila({ facturaId: 3, enMora: true }),
        // The SQL wrapper already excludes settled rows (R-C9); the client-side
        // classifier stays the pure-parity defense — this row never lists.
        fila({ facturaId: 4, estadoPago: "PAGADA", cobrosAplicados: "1000.00", saldoPendiente: "0.00" }),
      ]),
    });
    render(<CxcBoardScreen />);
    await settle();

    expect(mockSaldo).toHaveBeenCalledTimes(1);
    expect(mockSaldo).toHaveBeenCalledWith({ page: 1, vista: "TODAS" });
    expect(screen.getByTestId("cxc-fila-1")).toBeInTheDocument();
    expect(screen.getByTestId("cxc-fila-2")).toBeInTheDocument();
    expect(screen.getByTestId("cxc-fila-3")).toBeInTheDocument();
    // The fully settled invoice is not collectable → never on the board.
    expect(screen.queryByTestId("cxc-fila-4")).toBeNull();
    // The mora row is labelled En Mora.
    expect(screen.getByTestId("cxc-fila-3").textContent).toContain("En mora");
  });

  it("shows the client NAME and the SD días outstanding on each row (S10)", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([
        fila({ facturaId: 1, clienteNombre: "Colmado Ana", dias: 0 }),
        fila({ facturaId: 2, clienteNombre: "Ferretería del Valle", dias: 31 }),
      ]),
    });
    render(<CxcBoardScreen />);
    await settle();

    const primera = screen.getByTestId("cxc-fila-1").textContent ?? "";
    expect(primera).toContain("Colmado Ana");
    expect(primera).toContain("Hoy");

    const segunda = screen.getByTestId("cxc-fila-2").textContent ?? "";
    expect(segunda).toContain("Ferretería del Valle");
    expect(segunda).toContain("31 días");
  });

  it("renders the global KPI strip from the server summary (S11)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();

    const total = screen.getByTestId("cxc-kpi-total-pendiente").textContent ?? "";
    expect(total).toMatch(/1,600\.00/);
    expect(screen.getByTestId("cxc-kpi-facturas-pendientes").textContent).toBe("3");
    // The mora DATUM carries count + saldo: the count is the big figure, the
    // saldo rides the detail line below it (artboard 02, owner 2026-12-17).
    const mora = screen.getByTestId("cxc-kpi-en-mora").parentElement?.textContent ?? "";
    expect(mora).toContain("1");
    expect(mora).toMatch(/1,000\.00/);
    // The wireframe's ">30 días" wording is dropped (S11).
    expect(document.body.textContent).not.toMatch(/>\s*30\s*días/);
  });

  it("searches server-side by client or invoice and re-queries page 1 (S12)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();

    const buscador = screen.getByLabelText("Buscar cliente o factura");
    fireEvent.change(buscador, { target: { value: "  Ferretería  " } });
    fireEvent.submit(buscador);

    await settle();
    // The raw text rides the transport; the SERVER normalizes it (S12).
    expect(mockSaldo).toHaveBeenLastCalledWith({
      page: 1,
      busqueda: "Ferretería",
      vista: "TODAS",
    });

    // Clearing the search returns to the unfiltered board (bucket preserved).
    fireEvent.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));
    await settle();
    expect(mockSaldo).toHaveBeenLastCalledWith({ page: 1, vista: "TODAS" });
  });

  it("lists the nearest due invoices with Próxima / Vence hoy / Vencida badges (S12)", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 1 })], {
        proximas: [
          proxima({ facturaId: 21, clienteNombre: "Colmado Ana" }),
          proxima({ facturaId: 22, diasHastaVencimiento: 0, proximidad: "VENCE_HOY" }),
          proxima({ facturaId: 23, diasHastaVencimiento: 9, proximidad: "VENCIDA" }),
        ],
      }),
    });
    render(<CxcBoardScreen />);
    await settle();

    const panel = screen.getByRole("complementary", { name: "Próximas a vencer" });
    expect(panel.textContent).toContain("Colmado Ana");
    expect(screen.getByTestId("cxc-proxima-21").textContent).toContain("Próxima");
    expect(screen.getByTestId("cxc-proxima-22").textContent).toContain("Vence hoy");
    expect(screen.getByTestId("cxc-proxima-23").textContent).toContain("Vencida");
    // No Estado dropdown was introduced (S12 rejects it).
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("navigates server pages honoring totalPages (Anterior disabled on page 1)", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 1 })], { total: 70, page: 1, totalPages: 3 }),
    });
    render(<CxcBoardScreen />);
    await settle();

    expect(mockSaldo).toHaveBeenCalledWith({ page: 1, vista: "TODAS" });
    expect(screen.getByText("Página 1 de 3")).toBeInTheDocument();
    const anterior = screen.getByRole("button", { name: "Página anterior" });
    expect(anterior).toBeDisabled();
    const siguiente = screen.getByRole("button", { name: "Página siguiente" });
    expect(siguiente).toBeEnabled();

    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 46 })], { total: 70, page: 2, totalPages: 3 }),
    });
    fireEvent.click(siguiente);
    await settle();

    expect(mockSaldo).toHaveBeenCalledWith({ page: 2, vista: "TODAS" });
    expect(screen.getByText("Página 2 de 3")).toBeInTheDocument();
    expect(screen.getByTestId("cxc-fila-46")).toBeInTheDocument();
    expect(screen.queryByTestId("cxc-fila-1")).toBeNull();
    expect(screen.getByRole("button", { name: "Página anterior" })).toBeEnabled();
  });
});

/** Today's `America/Santo_Domingo` calendar day — the default Fecha del pago (S14). */
function hoySD(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Open the shared confirmation modal from the board's inline Cobrar affordance. */
async function abrirModalTablero(facturaId: number): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("button", { name: `Cobrar factura ${facturaId}` }));
  return screen.findByRole("dialog");
}

describe("CxC board — fluid layout (fluid-layout T4)", () => {
  it("renders its own <main> with NO max-width cap (the content uses the screen width)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    const { container } = render(<CxcBoardScreen />);
    await settle();

    const main = container.querySelector("main");
    expect(main).not.toBeNull();
    // The dead-space culprit was `max-w-4xl` on the page wrapper: on 1920 the
    // content capped at 896px leaving huge margins. The board now owns the full
    // width at every size.
    expect(main?.className).not.toContain("max-w-");
    expect(screen.getByRole("heading", { name: "Cuentas por cobrar" })).toBeInTheDocument();
  });

  it("renders the client name in FULL (no truncate / no max-w-56 cap)", async () => {
    const largo = "Comercializadora de Productos y Suministros del Este, SRL (demo)";
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 1, clienteNombre: largo })]),
    });
    render(<CxcBoardScreen />);
    await settle();

    const nombre = screen.getByText(largo);
    expect(nombre.className).not.toContain("truncate");
    expect(nombre.className).not.toContain("max-w-");
  });

  it("the tables get the FULL width below 2xl: the Próximas a vencer aside only sits beside them from 2xl (0.71.4)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();

    // At lg (1024+) the 2fr/1fr split squeezed the 8-column table to ~614px at
    // the owner's 1093px viewport and clipped the Cobrar button.
    const rejilla = screen.getByRole("complementary", { name: "Próximas a vencer" })
      .parentElement;
    expect(rejilla?.className).toContain("2xl:grid-cols-[2fr_1fr]");
    expect(rejilla?.className).not.toMatch(/(^|\s)(lg|xl|md|sm):grid-cols/);
  });

  it("short-screen density (0.71.4): KPI strip is ONE flex row, header cells use the compact px-3, every KPI stays", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();

    const kpis = screen.getByRole("region", { name: "Resumen de cuentas por cobrar" });
    expect(kpis.className).toContain("flex");
    expect(kpis.className).not.toContain("grid-cols");
    for (const id of [
      "cxc-kpi-total-pendiente",
      "cxc-kpi-facturas-pendientes",
      "cxc-kpi-en-mora",
    ]) {
      expect(within(kpis).getByTestId(id)).toBeInTheDocument();
    }
    // px-3 (not the shared px-4) keeps Estado de cuenta/Detalle/Cobrar on ONE
    // line at the owner's 1093px viewport instead of a 2-line, 114px row.
    const fila1 = screen.getByTestId("cxc-fila-1");
    const celdas = fila1.querySelectorAll("td");
    expect(celdas.length).toBe(8);
    for (const td of celdas) expect(td.className).toContain("px-3");
    expect(screen.getByRole("button", { name: "Cobrar factura 1" })).toBeInTheDocument();
  });

  it("an empty bucket collapses into its header line (no tall empty card)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();

    const enMora = screen.getByLabelText("En mora");
    expect(within(enMora).getByText("Sin cuentas en esta categoría.")).toBeInTheDocument();
    expect(enMora.querySelector("table")).toBeNull();
  });

  it("the loading and error states render inside the same fluid <main>", () => {
    // A never-resolving query keeps the loading state stable for the assertion.
    mockSaldo.mockReturnValue(new Promise(() => {}));
    const { container } = render(<CxcBoardScreen />);
    // Initial state: cargando=true — the heading stays stable while loading.
    const main = container.querySelector("main");
    expect(main).not.toBeNull();
    expect(screen.getByText("Cargando cuentas por cobrar…")).toBeInTheDocument();
  });
});

describe("Payment confirmation modal (S15 — 03-Modal-Confirmar-Pago)", () => {
  it("opens from the board's Cobrar affordance with the wireframe content", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();

    const dialog = await abrirModalTablero(1);

    // 03-Modal-Confirmar-Pago: Monto del pago + Saldo pendiente + Método + confirm.
    expect(dialog.textContent).toContain("Confirmar Pago");
    const monto = within(dialog).getByLabelText("Monto del pago factura 1");
    expect(monto).toHaveValue("1000.00");
    expect(monto).toHaveAttribute("inputmode", "decimal");
    expect(within(dialog).getByTestId("cobro-saldo-pendiente-1").textContent).toMatch(
      /1,000\.00/,
    );
    // Método stays FROZEN to EFECTIVO (V1): a display, never a selector.
    expect(within(dialog).getByTestId("cobro-metodo-pago-1").textContent).toBe("EFECTIVO");
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    expect(within(dialog).queryByRole("listbox")).toBeNull();
    // S14 fields: an editable SD payment date (default today) and a reference.
    expect(within(dialog).getByLabelText("Fecha del pago factura 1")).toHaveValue(hoySD());
    expect(within(dialog).getByLabelText("Referencia factura 1")).toHaveValue("");
    // Nothing is confirmed server-side just by opening the modal.
    expect(mockCobro).not.toHaveBeenCalled();
  });

  it("feeds the monto input from the shared NumericKeypad (touch-first entry)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();
    const dialog = await abrirModalTablero(1);

    const monto = within(dialog).getByLabelText("Monto del pago factura 1");
    // Focusing the money input retargets the keypad onto it (PosScreen pattern).
    fireEvent.focus(monto);
    fireEvent.click(within(dialog).getByRole("button", { name: "CLR" }));
    expect(monto).toHaveValue("");
    for (const tecla of ["5", "0", "0"]) {
      fireEvent.click(within(dialog).getByRole("button", { name: tecla }));
    }
    expect(monto).toHaveValue("500");
    // The SHARED decimal parser still floors money at 2 decimals.
    fireEvent.click(within(dialog).getByRole("button", { name: "." }));
    for (const tecla of ["2", "5", "9"]) {
      fireEvent.click(within(dialog).getByRole("button", { name: tecla }));
    }
    expect(monto).toHaveValue("500.25");
    // Backspace drops the last digit, never below empty.
    fireEvent.click(within(dialog).getByRole("button", { name: "BSP" }));
    expect(monto).toHaveValue("500.2");
  });

  it("offers Exact (saldo pendiente) plus RD$100/200/500/1000/2000/5000", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();
    const dialog = await abrirModalTablero(1);

    const monto = within(dialog).getByLabelText("Monto del pago factura 1");
    for (const valor of [100, 200, 500, 1000, 2000, 5000]) {
      expect(
        within(dialog).getByRole("button", { name: `Monto rápido ${valor}` }),
      ).toBeInTheDocument();
    }
    // A full abono is one tap: the exact amount IS the derived pending balance.
    fireEvent.click(within(dialog).getByRole("button", { name: "Monto rápido exacto" }));
    expect(monto).toHaveValue("1000.00");
    fireEvent.click(within(dialog).getByRole("button", { name: "Monto rápido 500" }));
    expect(monto).toHaveValue("500");
  });

  it("confirms exactly once on the first click and sends the editable date + reference", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();
    const dialog = await abrirModalTablero(1);

    fireEvent.change(within(dialog).getByLabelText("Fecha del pago factura 1"), {
      target: { value: "2026-08-10" },
    });
    fireEvent.change(within(dialog).getByLabelText("Referencia factura 1"), {
      target: { value: "  REF-9  " },
    });

    // Controllable pending promise so `enviando` stays true across the double click.
    let resolver:
      | ((v: { ok: true; data: { pagoId: number; correlativoRecibo: number; total: string; saldoPendiente: string } }) => void)
      | null = null;
    mockCobro.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolver = resolve;
        }),
    );

    const submit = within(dialog).getByRole("button", { name: "Confirmar pago factura 1" });
    fireEvent.click(submit);
    expect(submit).toBeDisabled();
    // Same-cycle second click must NOT fire a second collection (single-shot).
    fireEvent.click(submit);
    await settle();
    expect(mockCobro).toHaveBeenCalledTimes(1);
    expect(mockCobro).toHaveBeenCalledWith({
      facturaId: 1,
      monto: "1000.00",
      fechaCobro: "2026-08-10",
      referencia: "REF-9",
    });

    resolver!({
      ok: true,
      data: { pagoId: 500, correlativoRecibo: 42, total: "1000.00", saldoPendiente: "0.00" },
    });
    await settle();
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Pago registrado");
    // Success feedback links to the (non-fiscal) reprint page.
    expect(screen.getByRole("link", { name: "Reimprimir recibo 42" })).toHaveAttribute(
      "href",
      "/cobros/recibo/42",
    );
    // The board reloaded through the canonical read (nothing summed client-side).
    expect(mockSaldo).toHaveBeenCalledTimes(2);
  });

  it("omits a blank reference from the payload", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();
    const dialog = await abrirModalTablero(1);

    mockCobro.mockResolvedValue({
      ok: true,
      data: { pagoId: 500, correlativoRecibo: 42, total: "1000.00", saldoPendiente: "0.00" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar pago factura 1" }));
    await settle();

    expect(mockCobro).toHaveBeenCalledTimes(1);
    const payload = mockCobro.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.fechaCobro).toBe(hoySD());
    expect(payload.referencia).toBeUndefined();
  });

  it("surfaces the stable over-payment code without stack traces and re-enables", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();
    const dialog = await abrirModalTablero(1);

    mockCobro.mockResolvedValue({
      ok: false,
      error: { code: "COBRO_EXCEDE_SALDO", message: "El cobro supera el saldo pendiente de la factura" },
    });
    const submit = within(dialog).getByRole("button", { name: "Confirmar pago factura 1" });
    fireEvent.click(submit);

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("[COBRO_EXCEDE_SALDO]");
    expect(status.textContent).toContain("supera el saldo");
    expect(status.textContent).not.toMatch(/at .*\.ts|Prisma|Error:/);
    // Back to enabled: the server revalidated, nothing persisted.
    expect(
      within(dialog).getByRole("button", { name: "Confirmar pago factura 1" }),
    ).toBeEnabled();
  });

  it("surfaces the fecha-band catalog code when the server rejects the date", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();
    const dialog = await abrirModalTablero(1);

    mockCobro.mockResolvedValue({
      ok: false,
      error: { code: "FECHA_COBRO_FUTURA", message: "La fecha del pago no puede ser futura" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar pago factura 1" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("[FECHA_COBRO_FUTURA]");
    expect(status.textContent).toContain("no puede ser futura");
  });
});

describe("Estado de cuenta (R-C7 derived facts, mixed-state customer)", () => {
  it("prints only the statement: Imprimir calls window.print once, actions are no-print", async () => {
    mockEstado.mockResolvedValue({ ok: true, data: [fila({ facturaId: 1 })] });
    const { container } = render(<EstadoDeCuentaScreen clienteId={10} />);
    await settle();

    const css = [...container.querySelectorAll("style")].map((x) => x.textContent ?? "").join("\n");
    expect(css).toContain("@media print");
    expect(css).toContain(".estado-print-doc");
    expect(css).toContain("no-print");
    expect(container.querySelector(".estado-print-doc")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cobrar factura 1" }).className).toContain("no-print");

    const printSpy = jest.spyOn(window, "print").mockImplementation(() => undefined);
    fireEvent.click(screen.getByTestId("estado-cuenta-imprimir"));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it("an empty statement offers nothing to print", async () => {
    mockEstado.mockResolvedValue({ ok: true, data: [] });
    render(<EstadoDeCuentaScreen clienteId={10} />);
    await settle();
    expect(screen.queryByTestId("estado-cuenta-imprimir")).toBeNull();
  });

  it("renders each VIGENTE invoice's derived totals and excludes other customers", async () => {
    mockEstado.mockResolvedValue({
      ok: true,
      data: [
        fila({ facturaId: 1 }),
        fila({ facturaId: 2, estadoPago: "PARCIAL", cobrosAplicados: "400.00", saldoPendiente: "600.00" }),
        fila({ facturaId: 3, estadoPago: "PAGADA", cobrosAplicados: "1000.00", saldoPendiente: "0.00" }),
        fila({ facturaId: 9, clienteId: 99 }), // other customer → excluded
      ],
    });
    render(<EstadoDeCuentaScreen clienteId={10} />);
    await settle();

    // The statement rides the DEDICATED full read (whole account: pending,
    // partial AND the settled invoice).
    expect(mockEstado).toHaveBeenCalledTimes(1);
    expect(mockEstado).toHaveBeenCalledWith({});
    expect(screen.getByTestId("estado-cuenta-fila-1")).toBeInTheDocument();
    expect(screen.getByTestId("estado-cuenta-fila-2")).toBeInTheDocument();
    expect(screen.getByTestId("estado-cuenta-fila-3")).toBeInTheDocument();
    expect(screen.queryByTestId("estado-cuenta-fila-9")).toBeNull();

    const parcial = screen.getByTestId("estado-cuenta-fila-2").textContent ?? "";
    expect(parcial).toContain("Parcial");
    expect(parcial).toMatch(/400\.00/); // cobros aplicados
    expect(parcial).toMatch(/600\.00/); // pendiente

    const pagada = screen.getByTestId("estado-cuenta-fila-3").textContent ?? "";
    expect(pagada).toContain("Pagada");

    // Total pendiente = 1000.00 + 600.00 + 0.00 = 1600.00 (Decimal, no float drift).
    const total = screen.getByTestId("estado-cuenta-pendiente-total").textContent ?? "";
    expect(total).toMatch(/1,600\.00/);
  });
});

describe("Receipt reprint (R-C4 non-fiscal)", () => {
  it("renders a non-fiscal receipt with the correlativo and amount", async () => {
    mockRecibo.mockResolvedValue({
      ok: true,
      data: {
        correlativoRecibo: 42,
        tipo: "COBRO",
        estado: "APLICADO",
        monto: "1500.00",
        metodoPago: "EFECTIVO",
        fecha: "2026-02-01T10:00:00.000Z",
        autorizadoPor: null,
        facturaId: 77,
        facturaNcf: "B0100000077",
        clienteNombre: "Ferretería del Valle",
        usuarioNombre: "Ana",
        empresaNombre: "Abarrotes SS",
      },
    });
    render(<ReciboReprintScreen correlativo={42} />);
    await settle();

    expect(mockRecibo).toHaveBeenCalledWith({ correlativoRecibo: 42 });
    expect(screen.getByTestId("recibo-correlativo").textContent).toBe("42");
    expect(screen.getByTestId("recibo-monto").textContent).toMatch(/1,500\.00/);
    // Explicit non-fiscal banner (R-C4).
    expect(screen.getByTestId("recibo-reprint").textContent).toContain("no fiscal");
  });

  const RECIBO_OK = {
    ok: true as const,
    data: {
      correlativoRecibo: 42,
      tipo: "COBRO" as const,
      estado: "APLICADO",
      monto: "1500.00",
      metodoPago: "EFECTIVO",
      fecha: "2026-02-01T10:00:00.000Z",
      autorizadoPor: null,
      facturaId: 77,
      facturaNcf: "B0100000077",
      clienteNombre: "Ferretería del Valle",
      usuarioNombre: "Ana",
      empresaNombre: "Abarrotes SS",
    },
  };

  it("ships print isolation: only the receipt prints, the toolbar does not", async () => {
    mockRecibo.mockResolvedValue(RECIBO_OK);
    const { container } = render(<ReciboReprintScreen correlativo={42} />);
    await settle();

    const css = [...container.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
    expect(css).toContain("@media print");
    expect(css).toContain("@page");
    expect(css).toContain(".recibo-print-doc");
    expect(css).toContain("no-print");
    expect(screen.getByTestId("recibo-reprint").className).toContain("recibo-print-doc");
    expect(screen.getByRole("button", { name: "Imprimir recibo" }).parentElement?.className).toContain("no-print");
  });

  it("the print button calls window.print once and nothing else", async () => {
    mockRecibo.mockResolvedValue(RECIBO_OK);
    render(<ReciboReprintScreen correlativo={42} />);
    await settle();

    const printSpy = jest.spyOn(window, "print").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Imprimir recibo" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it("maps a missing/foreign number to the PAGO_NO_ENCONTRADO catalog code", async () => {
    mockRecibo.mockResolvedValue({
      ok: false,
      error: { code: "PAGO_NO_ENCONTRADO", message: "El pago no existe en la empresa" },
    });
    render(<ReciboReprintScreen correlativo={999} />);
    await settle();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("[PAGO_NO_ENCONTRADO]");
    expect(alert.textContent).not.toMatch(/Prisma|Error:|at /);
  });
});

/** One per-invoice detail payload (S13) — the HTTP DTO the screen renders. */
function detalle(over: Partial<DetalleCxcVista> = {}): DetalleCxcVista {
  return {
    facturaId: 12,
    ncf: "B0200001218",
    correlativoInterno: "FAC-001218",
    fechaEmision: "2026-07-01T16:00:00.000Z",
    vencimiento: "2026-07-31",
    clienteId: 3,
    clienteNombre: "Ana Martínez",
    clienteRnc: "123-45678-9",
    tipoCliente: "CREDITO",
    total: "82500.00",
    abonado: "0.00",
    saldo: "82500.00",
    diasVencida: 36,
    enMora: true,
    historial: [],
    ...over,
  };
}

describe("Detalle de factura (S13 per-invoice detail)", () => {
  it("renders the invoice header, the derived mora badge and the días vencida", async () => {
    mockDetalle.mockResolvedValue({ ok: true, data: detalle() });
    render(<DetalleFacturaScreen facturaId={12} />);
    await settle();

    // It reads ONLY the per-invoice detail action, tenant-scoped by the payload.
    expect(mockDetalle).toHaveBeenCalledTimes(1);
    expect(mockDetalle).toHaveBeenCalledWith({ facturaId: 12 });

    const cabecera = screen.getByTestId("detalle-factura-cabecera").textContent ?? "";
    expect(cabecera).toContain("FAC-001218");
    expect(cabecera).toContain("B0200001218");
    expect(cabecera).toContain("Ana Martínez");
    expect(cabecera).toContain("123-45678-9");
    expect(cabecera).toContain("Crédito");
    expect(cabecera).toMatch(/82,500\.00/); // Total
    expect(cabecera).toContain("En mora");
    expect(cabecera).toContain("36 días vencida");

    // The header itself stays read-only: no payment entry outside the modal.
    expect(screen.queryByLabelText(/Fecha del pago/i)).toBeNull();
    expect(screen.queryByLabelText(/Referencia/i)).toBeNull();
  });

  it("shows a CONTADO client as Contado and hides the mora badge when not overdue", async () => {
    mockDetalle.mockResolvedValue({
      ok: true,
      data: detalle({ tipoCliente: "MINORISTA", enMora: false, diasVencida: -21 }),
    });
    render(<DetalleFacturaScreen facturaId={12} />);
    await settle();

    const cabecera = screen.getByTestId("detalle-factura-cabecera").textContent ?? "";
    expect(cabecera).toContain("Contado");
    expect(cabecera).not.toContain("En mora");
    expect(cabecera).not.toContain("días vencida");
  });

  it("lists the payment history newest-first and shows the empty state", async () => {
    mockDetalle.mockResolvedValue({
      ok: true,
      data: detalle({
        abonado: "1500.00",
        saldo: "81000.00",
        historial: [
          {
            correlativoRecibo: 43,
            fecha: "2026-08-03T10:00:00.000Z",
            tipo: "COBRO",
            estado: "APLICADO",
            monto: "500.00",
            metodoPago: "EFECTIVO",
            referencia: null,
            usuarioNombre: "Ana",
          },
          {
            correlativoRecibo: 42,
            fecha: "2026-08-02T14:00:00.000Z",
            tipo: "REEMBOLSO",
            estado: "REGISTRADO",
            monto: "100.00",
            metodoPago: "EFECTIVO",
            referencia: "REF-9",
            usuarioNombre: "Luis",
          },
        ],
      }),
    });
    const { unmount } = render(<DetalleFacturaScreen facturaId={12} />);
    await settle();

    const filaAlta = screen.getByTestId("detalle-pago-43").textContent ?? "";
    expect(filaAlta).toMatch(/500\.00/);
    expect(filaAlta).toContain("Cobro");
    expect(filaAlta).toContain("Ana");
    expect(filaAlta).toContain("43");
    // The SD calendar day of the UTC instant (2026-08-03T10:00Z → 06:00 SD, same day).
    expect(filaAlta).toContain("03/08/2026");
    const filaBaja = screen.getByTestId("detalle-pago-42").textContent ?? "";
    expect(filaBaja).toContain("Reembolso");
    expect(filaBaja).toContain("REF-9");

    unmount();
    mockDetalle.mockResolvedValue({ ok: true, data: detalle() });
    render(<DetalleFacturaScreen facturaId={12} />);
    await settle();
    expect(screen.getByText("Sin pagos registrados")).toBeInTheDocument();
  });

  it("opens the shared confirmation modal from the Registrar Pago panel and confirms ONE payment", async () => {
    mockDetalle.mockResolvedValue({ ok: true, data: detalle() });
    render(<DetalleFacturaScreen facturaId={12} />);
    await settle();

    // S15: the panel's confirm is an explicit modal (F0 dialog), not an inline form.
    expect(screen.getByTestId("detalle-saldo-pendiente").textContent).toMatch(
      /82,500\.00/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrar Pago" }));
    const dialog = await screen.findByRole("dialog");

    const monto = within(dialog).getByLabelText("Monto del pago factura 12");
    // Prefilled with the derived pending balance.
    expect(monto).toHaveValue("82500.00");
    expect(monto).toHaveAttribute("inputmode", "decimal");
    expect(within(dialog).getByTestId("cobro-saldo-pendiente-12").textContent).toMatch(
      /82,500\.00/,
    );
    expect(within(dialog).getByLabelText("Fecha del pago factura 12")).toHaveValue(hoySD());
    expect(within(dialog).getByLabelText("Referencia factura 12")).toHaveValue("");

    let resolver:
      | ((v: {
          ok: true;
          data: { pagoId: number; correlativoRecibo: number; total: string; saldoPendiente: string };
        }) => void)
      | null = null;
    mockCobro.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolver = resolve;
        }),
    );

    const submit = within(dialog).getByRole("button", { name: "Confirmar pago factura 12" });
    fireEvent.click(submit);
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    await settle();
    expect(mockCobro).toHaveBeenCalledTimes(1);
    expect(mockCobro).toHaveBeenCalledWith({
      facturaId: 12,
      monto: "82500.00",
      fechaCobro: hoySD(),
    });

    // The reload serves the updated derived saldo (never a client-side sum).
    mockDetalle.mockResolvedValue({
      ok: true,
      data: detalle({ abonado: "82500.00", saldo: "0.00", enMora: false, diasVencida: 36 }),
    });
    resolver!({
      ok: true,
      data: { pagoId: 500, correlativoRecibo: 42, total: "82500.00", saldoPendiente: "0.00" },
    });
    await settle();

    expect(mockDetalle).toHaveBeenCalledTimes(2);
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Pago registrado");
    expect(status.textContent).toMatch(/0\.00/);
    expect(screen.getByRole("link", { name: "Reimprimir recibo 42" })).toHaveAttribute(
      "href",
      "/cobros/recibo/42",
    );
  });

  it("surfaces the stable over-payment code without stack traces and re-enables", async () => {
    mockDetalle.mockResolvedValue({ ok: true, data: detalle() });
    render(<DetalleFacturaScreen facturaId={12} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Registrar Pago" }));
    const dialog = await screen.findByRole("dialog");

    mockCobro.mockResolvedValue({
      ok: false,
      error: {
        code: "COBRO_EXCEDE_SALDO",
        message: "El cobro supera el saldo pendiente de la factura; ajuste el monto",
      },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar pago factura 12" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("[COBRO_EXCEDE_SALDO]");
    expect(status.textContent).toContain("supera el saldo");
    expect(status.textContent).not.toMatch(/at .*\.ts|Prisma|Error:/);
    expect(
      within(dialog).getByRole("button", { name: "Confirmar pago factura 12" }),
    ).toBeEnabled();
  });

  it("offers Volver back to the collections board", async () => {
    mockDetalle.mockResolvedValue({ ok: true, data: detalle() });
    render(<DetalleFacturaScreen facturaId={12} />);
    await settle();

    expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute(
      "href",
      "/cobros/cxc-board",
    );
  });

  it("surfaces the catalog error when the invoice is missing or not VIGENTE", async () => {
    mockDetalle.mockResolvedValue({
      ok: false,
      error: {
        code: "FACTURA_COBRO_NO_VIGENTE",
        message: "La factura no está vigente; no se puede registrar un cobro",
      },
    });
    render(<DetalleFacturaScreen facturaId={99} />);
    await settle();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("[FACTURA_COBRO_NO_VIGENTE]");
    expect(alert.textContent).not.toMatch(/Prisma|Error:|at /);
  });

  it("navigates a board row to the detail route while the Cobrar modal still works", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();
    // Additive navigation: the detail link sits next to the Cobrar affordance.
    expect(
      screen.getByRole("link", { name: "Ver detalle factura 1" }),
    ).toHaveAttribute("href", "/cobros/factura/1");
    const dialog = await abrirModalTablero(1);
    expect(within(dialog).getByLabelText("Monto del pago factura 1")).toHaveValue(
      "1000.00",
    );
  });
});

/**
 * cobros-bucket-filter (S1/S3/S4/S7): the board serves ONE bucket at a time,
 * selected with a labelled chip group, and the selection rides the URL.
 *
 * Pins: the chips are an `aria-pressed` button group (never `role=tab`) whose
 * counts are the server's tenant-wide figures; a deep link renders the filtered
 * page on the FIRST served page (no shell-side fetch); every refetch path
 * (chip, paging, search, post-cobro) keeps the bucket through the single
 * `consultar` funnel; the chip writes `?vista=` on the CURRENT route (the same
 * island is served at `/cobros`); a bucket view shows ONE section with no
 * page-scoped header count, while TODAS keeps its three sections with the counts
 * qualified as page-scoped.
 */
describe("CxC board — bucket filter (cobros-bucket-filter S1/S3/S4/S7)", () => {
  /** One row per bucket: PENDIENTE / PARCIAL / EN MORA. */
  const TRES = [
    fila({ facturaId: 1 }),
    fila({
      facturaId: 2,
      estadoPago: "PARCIAL",
      cobrosAplicados: "400.00",
      saldoPendiente: "600.00",
    }),
    fila({ facturaId: 3, enMora: true }),
  ];

  it("renders a labelled chip group with aria-pressed and the TENANT-wide counts (S3/S7)", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida(TRES, {
        contadores: { enMora: 7, parcial: 4, pendiente: 9, todas: 20 },
      }),
    });
    render(<CxcBoardScreen />);
    await settle();

    const grupo = screen.getByRole("group", { name: "Filtrar por estado de cobro" });
    // Every bucket is a BUTTON with aria-pressed — never a tab (S7).
    expect(screen.queryByRole("tab")).toBeNull();
    expect(within(grupo).getAllByRole("button")).toHaveLength(4);
    expect(within(grupo).getByRole("button", { name: "Ver solo Todas" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    for (const bucket of ["En mora", "Parciales", "Pendientes"]) {
      expect(
        within(grupo).getByRole("button", { name: `Ver solo ${bucket}` }),
      ).toHaveAttribute("aria-pressed", "false");
    }
    // The chip counts are the server's tenant-wide figures, not the page's rows
    // (the page carries one row per bucket while the chips read 7/4/9/20).
    expect(screen.getByTestId("cxc-chip-contador-TODAS").textContent).toBe("20");
    expect(screen.getByTestId("cxc-chip-contador-EN_MORA").textContent).toBe("7");
    expect(screen.getByTestId("cxc-chip-contador-PARCIAL").textContent).toBe("4");
    expect(screen.getByTestId("cxc-chip-contador-PENDIENTE").textContent).toBe("9");
    // Distinct accessible names keep the SECTION labels uniquely addressable
    // (the existing `getByLabelText("En mora")` queries must not go ambiguous).
    expect(screen.getByLabelText("En mora")).toBeInTheDocument();
    expect(screen.getByLabelText("Pendientes")).toBeInTheDocument();
  });

  it("a deep-linked bucket renders its rows on the FIRST served page, with no shell-side fetch", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 3, enMora: true })]),
    });
    render(<CxcBoardScreen vistaInicial="EN_MORA" />);
    await settle();

    // The island's mount read carries the URL bucket — nothing else fetched.
    expect(mockSaldo).toHaveBeenCalledTimes(1);
    expect(mockSaldo).toHaveBeenCalledWith({ page: 1, vista: "EN_MORA" });
    expect(screen.getByTestId("cxc-fila-3")).toBeInTheDocument();
    // ONE section, and it is the selected bucket (no stacked sections).
    expect(screen.getByLabelText("En mora")).toBeInTheDocument();
    expect(screen.queryByLabelText("Parciales")).toBeNull();
    expect(screen.queryByLabelText("Pendientes")).toBeNull();
    // The chip reflects the served bucket.
    expect(screen.getByRole("button", { name: "Ver solo En mora" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // The bucket view SUPPRESSES the page-scoped header count (S3/A-013).
    expect(screen.queryByText(/en esta página/)).toBeNull();
  });

  it("a chip click refetches page 1 through the single funnel and writes ?vista= on the CURRENT route (S4)", async () => {
    // The SAME island is also served at /cobros (the menu entry): a hardcoded
    // /cobros/cxc-board replace would remount it and drop the active search.
    mockPathname = "/cobros";
    mockBusquedaUrl = "algo=1";
    mockSaldo.mockResolvedValue({ ok: true, data: servida(TRES) });
    render(<CxcBoardScreen />);
    await settle();

    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 2, estadoPago: "PARCIAL", cobrosAplicados: "400.00", saldoPendiente: "600.00" })]),
    });
    fireEvent.click(screen.getByRole("button", { name: "Ver solo Parciales" }));
    await settle();

    // ONE funnel for the refetch: page 1, the current search (none) and the bucket.
    expect(mockSaldo).toHaveBeenLastCalledWith({ page: 1, vista: "PARCIAL" });
    expect(mockReplace).toHaveBeenCalledWith("/cobros?algo=1&vista=PARCIAL");
    expect(screen.getByTestId("cxc-fila-2")).toBeInTheDocument();
    expect(screen.queryByTestId("cxc-fila-1")).toBeNull();
    expect(screen.getByRole("button", { name: "Ver solo Parciales" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("paging keeps the selected bucket", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 3, enMora: true })], {
        total: 60,
        page: 1,
        totalPages: 3,
      }),
    });
    render(<CxcBoardScreen vistaInicial="EN_MORA" />);
    await settle();

    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 30, enMora: true })], {
        total: 60,
        page: 2,
        totalPages: 3,
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
    await settle();

    expect(mockSaldo).toHaveBeenLastCalledWith({ page: 2, vista: "EN_MORA" });
    expect(screen.getByTestId("cxc-fila-30")).toBeInTheDocument();
  });

  it("searching and clearing keep the selected bucket", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida(TRES) });
    render(<CxcBoardScreen vistaInicial="PARCIAL" />);
    await settle();

    const buscador = screen.getByLabelText("Buscar cliente o factura");
    fireEvent.change(buscador, { target: { value: " Ana " } });
    fireEvent.submit(buscador);
    await settle();
    expect(mockSaldo).toHaveBeenLastCalledWith({
      page: 1,
      busqueda: "Ana",
      vista: "PARCIAL",
    });

    fireEvent.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));
    await settle();
    expect(mockSaldo).toHaveBeenLastCalledWith({ page: 1, vista: "PARCIAL" });
  });

  it("after a committed collection the bucket view refetches PAGE 1 (the collected row leaves the bucket)", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 3, enMora: true })], {
        total: 60,
        page: 2,
        totalPages: 3,
      }),
    });
    render(<CxcBoardScreen vistaInicial="EN_MORA" />);
    await settle();

    const dialog = await abrirModalTablero(3);
    mockCobro.mockResolvedValue({
      ok: true,
      data: { pagoId: 500, correlativoRecibo: 42, total: "1000.00", saldoPendiente: "0.00" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar pago factura 3" }));
    await settle();

    // The bucket shrank, so page 2 may no longer exist: page 1, same bucket.
    expect(mockSaldo).toHaveBeenLastCalledWith({ page: 1, vista: "EN_MORA" });
  });

  it("TODAS keeps the three stacked sections, their counts qualified as page-scoped", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida(TRES) });
    render(<CxcBoardScreen />);
    await settle();

    for (const seccion of ["En mora", "Parciales", "Pendientes"]) {
      expect(screen.getByLabelText(seccion)).toBeInTheDocument();
    }
    // Every section header states its count is the PAGE's, so it can never read as
    // the tenant-wide chip number (S3/A-013).
    const cualificados = screen.getAllByText(/\(\d+ en esta página\)/);
    expect(cualificados).toHaveLength(3);
    // The three buckets still partition the page's rows.
    expect(screen.getByTestId("cxc-fila-1")).toBeInTheDocument();
    expect(screen.getByTestId("cxc-fila-2")).toBeInTheDocument();
    expect(screen.getByTestId("cxc-fila-3")).toBeInTheDocument();
  });
});


/**
 * CxC board — tinta y sello identity (odd/tasks/ui-identity-arc.md S4, PR B;
 * design/ui-identity/03-tinta-sello.html). Pins the board-level restyle rules:
 * dotted >=3:1 separators with sticky-header safety, the receipt summary strip,
 * the serif correlativo, outlined state chips with a readable label, accent
 * bucket chips, quiet tabular pagination, the real search copy and the
 * hover/selection distinction.
 */
describe("CxC board — tinta y sello identity (S4, PR B)", () => {
  const TRES = [
    fila({ facturaId: 1, clienteNombre: "Colmado Ana" }),
    fila({
      facturaId: 2,
      estadoPago: "PARCIAL",
      cobrosAplicados: "400.00",
      saldoPendiente: "600.00",
    }),
    fila({ facturaId: 3, enMora: true }),
  ];

  function cssDelTablero(container: HTMLElement): string {
    return [...container.querySelectorAll("style")]
      .map((s) => s.textContent ?? "")
      .join("\n");
  }

  it("dotted separators are derived (>=3:1, no new hex) and the sticky header keeps its own rule under border-separate", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida(TRES) });
    const { container } = render(<CxcBoardScreen />);
    await settle();

    const tabla = container.querySelector("table");
    expect(tabla).not.toBeNull();
    // JD-A-005: a separate borders model keeps a sticky th's bottom rule.
    expect(tabla?.className).toContain("border-separate");
    expect(tabla?.className).not.toContain("border-collapse");

    const th = screen.getAllByRole("columnheader", { name: "Cliente" })[0];
    expect(th.className).toContain("cxc-tabla-th");

    const css = cssDelTablero(container);
    expect(css).toMatch(
      /\.cxc-tabla thead th\s*\{[^}]*position:\s*sticky/,
    );
    expect(css).toMatch(
      /\.cxc-tabla thead th\s*\{[^}]*border-bottom:\s*1px dotted var\(--cxc-punteado-fuerte\)/,
    );
    expect(css).toMatch(
      /\.cxc-tabla tbody td\s*\{[^}]*border-bottom:\s*1px dotted var\(--cxc-punteado\)/,
    );
    expect(css).toContain("color-mix(in srgb, var(--ink-muted) 70%, var(--line))");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}/);
  });

  it("renders the summary as inline typography (owner 2026-12-17, artboard 02)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    const { container } = render(<CxcBoardScreen />);
    await settle();

    const resumen = screen.getByRole("region", { name: "Resumen de cuentas por cobrar" });
    // Density pin (0.71.4): still ONE flex row, not a grid.
    expect(resumen.className).toContain("flex");
    expect(resumen.className).not.toContain("grid-cols");
    // Hero figure (total pendiente) is 34px; the other two 26px; all tabular,
    // nowrap (owner 2026-12-13 fix) — no wrapped money at 1093px.
    expect(screen.getByTestId("cxc-kpi-total-pendiente").className).toContain("text-[34px]");
    expect(screen.getByTestId("cxc-kpi-facturas-pendientes").className).toContain("text-[26px]");
    for (const id of [
      "cxc-kpi-total-pendiente",
      "cxc-kpi-facturas-pendientes",
      "cxc-kpi-en-mora",
    ]) {
      const valor = screen.getByTestId(id);
      expect(valor.className).toContain("tabular-nums");
      expect(valor.className).toContain("whitespace-nowrap");
      // Tipografía pura: dotted left separators, no cards.
      expect(valor.parentElement?.className).toContain("border-dotted");
    }
    // The mora datum keeps its danger tone; the other two stay neutral.
    expect(screen.getByTestId("cxc-kpi-en-mora").className).toContain("text-danger");
    expect(screen.getByTestId("cxc-kpi-total-pendiente").className).not.toContain("text-danger");

    const css = cssDelTablero(container);
    // The card CSS and the receipt perforation motif are both gone.
    expect(css).not.toContain("cxc-recibo-cifra");
    expect(css).not.toMatch(/cxc-recibo::after/);
  });

  it("sets the invoice correlativo in the serif token without adding a new navigation path", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    render(<CxcBoardScreen />);
    await settle();

    const correlativo = screen.getByTestId("cxc-correlativo-1");
    expect(correlativo.textContent).toContain("Factura #1");
    expect(correlativo.className).toContain("font-serif");
    // The existing detail link stays the affordance; the correlativo itself adds no link.
    expect(correlativo.closest("a")).toBeNull();
    expect(screen.getByRole("link", { name: "Ver detalle factura 1" })).toHaveAttribute(
      "href",
      "/cobros/factura/1",
    );
  });

  it("renders each state as an outlined ink chip with a dot and a readable text label", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida(TRES) });
    const { container } = render(<CxcBoardScreen />);
    await settle();

    const mora = screen.getByTestId("cxc-estado-3");
    expect(mora.textContent).toBe("En mora");
    expect(mora.className).toContain("cxc-chip");
    expect(mora.querySelector(".cxc-punto-mora")).toHaveAttribute("aria-hidden", "true");

    const parcial = screen.getByTestId("cxc-estado-2");
    expect(parcial.textContent).toBe("Parcial");
    expect(parcial.querySelector(".cxc-punto-parcial")).toHaveAttribute("aria-hidden", "true");

    const pendiente = screen.getByTestId("cxc-estado-1");
    expect(pendiente.textContent).toBe("Pendiente");
    expect(pendiente.querySelector(".cxc-punto-pendiente")).toHaveAttribute("aria-hidden", "true");

    const css = cssDelTablero(container);
    expect(css).toMatch(
      /\.cxc-chip\s*\{[^}]*border:\s*1px solid color-mix\(in srgb, var\(--ink\) 55%, var\(--surface\)\)/,
    );
    // The board's real states only: no invented artboard states rendered as labels.
    expect(container.textContent).not.toContain("Al día");
    expect(container.textContent).not.toContain("Por vencer");
  });

  it("styles the bucket chips with an accent-derived active state and keeps aria-pressed", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida(TRES) });
    const { container } = render(<CxcBoardScreen />);
    await settle();

    const grupo = screen.getByRole("group", { name: "Filtrar por estado de cobro" });
    const activa = within(grupo).getByRole("button", { name: "Ver solo Todas" });
    expect(activa).toHaveAttribute("aria-pressed", "true");
    expect(activa.className).toContain("cxc-chip-filtro");
    const inactiva = within(grupo).getByRole("button", { name: "Ver solo En mora" });
    expect(inactiva).toHaveAttribute("aria-pressed", "false");
    expect(inactiva.className).toContain("cxc-chip-filtro");

    const css = cssDelTablero(container);
    expect(css).toMatch(
      /\.cxc-chip-filtro\[aria-pressed="true"\]\s*\{[^}]*border-color:\s*var\(--accent\)[^}]*box-shadow:\s*inset 0 0 0 1px var\(--accent\)/s,
    );
    expect(css).toMatch(
      /\.cxc-chip-filtro:hover:not\(\[aria-pressed="true"\]\)\s*\{[^}]*background:\s*var\(--surface-muted\)/s,
    );
  });

  it("keeps pagination quiet with tabular numerals and unchanged page math", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 1 })], { total: 70, page: 1, totalPages: 3 }),
    });
    render(<CxcBoardScreen />);
    await settle();

    const nav = screen.getByRole("navigation", { name: "Paginación tablero" });
    expect(nav.className).toContain("cxc-paginacion");
    const pagina = screen.getByText("Página 1 de 3");
    expect(pagina.className).toContain("tabular-nums");
    // Production paging stays the server's 25/page (the artboard's 8 was illustrative).
    expect(mockSaldo).toHaveBeenCalledWith({ page: 1, vista: "TODAS" });
  });

  it("keeps the search copy matched to the real name-or-invoice search (JD-A-007: never promises RNC)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    const { container } = render(<CxcBoardScreen />);
    await settle();

    expect(screen.getByLabelText("Buscar cliente o factura")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("Nombre del cliente o # de factura"),
    ).toBeInTheDocument();
    expect(container.textContent ?? "").not.toMatch(/RNC/i);
  });

  it("keeps row hover visually distinct from the selected state (JD-B-009)", async () => {
    mockSaldo.mockResolvedValue({ ok: true, data: servida([fila({ facturaId: 1 })]) });
    const { container } = render(<CxcBoardScreen />);
    await settle();

    const css = cssDelTablero(container);
    expect(css).toMatch(
      /\.cxc-tabla tbody tr:hover\s*\{[^}]*background-color:\s*var\(--surface-muted\)/s,
    );
    expect(css).toMatch(
      /\.cxc-tabla tbody tr\[aria-current="true"\]\s*\{[^}]*background-color:\s*color-mix\(in srgb, var\(--accent\) 8%, var\(--surface\)\)/s,
    );
    expect(css).toContain("inset 3px 0 0 var(--accent)");
  });

  it("removes middle-dot joins from the board strings (identity sweep)", async () => {
    mockSaldo.mockResolvedValue({
      ok: true,
      data: servida([fila({ facturaId: 1 })], {
        proximas: [proxima({ facturaId: 21 })],
      }),
    });
    const { container } = render(<CxcBoardScreen />);
    await settle();

    expect(container.querySelector("main")?.textContent ?? "").not.toContain("·");
  });
});

/**
 * Cobros sub-screens — tinta y sello identity (odd/tasks/ui-identity-arc.md S4,
 * T4 PR #3; design/ui-identity/03-tinta-sello.html). Aligns the sub-screens
 * under /cobros with the already-restyled board:
 *   • state chips pair a COLOR DOT with a readable text label (the broken
 *     `bg-success-bg text-ink` pill pair is gone; PAGADA uses the success dot);
 *   • middle-dot joins become structural separations;
 *   • the invoice detail carries the serif document h1 with its correlativo as
 *     a separate element;
 *   • the receipt's non-fiscal notice drops the uppercase eyebrow and its
 *     header rule matches the family's dotted tone.
 */
describe("Cobros sub-screens — tinta y sello identity (S4, PR #3)", () => {
  const RECIBO = {
    ok: true as const,
    data: {
      correlativoRecibo: 42,
      tipo: "COBRO" as const,
      estado: "APLICADO",
      monto: "1500.00",
      metodoPago: "EFECTIVO",
      fecha: "2026-02-01T10:00:00.000Z",
      autorizadoPor: null,
      facturaId: 77,
      facturaNcf: "B0100000077",
      clienteNombre: "Ferretería del Valle",
      usuarioNombre: "Ana",
      empresaNombre: "Abarrotes SS",
    },
  };

  it("estado de cuenta: each state is an outlined chip pairing a color dot with its label", async () => {
    mockEstado.mockResolvedValue({
      ok: true,
      data: [
        fila({ facturaId: 1 }),
        fila({
          facturaId: 2,
          estadoPago: "PARCIAL",
          cobrosAplicados: "400.00",
          saldoPendiente: "600.00",
        }),
        fila({
          facturaId: 3,
          estadoPago: "PAGADA",
          cobrosAplicados: "1000.00",
          saldoPendiente: "0.00",
        }),
      ],
    });
    const { container } = render(<EstadoDeCuentaScreen clienteId={10} />);
    await settle();

    const pagada = screen.getByTestId("estado-cuenta-estado-3");
    expect(pagada.textContent).toBe("Pagada");
    expect(pagada.className).toContain("rounded-md");
    expect(pagada.className).toContain("border-ink/55");
    expect(pagada.className).toContain("text-ink");
    expect(pagada.querySelector('[aria-hidden="true"]')?.className).toContain(
      "bg-success-fg",
    );
    // The broken pair is gone: nothing paints ink text on the success surface.
    expect(container.querySelector('[class*="bg-success-bg"]')).toBeNull();

    const parcial = screen.getByTestId("estado-cuenta-estado-2");
    expect(parcial.textContent).toBe("Parcial");
    expect(parcial.querySelector('[aria-hidden="true"]')?.className).toContain("bg-link");

    const pendiente = screen.getByTestId("estado-cuenta-estado-1");
    expect(pendiente.textContent).toBe("Pendiente");
    expect(pendiente.querySelector('[aria-hidden="true"]')?.className).toContain(
      "bg-ink-muted",
    );
  });

  it("estado de cuenta: an overdue invoice shows the mora chip with the danger dot", async () => {
    mockEstado.mockResolvedValue({
      ok: true,
      data: [fila({ facturaId: 1, enMora: true })],
    });
    render(<EstadoDeCuentaScreen clienteId={10} />);
    await settle();

    const mora = screen.getByTestId("estado-cuenta-estado-1");
    expect(mora.textContent).toBe("En mora");
    expect(mora.querySelector('[aria-hidden="true"]')?.className).toContain("bg-danger");
    expect(mora.className).toContain("border-ink/55");
  });

  it("estado de cuenta: serif document h1, client as a structural sibling and no middle dots", async () => {
    mockEstado.mockResolvedValue({
      ok: true,
      data: [
        fila({ facturaId: 1 }),
        fila({
          facturaId: 3,
          estadoPago: "PAGADA",
          cobrosAplicados: "1000.00",
          saldoPendiente: "0.00",
        }),
      ],
    });
    const { container } = render(<EstadoDeCuentaScreen clienteId={10} />);
    await settle();

    const titulo = screen.getByRole("heading", { level: 1, name: "Estado de cuenta" });
    expect(titulo.className).toContain("font-serif");
    const cliente = screen.getByTestId("estado-cuenta-cliente");
    expect(cliente.textContent).toBe("Cliente #10");
    expect(cliente.className).toContain("border-l");
    expect(container.textContent ?? "").not.toContain("·");
  });

  it("estado de cuenta: a settled row keeps its actions hidden while a pending one stays collectable", async () => {
    mockEstado.mockResolvedValue({
      ok: true,
      data: [
        fila({ facturaId: 1 }),
        fila({
          facturaId: 3,
          estadoPago: "PAGADA",
          cobrosAplicados: "1000.00",
          saldoPendiente: "0.00",
        }),
      ],
    });
    render(<EstadoDeCuentaScreen clienteId={10} />);
    await settle();

    const pendiente = screen.getByTestId("estado-cuenta-fila-1");
    expect(within(pendiente).getByRole("button", { name: "Cobrar factura 1" })).toBeInTheDocument();
    const pagada = screen.getByTestId("estado-cuenta-fila-3");
    expect(within(pagada).queryByRole("button")).toBeNull();
  });

  it("detalle de factura: serif document h1, separate serif correlativo and the mora chip with a danger dot", async () => {
    mockDetalle.mockResolvedValue({ ok: true, data: detalle() });
    const { container } = render(<DetalleFacturaScreen facturaId={12} />);
    await settle();

    const titulo = screen.getByRole("heading", { level: 1, name: "Detalle de factura" });
    expect(titulo.className).toContain("font-serif");
    expect(titulo.className).toContain("text-2xl");

    const correlativo = screen.getByTestId("detalle-factura-correlativo");
    expect(correlativo.textContent).toBe("FAC-001218");
    expect(correlativo.className).toContain("font-serif");
    expect(correlativo.className).toContain("tabular-nums");

    const chip = screen.getByTestId("detalle-estado-mora");
    expect(chip.textContent).toBe("En mora");
    expect(chip.className).toContain("border-ink/55");
    expect(chip.querySelector('[aria-hidden="true"]')?.className).toContain("bg-danger");
    expect(container.textContent ?? "").not.toContain("·");
  });

  it("detalle de factura: keeps the derived money in tabular figures", async () => {
    mockDetalle.mockResolvedValue({ ok: true, data: detalle() });
    render(<DetalleFacturaScreen facturaId={12} />);
    await settle();

    expect(screen.getByTestId("detalle-saldo").className).toContain("tabular-nums");
    expect(screen.getByTestId("detalle-saldo-pendiente").textContent).toMatch(/82,500\.00/);
  });

  it("recibo: sentence-case non-fiscal notice, dotted header rule and no middle-dot join", async () => {
    mockRecibo.mockResolvedValue(RECIBO);
    const { container } = render(<ReciboReprintScreen correlativo={42} />);
    await settle();

    const recibo = screen.getByTestId("recibo-reprint");
    const aviso = within(recibo).getByText(/Documento no fiscal/);
    expect(aviso.className).not.toContain("uppercase");
    const cabecera = recibo.querySelector("header");
    expect(cabecera?.className).toContain("border-dotted");
    expect(cabecera?.className).not.toContain("border-dashed");
    expect(recibo.textContent ?? "").not.toContain("·");
    // The dotted tone is the family's derived separator (never a new hex).
    const css = [...container.querySelectorAll("style")]
      .map((s) => s.textContent ?? "")
      .join("\n");
    expect(css).toMatch(
      /\.recibo-regla-cabecera\s*\{[^}]*border-bottom:\s*1px dotted color-mix\(in srgb, var\(--ink-muted\) 70%, var\(--line\)\)/,
    );
    // Print isolation stays untouched by the restyle.
    expect(recibo.className).toContain("recibo-print-doc");
  });
});
