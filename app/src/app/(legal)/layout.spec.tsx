/**
 * @jest-environment jsdom
 *
 * The legal layout must opt the pages into per-request rendering (`connection()`): Next can only
 * stamp the CSP nonce on its inline scripts while it renders a request, and a prerendered page
 * has none, so the enforcing CSP would block hydration (odd/tasks/csp-nonce.md trap 4). The page
 * specs render the pages without the layout, so this is the only test that would catch its removal.
 */

import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { connection } from "next/server";
import LegalLayout from "./layout";

jest.mock("next/server", () => ({ connection: jest.fn(async () => undefined) }));

describe("legal layout", () => {
  it("awaits connection() so the CSP nonce can be stamped", async () => {
    const ui = await LegalLayout({ children: <p>contenido</p> });
    render(ui);

    expect(connection).toHaveBeenCalledTimes(1);
    expect(screen.getByText("contenido")).toBeInTheDocument();
  });

  it("offers a way back to the app", async () => {
    render(await LegalLayout({ children: null }));

    expect(
      screen.getByRole("link", { name: "Volver a SystemFact" }),
    ).toHaveAttribute("href", "/");
  });
});
