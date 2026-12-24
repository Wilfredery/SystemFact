/**
 * @jest-environment jsdom
 */
/**
 * RTL — "Revocar enlace público" control on the authenticated invoice screen
 * (factura-pdf-qr T7, S7). The action module is mocked at the HTTP boundary; the
 * server (not this component) decides who is an admin, so the control renders
 * ONLY when `consultarEstadoEnlaceFacturaAction` reports `esAdmin: true`.
 */

import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { RevocarEnlaceButton } from "@/modules/venta/ui/RevocarEnlaceButton";
import {
  consultarEstadoEnlaceFacturaAction,
  revocarEnlaceFacturaAction,
} from "@/modules/venta/http/actions.enlace";

jest.mock("@/modules/venta/http/actions.enlace", () => ({
  consultarEstadoEnlaceFacturaAction: jest.fn(),
  revocarEnlaceFacturaAction: jest.fn(),
}));

const mockEstado = jest.mocked(consultarEstadoEnlaceFacturaAction);
const mockRevocar = jest.mocked(revocarEnlaceFacturaAction);

afterEach(() => {
  cleanup();
  jest.resetAllMocks();
});

async function montar(estado: { esAdmin: boolean; revocado: boolean }) {
  mockEstado.mockResolvedValue({ ok: true, data: estado });
  await act(async () => {
    render(<RevocarEnlaceButton facturaId={77} />);
  });
}

describe("RevocarEnlaceButton", () => {
  it("asks the server for the state of THIS invoice", async () => {
    await montar({ esAdmin: true, revocado: false });
    expect(mockEstado).toHaveBeenCalledWith({ facturaId: 77 });
  });

  it("renders nothing for a non-admin", async () => {
    await montar({ esAdmin: false, revocado: false });
    expect(screen.queryByRole("button", { name: "Revocar enlace público" })).toBeNull();
    expect(screen.queryByText("Enlace público revocado")).toBeNull();
  });

  it("renders nothing when the state query fails (fail closed)", async () => {
    mockEstado.mockResolvedValue({
      ok: false,
      error: { code: "NO_AUTORIZADO", message: "No" },
    });
    await act(async () => {
      render(<RevocarEnlaceButton facturaId={77} />);
    });
    expect(screen.queryByRole("button", { name: "Revocar enlace público" })).toBeNull();
  });

  it("renders nothing when the state query rejects", async () => {
    mockEstado.mockRejectedValue(new Error("network"));
    await act(async () => {
      render(<RevocarEnlaceButton facturaId={77} />);
    });
    expect(screen.queryByRole("button", { name: "Revocar enlace público" })).toBeNull();
  });

  it("admin: shows the button inside a screen-only (no-print) wrapper, no action fired yet", async () => {
    await montar({ esAdmin: true, revocado: false });
    const boton = screen.getByRole("button", { name: "Revocar enlace público" });
    expect(boton).toBeEnabled();
    expect(boton.closest(".no-print")).not.toBeNull();
    expect(mockRevocar).not.toHaveBeenCalled();
  });

  it("the first click only opens the confirm step; Volver closes it without revoking", async () => {
    await montar({ esAdmin: true, revocado: false });
    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(mockRevocar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Volver" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mockRevocar).not.toHaveBeenCalled();
  });

  it("confirming revokes, shows 'Enlace público revocado' and disables the button", async () => {
    mockRevocar.mockResolvedValue({ ok: true, data: { facturaId: 77, yaRevocado: false } });
    await montar({ esAdmin: true, revocado: false });

    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));
    await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sí, revocar" }));
    });

    expect(mockRevocar).toHaveBeenCalledTimes(1);
    expect(mockRevocar).toHaveBeenCalledWith({ facturaId: 77 });
    const aviso = await screen.findByRole("status");
    expect(aviso).toHaveTextContent(
      "Enlace público revocado. El QR de esta factura ya no descarga el PDF.",
    );
    expect(aviso.className).toContain("bg-success-bg");
    expect(aviso.className).toContain("text-success-fg");
    expect(aviso.className).not.toContain("text-xs");
    expect(aviso.closest(".no-print")).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Revocar enlace público" })).toBeDisabled();
  });

  it("an already-revoked invoice loads in the revoked state (button disabled, no dialog)", async () => {
    await montar({ esAdmin: true, revocado: true });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Enlace público revocado. El QR de esta factura ya no descarga el PDF.",
    );
    expect(screen.getByRole("button", { name: "Revocar enlace público" })).toBeDisabled();
    expect(mockRevocar).not.toHaveBeenCalled();
  });

  it("a typed refusal keeps the button enabled and shows the message in an alert", async () => {
    mockRevocar.mockResolvedValue({
      ok: false,
      error: { code: "FACTURA_NO_ENCONTRADA", message: "Factura no encontrada" },
    });
    await montar({ esAdmin: true, revocado: false });

    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));
    await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sí, revocar" }));
    });

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("Factura no encontrada");
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("button", { name: "Revocar enlace público" })).toBeEnabled();
  });

  it("a transport rejection lands in the generic error state (no provider text)", async () => {
    mockRevocar.mockRejectedValue(new Error("PrismaClientKnownRequestError P2002"));
    await montar({ esAdmin: true, revocado: false });

    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));
    await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sí, revocar" }));
    });

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("No se pudo revocar el enlace público");
    expect(alerta.textContent).not.toMatch(/Prisma|P2002/);
    expect(screen.getByRole("button", { name: "Revocar enlace público" })).toBeEnabled();
  });

  it("double-click on the confirm button sends ONE request (disabled while sending)", async () => {
    let resolver: (v: Awaited<ReturnType<typeof revocarEnlaceFacturaAction>>) => void = () => {};
    mockRevocar.mockReturnValue(new Promise((r) => { resolver = r; }));
    await montar({ esAdmin: true, revocado: false });

    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));
    await screen.findByRole("dialog");
    const confirmar = screen.getByRole("button", { name: "Sí, revocar" });
    await act(async () => {
      fireEvent.click(confirmar);
      fireEvent.click(confirmar);
    });
    expect(mockRevocar).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver({ ok: true, data: { facturaId: 77, yaRevocado: false } });
    });
  });

  it("keeps the status live region mounted and empty until revoked, then fills the SAME node", async () => {
    mockRevocar.mockResolvedValue({ ok: true, data: { facturaId: 77, yaRevocado: false } });
    await montar({ esAdmin: true, revocado: false });

    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    expect(region.closest(".no-print")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));
    await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sí, revocar" }));
    });

    expect(await screen.findByRole("status")).toBe(region);
    expect(region).toHaveTextContent(
      "Enlace público revocado. El QR de esta factura ya no descarga el PDF.",
    );
    expect(region.className).toContain("bg-success-bg");
  });

  it("the empty status region draws no green box before revoking", async () => {
    await montar({ esAdmin: true, revocado: false });
    const region = screen.getByRole("status");
    expect(region.className).not.toContain("bg-success-bg");
  });

  it("the dialog is named by its visible title (aria-labelledby), not a duplicated aria-label", async () => {
    await montar({ esAdmin: true, revocado: false });
    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));
    const dialogo = await screen.findByRole("dialog");
    expect(dialogo.hasAttribute("aria-label")).toBe(false);
    const id = dialogo.getAttribute("aria-labelledby");
    expect(id).toBeTruthy();
    expect(document.getElementById(id as string)?.textContent).toBe("Revocar enlace público");
  });

  it("after a successful revoke, keyboard focus moves to the status message (not <body>)", async () => {
    mockRevocar.mockResolvedValue({ ok: true, data: { facturaId: 77, yaRevocado: false } });
    await montar({ esAdmin: true, revocado: false });

    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));
    await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sí, revocar" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("status")).toHaveFocus());
  });

  it("a refusal does not steal focus to the status region", async () => {
    mockRevocar.mockResolvedValue({
      ok: false,
      error: { code: "FACTURA_NO_ENCONTRADA", message: "Factura no encontrada" },
    });
    await montar({ esAdmin: true, revocado: false });
    fireEvent.click(screen.getByRole("button", { name: "Revocar enlace público" }));
    await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sí, revocar" }));
    });
    await screen.findByRole("alert");
    expect(screen.getByRole("status")).not.toHaveFocus();
  });
});
