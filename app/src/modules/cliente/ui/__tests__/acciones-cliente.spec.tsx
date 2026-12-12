/** @jest-environment jsdom */
/**
 * AccionesCliente (owner S3): split button [Editar][v]. The menu only opens the
 * existing confirmation dialogs through callbacks; it never mutates directly.
 */

import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccionesCliente } from "../AccionesCliente";

// jsdom has no layout engine: floating-ui's autoUpdate spins forever there, so
// the menu positioning subscription is stubbed in tests (positions are covered by e2e).
jest.mock("@floating-ui/dom", () => ({
  ...jest.requireActual("@floating-ui/dom"),
  autoUpdate: () => () => {},
}));

afterEach(cleanup);

function montar(
  activo = true,
  extra: { anonimizado?: boolean; esConsumidorFinal?: boolean } = {},
) {
  const onEditar = jest.fn();
  const onDesactivar = jest.fn();
  const onAnonimizar = jest.fn();
  const onReactivar = jest.fn();
  render(
    <AccionesCliente
      nombre="Acme SRL"
      activo={activo}
      anonimizado={extra.anonimizado ?? false}
      esConsumidorFinal={extra.esConsumidorFinal ?? false}
      clienteId={4}
      onEditar={onEditar}
      onDesactivar={onDesactivar}
      onAnonimizar={onAnonimizar}
      onReactivar={onReactivar}
    />,
  );
  return { onEditar, onDesactivar, onAnonimizar, onReactivar };
}

const disparador = () => screen.getByRole("button", { name: "Más acciones de Acme SRL" });

async function abrirConClic() {
  await act(async () => {
    fireEvent.click(disparador());
  });
  return screen.findByRole("menu");
}

describe("AccionesCliente", () => {
  it("renders the main Editar button and a closed menu trigger", () => {
    const { onEditar } = montar();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(disparador()).toHaveAttribute("aria-haspopup", "menu");
    expect(disparador()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Editar Acme SRL" }));
    expect(onEditar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens from the trigger click, items in order: Exportar datos, Desactivar, Anonimizar", async () => {
    montar();
    await abrirConClic();
    const items = screen.getAllByRole("menuitem").map((el) => el.textContent);
    expect(items).toEqual(["Exportar datos", "Desactivar", "Anonimizar"]);
    expect(screen.getByRole("separator")).toBeInTheDocument();
  });

  it("opens from the keyboard (ArrowDown on the focused trigger)", async () => {
    montar();
    await act(async () => {
      disparador().focus();
      fireEvent.keyDown(disparador(), { key: "ArrowDown" });
    });
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("Exportar datos is a download link to the client export", async () => {
    montar();
    await abrirConClic();
    const enlace = screen.getByRole("menuitem", { name: "Exportar datos" });
    expect(enlace).toHaveAttribute("href", "/clientes/4/exportar-datos");
    expect(enlace).toHaveAttribute("download");
  });

  it("hides Desactivar for an inactive client but keeps the rest", async () => {
    montar(false);
    await abrirConClic();
    expect(screen.queryByRole("menuitem", { name: "Desactivar" })).toBeNull();
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "Exportar datos",
      "Reactivar",
      "Anonimizar",
    ]);
  });

  it("an anonymized client offers only Exportar datos (no Reactivar, no Anonimizar)", async () => {
    montar(false, { anonimizado: true });
    await abrirConClic();
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "Exportar datos",
    ]);
  });

  it("an inactive Consumidor Final never offers Reactivar", async () => {
    montar(false, { esConsumidorFinal: true });
    await abrirConClic();
    expect(screen.queryByRole("menuitem", { name: "Reactivar" })).toBeNull();
  });

  it("an active client never offers Reactivar", async () => {
    montar(true);
    await abrirConClic();
    expect(screen.queryByRole("menuitem", { name: "Reactivar" })).toBeNull();
  });

  it("Reactivar calls only its callback and closes the menu", async () => {
    const cb = montar(false);
    await abrirConClic();
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Reactivar" }));
    });
    expect(cb.onReactivar).toHaveBeenCalledTimes(1);
    expect(cb.onAnonimizar).not.toHaveBeenCalled();
    expect(cb.onDesactivar).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("Anonimizar stays last and destructive when Reactivar is present", async () => {
    montar(false);
    await abrirConClic();
    const items = screen.getAllByRole("menuitem");
    expect(items[items.length - 1]).toHaveTextContent("Anonimizar");
    expect(items[items.length - 1].className).toContain("text-danger");
  });

  it("Desactivar calls only its callback and closes the menu", async () => {
    const cb = montar();
    await abrirConClic();
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Desactivar" }));
    });
    expect(cb.onDesactivar).toHaveBeenCalledTimes(1);
    expect(cb.onAnonimizar).not.toHaveBeenCalled();
    expect(cb.onEditar).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("Anonimizar calls only its callback and closes the menu", async () => {
    const cb = montar();
    await abrirConClic();
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Anonimizar" }));
    });
    expect(cb.onAnonimizar).toHaveBeenCalledTimes(1);
    expect(cb.onDesactivar).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("Escape closes the menu without calling any callback", async () => {
    const cb = montar();
    const menu = await abrirConClic();
    await act(async () => {
      fireEvent.keyDown(menu, { key: "Escape" });
    });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(cb.onDesactivar).not.toHaveBeenCalled();
    expect(cb.onAnonimizar).not.toHaveBeenCalled();
  });
});

describe("AccionesCliente menu items show the pointer cursor", () => {
  it("every menu item carries cursor-pointer (menu items are not buttons, so the global button rule does not reach them)", async () => {
    montar(true);
    await abrirConClic();
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item.className).toContain("cursor-pointer");
    }
  });
});
