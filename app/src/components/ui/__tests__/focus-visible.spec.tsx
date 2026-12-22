/**
 * @jest-environment jsdom
 *
 * Shared overlay primitives keep a visible focus style
 * (odd/tasks/unslop-noticeable-ui.md, S4 — unslop `focus-removed` findings):
 * the dialog popup and the dropdown-menu popup must keep a focus-visible ring
 * in the palette, and the non-focusable menu positioner must not strip an
 * outline it never needed.
 */

import "@testing-library/jest-dom";
import { cleanup, render } from "@testing-library/react";
import { Dialog, DialogContent } from "../dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../dropdown-menu";

afterEach(cleanup);

describe("shared overlays keep a visible focus ring", () => {
  it("dialog content keeps a focus-visible ring in the link palette", () => {
    render(
      <Dialog open>
        <DialogContent>Contenido</DialogContent>
      </Dialog>,
    );

    const popup = document.querySelector('[data-slot="dialog-content"]');
    expect(popup).not.toBeNull();
    expect(popup?.className).toContain("focus-visible:ring-3");
    expect(popup?.className).toContain("focus-visible:ring-link/50");
  });

  it("dropdown menu popup keeps the focus-visible ring and its positioner carries no outline-none", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Menú</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Acción</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    const popup = document.querySelector('[data-slot="dropdown-menu-content"]');
    expect(popup).not.toBeNull();
    expect(popup?.className).toContain("focus-visible:ring-3");
    expect(popup?.className).toContain("focus-visible:ring-link/50");
    expect(popup?.parentElement?.className ?? "").not.toContain("outline-none");
  });
});
