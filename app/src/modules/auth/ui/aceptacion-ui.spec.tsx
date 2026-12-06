/**
 * @jest-environment jsdom
 */
import "@testing-library/jest-dom";
import { act, render, screen, fireEvent } from "@testing-library/react";

const mockReplace = jest.fn();
let mockPathname = "/clientes";
jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ replace: mockReplace }),
}));

import { AceptarTerminosForm } from "./AceptarTerminosForm";
import { AceptacionGate } from "./AceptacionGate";
import { documentosVigentes } from "../domain/aceptacion-legal";

describe("AceptarTerminosForm", () => {
  it("has a single Acepto button that is disabled from the first click", async () => {
    let liberar: (v: { error: null }) => void = () => undefined;
    const action = jest.fn(
      () =>
        new Promise<{ error: null }>((resolve) => {
          liberar = resolve;
        }),
    );
    render(<AceptarTerminosForm destino="/ventas" action={action} />);

    const boton = screen.getByRole("button", { name: "Acepto" });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(boton).toBeEnabled();
    expect(document.querySelector('input[name="next"]')).toHaveValue("/ventas");

    await act(async () => {
      fireEvent.click(boton);
    });
    expect(boton).toBeDisabled();
    await act(async () => {
      liberar({ error: null });
    });
  });

  it("shows the refusal and lets the user try again", async () => {
    const action = jest.fn().mockResolvedValue({ error: "No pudimos verificar." });
    render(<AceptarTerminosForm destino="/ventas" action={action} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Acepto" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("No pudimos verificar.");
    expect(screen.getByRole("button", { name: "Acepto" })).toBeEnabled();
  });
});

describe("AceptacionGate", () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockPathname = "/clientes";
  });

  it("redirects and hides the content while documents are pending", () => {
    render(
      <AceptacionGate pendientes={documentosVigentes()}>
        <p>secreto</p>
      </AceptacionGate>,
    );
    expect(mockReplace).toHaveBeenCalledWith("/aceptar-terminos?next=%2Fclientes");
    expect(screen.queryByText("secreto")).toBeNull();
  });

  it("renders the acceptance page itself without redirecting (no loop)", () => {
    mockPathname = "/aceptar-terminos";
    render(
      <AceptacionGate pendientes={documentosVigentes()}>
        <p>formulario</p>
      </AceptacionGate>,
    );
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByText("formulario")).toBeInTheDocument();
  });

  it("renders content when nothing is pending", () => {
    render(
      <AceptacionGate pendientes={[]}>
        <p>contenido</p>
      </AceptacionGate>,
    );
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByText("contenido")).toBeInTheDocument();
  });
});
