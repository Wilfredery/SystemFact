/**
 * @jest-environment jsdom
 *
 * Confirm/cancel POS controls (spec R-V14 modified slice, fase-5c task 4.4).
 * Same boundary-mock convention as venta-ui.spec.tsx: the `"use server"`
 * actions are replaced by jest.fn() so the screen is tested against the HTTP
 * DTO contract (stable codes + NCF payload), never a database.
 *
 * Pins: the confirm control EXISTS for BORRADOR drafts (the 5b "no confirm"
 * invariant is superseded by R-V14), is single-shot (disabled on first click,
 * the action called once per row even on double-click), surfaces the five
 * confirm error codes and the NCF_UMBRAL_90 warning, renders CONFIRMADA rows
 * with their NCF plus a cancel (608 void) control, and still renders NO
 * payment affordance (Fase 6 scope).
 */

import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PosScreen } from "../PosScreen";
import { ESTADO_VENTA } from "../../domain/venta";
import {
  cancelarVentaAction,
  confirmarVentaAction,
  listarVentasAction,
} from "@/modules/venta/http/actions";
import { listarProductosAction } from "@/modules/producto/http/actions";
import { listarClientesAction } from "@/modules/cliente/http/actions";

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
}));

// Board 02 (S5): the receipt route after confirm goes through Next's router.
const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));

const mockConfirmar = jest.mocked(confirmarVentaAction);
const mockCancelar = jest.mocked(cancelarVentaAction);
const mockListar = jest.mocked(listarVentasAction);
const mockProductos = jest.mocked(listarProductosAction);
const mockClientes = jest.mocked(listarClientesAction);

type ListItem = {
  id: number;
  fecha: string;
  estado: string;
  total: string;
  descuento: string;
  clienteNombre: string;
  clienteCredito: { esConsumidorFinal: boolean; tipoCliente: string };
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
  clienteCredito: { esConsumidorFinal: true, tipoCliente: "CONTADO" },
  usuarioNombre: "Ana",
  ncf: null,
  facturaId: null,
};

const CONFIRMADA_4: ListItem = {
  ...BORRADOR_3,
  id: 4,
  estado: ESTADO_VENTA.CONFIRMADA,
  ncf: "B0200000101",
};

function exitoConfirmar(ncfWarning?: "NCF_UMBRAL_90") {
  return {
    ok: true as const,
    data: {
      id: 3,
      estado: ESTADO_VENTA.CONFIRMADA,
      facturaId: 77,
      ncf: "B0200000101",
      tipoNcf: "B02",
      correlativoInterno: "FAC-000001",
      total: "118.00",
      credito: { forma: "CONTADO" } as const,
      ncfWarning: ncfWarning ?? null,
    },
  };
}

async function expandirBorradores(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: /Mis borradores/ }));
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderPos(items: ListItem[], esAdmin = false) {
  mockListar.mockResolvedValue(lista(items));
  mockClientes.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1 } });
  mockProductos.mockResolvedValue({ ok: true as const, data: { items: [], total: 0, page: 1 } });
  const result = render(<PosScreen esAdmin={esAdmin} />);
  await settle();
  return result;
}

describe("POS confirm control (R-V14 5c slice)", () => {
  beforeEach(() => {
    mockConfirmar.mockReset();
    mockCancelar.mockReset();
  });

  afterEach(cleanup);

  it("renders a single-shot confirm control for a BORRADOR draft and calls the action once", async () => {
    await renderPos([BORRADOR_3]);
      await expandirBorradores();
    // venta-cambio D5: confirm opens the per-draft capture dialog first; the
    // empty input confirms exactly as before (payload { id } only).
    const confirm = await screen.findByRole("button", { name: "Confirmar borrador 3" });
    fireEvent.click(confirm);

    // Controllable pending promise: the dialog's submit must disable on FIRST
    // click (single-flight guard, R-V15).
    let resolver: ((v: ReturnType<typeof exitoConfirmar>) => void) | null = null;
    mockConfirmar.mockImplementation(
      () => new Promise((resolve) => { resolver = resolve; }),
    );

    const enviar = await screen.findByRole("button", { name: "Confirmar venta" });
    fireEvent.click(enviar);
    expect(enviar).toBeDisabled();
    // Second click while in-flight must NOT fire a second consume (single-shot).
    fireEvent.click(enviar);
    expect(mockConfirmar).toHaveBeenCalledTimes(1);
    expect(mockConfirmar).toHaveBeenCalledWith({ id: 3 });

    resolver!(exitoConfirmar());
    await settle();
    await waitFor(() => expect(screen.getByText(/B0200000101/)).toBeInTheDocument());
  });

  // Board 02 (S5): a confirmed sale's receipt is the next stop — the confirm
  // result carries `facturaId` (confirmar-venta result type), so the screen
  // routes to the receipt view instead of dead-ending in the drafts list.
  it("routes to the emitted invoice receipt after a successful confirm", async () => {
    mockConfirmar.mockResolvedValue(exitoConfirmar());
    await renderPos([BORRADOR_3]);
      await expandirBorradores();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/venta/factura/77"));
  });

  // S5 remediation (JD-A): only a cash confirm without NCF warning routes to
  // the receipt; a CREDITO confirm stays so the due-date verdict is readable.
  it("does NOT route for a CREDITO confirm — the verdict stays on screen", async () => {
    mockConfirmar.mockResolvedValue({
      ...exitoConfirmar(),
      data: {
        ...exitoConfirmar().data,
        credito: { forma: "CREDITO", fechaVencimiento: "2026-03-16", fechaEmision: "2026-03-01T15:00:00.000Z" },
      },
    });
    await renderPos([BORRADOR_3]);
    await expandirBorradores();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    // S2: the due date is SERVER-computed and printed as a plain string.
    const strip = await screen.findByText(/Vencimiento:/);
    expect(strip.textContent).toContain("2026-03-16");
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("does NOT route when the confirm carries the NCF_UMBRAL_90 warning", async () => {
    mockConfirmar.mockResolvedValue(exitoConfirmar("NCF_UMBRAL_90"));
    await renderPos([BORRADOR_3]);
    await expandirBorradores();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    expect(await screen.findByText(/NCF_UMBRAL_90/)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("surfaces a stable confirm error code without stack traces and keeps the draft", async () => {
    await renderPos([BORRADOR_3]);
      await expandirBorradores();
    mockConfirmar.mockResolvedValue({
      ok: false,
      error: { code: "NCF_AGOTADA", message: "El rango de secuencias NCF está agotado; no se puede confirmar la venta" },
    });

    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("[NCF_AGOTADA]");
    expect(status.textContent).toContain("agotado");
    // No stack traces / Prisma internals on the surface.
    expect(status.textContent).not.toMatch(/at .*\.ts|Prisma|Error:/);
    // The control is clickable again (the server revalidated; nothing burned).
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirmar borrador 3" })).toBeEnabled(),
    );
  });

  it("shows the NCF_UMBRAL_90 warning banner alongside the success", async () => {
    await renderPos([BORRADOR_3]);
      await expandirBorradores();
    mockConfirmar.mockResolvedValue(exitoConfirmar("NCF_UMBRAL_90"));

    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));

    const banner = await screen.findByRole("alert", { name: /rango NCF/i });
    expect(banner.textContent).toContain("90%");
    expect(banner.textContent).toContain("NCF_UMBRAL_90");
    // The success status still carries the invoice NCF (warning never blocks).
    await waitFor(() => expect(screen.getByText(/B0200000101/)).toBeInTheDocument());
  });

  it("renders CONFIRMADA rows with their NCF and an admin-only void control routed through the reason Dialog", async () => {
    await renderPos([CONFIRMADA_4], true);
      await expandirBorradores();
    // CONFIRMADA rows are not editable draft rows anymore: no draft controls.
    expect(screen.queryByRole("button", { name: "Editar borrador 4" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirmar borrador 4" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancelar borrador 4" })).toBeNull();

    const row = await screen.findByTestId("venta-fila-4");
    expect(row.textContent).toContain("Confirmada");
    expect(row.textContent).toContain("B0200000101");

    mockCancelar.mockResolvedValue({ ok: true, data: { id: 4, estado: ESTADO_VENTA.CANCELADA } });
    fireEvent.click(screen.getByRole("button", { name: "Anular venta 4" }));

    // R-V24: the control opens the mandatory-reason Dialog; nothing is voided yet.
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Anular venta #4");
    expect(dialog.textContent).toContain("Formato 608");
    expect(mockCancelar).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText("Motivo de la anulación"), {
      target: { value: "  Customer rejected  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Anular venta" }));
    await waitFor(() =>
      expect(mockCancelar).toHaveBeenCalledWith({ id: 4, motivo: "Customer rejected" }),
    );
    await settle();
  });

  it("the void-sale control is single-shot: disabled on FIRST click and one action call despite a second click (R-V16 concurrency)", async () => {
    await renderPos([CONFIRMADA_4], true);
      await expandirBorradores();
    await screen.findByTestId("venta-fila-4");
    fireEvent.click(screen.getByRole("button", { name: "Anular venta 4" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Motivo de la anulación"), {
      target: { value: "Customer rejected" },
    });
    const voidButton = within(dialog).getByRole("button", { name: "Anular venta" });

    // Controllable pending promise: the button must disable on FIRST click.
    let resolver: ((v: { ok: true; data: { id: number; estado: string } }) => void) | null = null;
    mockCancelar.mockImplementation(
      () => new Promise((resolve) => { resolver = resolve; }),
    );

    fireEvent.click(voidButton);
    expect(voidButton).toBeDisabled();
    // Second click while in-flight must NOT fire a second cancel (single-shot).
    fireEvent.click(voidButton);
    expect(mockCancelar).toHaveBeenCalledTimes(1);
    expect(mockCancelar).toHaveBeenCalledWith({ id: 4, motivo: "Customer rejected" });

    resolver!({ ok: true, data: { id: 4, estado: ESTADO_VENTA.CANCELADA } });
    await settle();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("the void-sale dialog button is destructive (solid red), never the green primary (button-color-semantics S4)", async () => {
    await renderPos([CONFIRMADA_4], true);
    await expandirBorradores();
    await screen.findByTestId("venta-fila-4");
    fireEvent.click(screen.getByRole("button", { name: "Anular venta 4" }));
    const dialog = await screen.findByRole("dialog");
    const voidButton = within(dialog).getByRole("button", { name: "Anular venta" });
    expect(voidButton).toHaveClass("bg-danger", "text-danger-fg");
    expect(voidButton).not.toHaveClass("bg-accent");
  });

  it("never renders payment controls (Fase 6 boundary holds)", async () => {
    await renderPos([BORRADOR_3, CONFIRMADA_4]);
      await expandirBorradores();
    expect(screen.queryByRole("button", { name: /cobrar|pay|payment/i })).toBeNull();
  });

  // F2 slice B task 2.9 (D6, R-V20): each cataloged credit-gate code renders its
  // DISTINCT Card+Badge surface (distinct heading + fixed copy + the server
  // message in the muted slot — never raw-code-only copy).
  it.each([
    ["CLIENTE_EN_MORA", "Cliente con facturas vencidas", "Las ventas a crédito se bloquean mientras el cliente mantenga facturas vencidas."],
    ["LIMITE_CREDITO_EXCEDIDO", "Límite de crédito excedido", "Esta venta excedería el límite de crédito autorizado del cliente."],
    ["CREDITO_NO_HABILITADO", "Crédito no habilitado para este cliente", "Vende al contado: selecciona un cliente sin crédito o mantén Consumidor Final, que no tiene bloqueo."],
    // S2b: the restricted verdict for a caller outside ROLES_COBROS — ONE neutral
    // surface, no specific copy and no raw code on screen.
    ["CREDITO_RECHAZADO", "Venta a crédito no autorizada", "Tu usuario no puede confirmar ventas a crédito. Solicita a un administrador que confirme esta venta."],
  ])("renders the distinct rejection surface for %s", async (code, titulo, texto) => {
    await renderPos([BORRADOR_3]);
      await expandirBorradores();
    mockConfirmar.mockResolvedValue({
      ok: false,
      error: { code: code as string, message: `server message for ${code}` },
    } as never);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    const status = await screen.findByRole("status");
    expect(within(status).queryByText(`[${code as string}]`)).toBeNull(); // never raw-code-only copy
    expect(within(status).getByText(titulo)).toBeInTheDocument();
    expect(within(status).getByText(texto)).toBeInTheDocument();
    expect(within(status).getByText(`server message for ${code}`)).toBeInTheDocument();
    // The sale stays BORRADOR: the row is re-listed, no artifact emitted.
    expect(mockListar).toHaveBeenCalled();
  });

  it("falls back to the generic [CODE] banner for a non-cataloged code", async () => {
    await renderPos([BORRADOR_3]);
      await expandirBorradores();
    mockConfirmar.mockResolvedValue({
      ok: false,
      error: { code: "NCF_AGOTADA", message: "El rango de secuencias NCF está agotado" },
    } as never);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    const status = await screen.findByRole("status");
    expect(within(status).getByText("[NCF_AGOTADA]")).toBeInTheDocument();
  });
});

// venta-cambio-monto-recibido D5 (JD-approved): the tendered capture lives in
// the per-draft confirm dialog — scoped, validated, and never leaked across
// drafts or into the draft-save payload.
describe("POS confirm capture dialog (venta-cambio D5)", () => {
  beforeEach(() => {
    mockConfirmar.mockReset();
    mockCancelar.mockReset();
  });

  afterEach(cleanup);

  it("sends montoRecibido only when a valid amount was typed in THIS dialog", async () => {
    mockConfirmar.mockResolvedValue(exitoConfirmar());
    await renderPos([BORRADOR_3]);
    await expandirBorradores();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    const input = await within(await screen.findByRole("dialog")).findByLabelText("Monto recibido");
    fireEvent.change(input, { target: { value: "200.00" } });
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    await waitFor(() => expect(mockConfirmar).toHaveBeenCalledTimes(1));
    expect(mockConfirmar).toHaveBeenCalledWith({ id: 3, montoRecibido: "200.00" });
  });

  it("omits the field when the dialog input is left empty (confirm as today)", async () => {
    mockConfirmar.mockResolvedValue(exitoConfirmar());
    await renderPos([BORRADOR_3]);
    await expandirBorradores();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    await waitFor(() => expect(mockConfirmar).toHaveBeenCalledTimes(1));
    expect(mockConfirmar).toHaveBeenCalledWith({ id: 3 });
  });

  it("below-total and unparseable inputs show the inline error and make NO call", async () => {
    mockConfirmar.mockResolvedValue(exitoConfirmar());
    await renderPos([BORRADOR_3]);
    await expandirBorradores();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    const input = await within(await screen.findByRole("dialog")).findByLabelText("Monto recibido");

    fireEvent.change(input, { target: { value: "50.00" } });
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no cubre el total/i,
    );

    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Monto inválido/i);

    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/mayor que cero/i);

    expect(mockConfirmar).not.toHaveBeenCalled();
  });

  it("shows no capture input for a CREDITO draft (never sends it blindly)", async () => {
    mockConfirmar.mockResolvedValue(exitoConfirmar());
    const credito: ListItem = {
      ...BORRADOR_3,
      id: 5,
      clienteCredito: { esConsumidorFinal: false, tipoCliente: "CREDITO" },
    };
    await renderPos([credito]);
    await expandirBorradores();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 5" }));
    expect(await screen.findByRole("button", { name: "Confirmar venta" })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).queryByLabelText("Monto recibido")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    await waitFor(() => expect(mockConfirmar).toHaveBeenCalledTimes(1));
    expect(mockConfirmar).toHaveBeenCalledWith({ id: 5 });
  });

  it("never leaks a typed amount into the NEXT draft's confirm (cross-draft, JD-A-001)", async () => {
    mockConfirmar.mockResolvedValue(exitoConfirmar());
    const borradorB: ListItem = { ...BORRADOR_3, id: 9, total: "96.00" };
    await renderPos([BORRADOR_3, borradorB]);
    await expandirBorradores();

    // Type an amount in draft 3's dialog, then cancel it.
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 3" }));
    fireEvent.change(await within(await screen.findByRole("dialog")).findByLabelText("Monto recibido"), {
      target: { value: "200.00" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Volver" }));

    // Confirm draft 9: the dialog opens EMPTY — no residual amount is sent.
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar borrador 9" }));
    const inputB = await within(await screen.findByRole("dialog")).findByLabelText("Monto recibido");
    expect((inputB as HTMLInputElement).value).toBe("");
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar venta" }));
    await waitFor(() => expect(mockConfirmar).toHaveBeenCalledTimes(1));
    expect(mockConfirmar).toHaveBeenCalledWith({ id: 9 });
  });
});
