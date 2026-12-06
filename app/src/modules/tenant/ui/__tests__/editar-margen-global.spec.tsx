/**
 * @jest-environment jsdom
 *
 * RTL — EditarMargenGlobalCard (feature pricing-margin T3, S3): save a value,
 * clear sends null, invalid input blocks the save, conflict re-reads and never
 * retries.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditarMargenGlobalCard } from "../EditarMargenGlobalCard";
import { editarMargenGlobalAction } from "@/modules/tenant/http/actions.configuracion";
import { consultarConfiguracionAction } from "@/modules/tenant/http/actions.administracion";

jest.mock("@/modules/tenant/http/actions.configuracion", () => ({
  editarMargenGlobalAction: jest.fn(),
}));
jest.mock("@/modules/tenant/http/actions.administracion", () => ({
  consultarConfiguracionAction: jest.fn(),
}));

const dto = (margenGlobal: { valor: string | null; version: number | null }) => ({
  ok: true,
  data: { retenciones: null, ncf: [], itbisEnUso: [], tasaItbis: null, margenGlobal },
});

beforeEach(() => {
  jest.clearAllMocks();
  (consultarConfiguracionAction as jest.Mock).mockResolvedValue(
    dto({ valor: "30", version: 1 }),
  );
});

describe("EditarMargenGlobalCard", () => {
  it("shows the current margin in the input", () => {
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    expect((screen.getByLabelText("Margen global (%)") as HTMLInputElement).value).toBe("30");
  });

  it("says there is no global margin when it is absent and disables Quitar margen", () => {
    render(<EditarMargenGlobalCard inicial={{ valor: null, version: null }} />);
    expect(screen.getByText(/No hay margen global/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Quitar margen" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("lets the user clear a stored malformed value (row exists, valor null)", async () => {
    (editarMargenGlobalAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { valor: null, cambioAplicado: true },
    });
    (consultarConfiguracionAction as jest.Mock).mockResolvedValue(dto({ valor: null, version: null }));
    render(<EditarMargenGlobalCard inicial={{ valor: null, version: 3 }} />);
    const quitar = screen.getByRole("button", { name: "Quitar margen" }) as HTMLButtonElement;
    expect(quitar.disabled).toBe(false);
    fireEvent.click(quitar);
    await waitFor(() => expect(editarMargenGlobalAction).toHaveBeenCalledWith({ valor: null, versionEsperada: 3 }));
  });

  it("links the hint to the input and flags an invalid value with aria-invalid and the error", () => {
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    const input = screen.getByLabelText("Margen global (%)");
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    const ayuda = input.getAttribute("aria-describedby")!;
    expect(document.getElementById(ayuda.split(" ")[0]!)?.textContent).toMatch(/no\s+modifica ningún precio/);
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const ids = (input.getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids.some((id) => document.getElementById(id) === screen.getByTestId("margen-global-error"))).toBe(true);
    fireEvent.change(input, { target: { value: "20" } });
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
  });

  it("saves the typed value and re-reads", async () => {
    (editarMargenGlobalAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { valor: "35", cambioAplicado: true },
    });
    (consultarConfiguracionAction as jest.Mock).mockResolvedValue(dto({ valor: "35", version: 2 }));
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    fireEvent.change(screen.getByLabelText("Margen global (%)"), { target: { value: "35" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(screen.getByTestId("margen-global-mensaje").textContent).toBe("Margen global actualizado."),
    );
    expect(editarMargenGlobalAction).toHaveBeenCalledWith({ valor: "35", versionEsperada: 1 });
    expect(consultarConfiguracionAction).toHaveBeenCalledTimes(1);
  });

  it("shows the no-change message when the value was already active", async () => {
    (editarMargenGlobalAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { valor: "30", cambioAplicado: false },
    });
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(screen.getByTestId("margen-global-mensaje").textContent).toBe(
        "No había cambios que guardar.",
      ),
    );
  });

  it("Quitar margen sends null and shows the cleared message", async () => {
    (editarMargenGlobalAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { valor: null, cambioAplicado: true },
    });
    (consultarConfiguracionAction as jest.Mock).mockResolvedValue(
      dto({ valor: null, version: null }),
    );
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Quitar margen" }));
    await waitFor(() =>
      expect(screen.getByTestId("margen-global-mensaje").textContent).toBe("Margen global quitado."),
    );
    expect(editarMargenGlobalAction).toHaveBeenCalledWith({ valor: null, versionEsperada: 1 });
    await waitFor(() =>
      expect((screen.getByLabelText("Margen global (%)") as HTMLInputElement).value).toBe(""),
    );
  });

  it.each(["", "abc", "-1", "1000", "12.345"])(
    "blocks the invalid value %j without calling the server",
    (texto) => {
      render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
      fireEvent.change(screen.getByLabelText("Margen global (%)"), { target: { value: texto } });
      fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
      expect(screen.getByTestId("margen-global-error").textContent).toMatch(/entre 0 y 999\.99/);
      expect(editarMargenGlobalAction).not.toHaveBeenCalled();
    },
  );

  it("sends versionEsperada null when the screen loaded no row", async () => {
    (editarMargenGlobalAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { valor: "20", cambioAplicado: true },
    });
    (consultarConfiguracionAction as jest.Mock).mockResolvedValue(dto({ valor: "20", version: 1 }));
    render(<EditarMargenGlobalCard inicial={{ valor: null, version: null }} />);
    fireEvent.change(screen.getByLabelText("Margen global (%)"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(screen.getByTestId("margen-global-mensaje")).toBeTruthy());
    expect(editarMargenGlobalAction).toHaveBeenCalledWith({ valor: "20", versionEsperada: null });
  });

  it("uses the re-read version for the NEXT save after a conflict (no automatic retry)", async () => {
    (editarMargenGlobalAction as jest.Mock)
      .mockResolvedValueOnce({
        ok: false,
        error: { code: "TEN_MARGEN_GLOBAL_CONFLICTO", message: "El margen global cambió" },
      })
      .mockResolvedValueOnce({ ok: true, data: { valor: "45", cambioAplicado: true } });
    (consultarConfiguracionAction as jest.Mock)
      .mockResolvedValueOnce(dto({ valor: "50", version: 3 }))
      .mockResolvedValue(dto({ valor: "45", version: 4 }));
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    fireEvent.change(screen.getByLabelText("Margen global (%)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Margen global (%)") as HTMLInputElement).value).toBe("50"),
    );
    expect(editarMargenGlobalAction).toHaveBeenCalledTimes(1);
    expect(editarMargenGlobalAction).toHaveBeenLastCalledWith({ valor: "40", versionEsperada: 1 });
    fireEvent.change(screen.getByLabelText("Margen global (%)"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(editarMargenGlobalAction).toHaveBeenCalledTimes(2));
    expect(editarMargenGlobalAction).toHaveBeenLastCalledWith({ valor: "45", versionEsperada: 3 });
  });

  it("surfaces a server refusal and never fabricates success", async () => {
    (editarMargenGlobalAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "TEN_OPS_NO_AUTORIZADO", message: "No tienes permiso." },
    });
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    fireEvent.change(screen.getByLabelText("Margen global (%)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(screen.getByTestId("margen-global-error")).toBeTruthy());
    expect(screen.queryByTestId("margen-global-mensaje")).toBeNull();
    expect(consultarConfiguracionAction).not.toHaveBeenCalled();
  });

  it("on a conflict re-reads the setting and does NOT retry", async () => {
    (editarMargenGlobalAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "TEN_MARGEN_GLOBAL_CONFLICTO", message: "conflicto" },
    });
    (consultarConfiguracionAction as jest.Mock).mockResolvedValue(dto({ valor: "50", version: 3 }));
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    fireEvent.change(screen.getByLabelText("Margen global (%)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Margen global (%)") as HTMLInputElement).value).toBe("50"),
    );
    expect(screen.getByTestId("margen-global-error")).toBeTruthy();
    expect(editarMargenGlobalAction).toHaveBeenCalledTimes(1);
    expect(consultarConfiguracionAction).toHaveBeenCalledTimes(1);
  });

  it("keeps the conflict message when the re-read itself fails", async () => {
    (editarMargenGlobalAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "TEN_MARGEN_GLOBAL_CONFLICTO", message: "conflicto" },
    });
    (consultarConfiguracionAction as jest.Mock).mockRejectedValue(new Error("red"));
    render(<EditarMargenGlobalCard inicial={{ valor: "30", version: 1 }} />);
    fireEvent.change(screen.getByLabelText("Margen global (%)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(consultarConfiguracionAction).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("margen-global-error").textContent).not.toMatch(/No se pudo guardar/),
    );
    expect(editarMargenGlobalAction).toHaveBeenCalledTimes(1);
  });
});
