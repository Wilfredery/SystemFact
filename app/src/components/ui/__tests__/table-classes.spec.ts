/**
 * @jest-environment jsdom
 *
 * Table UX — quiet zebra (odd/tasks/table-ux.md T2, S1-S3; approved artboard
 * design/table-ux/01-quiet-zebra.html).
 *
 * ONE shared recipe for every list table: an internally scrolling region with a
 * sticky header, zebra striping with hover confirmation, and the alignment
 * discipline (numbers right + tabular, text left, actions right). The classes are
 * asserted here as strings, and the Clientes screen proves the recipe is actually
 * wired into a real table (a pin on the shared module alone would pass even if no
 * screen used it).
 *
 * Palette guard: these are token classes only — no raw Tailwind palette, no
 * arbitrary color, no `dark:` variant (the F0 system is light-only).
 */

import "@testing-library/jest-dom";
import { createElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  CLASE_TABLA,
  CLASE_TABLA_CABECERA,
  CLASE_TABLA_CONTENEDOR,
  CLASE_TABLA_PRIMERA_CELDA,
  CLASE_TABLA_PRIMERA_CELDA_CUERPO,
  CLASE_TABLA_TD,
  CLASE_TABLA_TD_R,
  CLASE_TABLA_TH,
  CLASE_TABLA_TH_R,
  CLASE_TABLA_TR,
} from "../table-classes";
import { ClientesScreen } from "@/modules/cliente/ui/ClientesScreen";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import type { ClienteDto } from "@/modules/cliente/http/shared";

jest.mock("@/modules/cliente/http/actions", () => ({
  listarClientesAction: jest.fn(),
  obtenerClienteAction: jest.fn(),
  crearClienteAction: jest.fn(),
  actualizarClienteAction: jest.fn(),
  desactivarClienteAction: jest.fn(),
  anonimizarClienteAction: jest.fn(),
  obtenerPermisosClienteAction: jest.fn(),
}));

const CLASES: Readonly<Record<string, string>> = {
  CLASE_TABLA_CONTENEDOR,
  CLASE_TABLA,
  CLASE_TABLA_CABECERA,
  CLASE_TABLA_TH,
  CLASE_TABLA_TH_R,
  CLASE_TABLA_TR,
  CLASE_TABLA_TD,
  CLASE_TABLA_TD_R,
  CLASE_TABLA_PRIMERA_CELDA,
  CLASE_TABLA_PRIMERA_CELDA_CUERPO,
};

const RAW_PALETTE =
  /(?:text|bg|border|ring|divide|from|to|placeholder|fill|stroke|shadow|outline|accent|caret|decoration)-(?:zinc|red|emerald|amber|indigo|gray|slate|neutral|stone|white|black|blue|green|sky|orange|violet|purple|yellow|rose|teal|cyan|lime|pink|fuchsia)-?[^\s"'`]*/g;
const ARBITRARY_COLOR = /(?:text|bg|border|ring|fill|stroke)-\[(?:#|rgb|hsl|oklch)[^\]]+\]/g;
const DARK_VARIANT = /\bdark:[^\s"'`]+/g;

const ACME: ClienteDto = {
  id: 4,
  anonimizado: false,
  nombre: "Acme SRL",
  telefono: "809-555-0000",
  direccion: "Av. 1",
  identificacionFiscal: "131045677",
  tipoCliente: "MAYORISTA",
  esConsumidorFinal: false,
  creditoHabilitado: true,
  limiteCredito: "20000.00",
  plazoCreditoDias: 30,
  activo: true,
  version: 3,
};

afterEach(() => {
  cleanup();
});

describe("table classes — the shared recipe (S1, S3)", () => {
  it("tables size NATURALLY: one page scrollbar, horizontal overflow still handled (owner correction 2026-12-12)", () => {
    expect(CLASE_TABLA_CONTENEDOR).toContain("w-full");
    expect(CLASE_TABLA_CONTENEDOR).toContain("overflow-x-auto");
    // The vertical cap is gone: no table-level vertical scrollbar at any size —
    // the page is the single vertical scroll context again.
    expect(CLASE_TABLA_CONTENEDOR).not.toContain("overflow-y-auto");
    expect(CLASE_TABLA_CONTENEDOR).not.toContain("max-h-");
    expect(CLASE_TABLA_CONTENEDOR).toContain("rounded-lg");
    expect(CLASE_TABLA_CONTENEDOR).toContain("border-line");
    expect(CLASE_TABLA_CONTENEDOR).toContain("bg-surface");
  });

  it("keeps the fluid table base the fluid-layout pins depend on", () => {
    expect(CLASE_TABLA).toContain("w-full");
    expect(CLASE_TABLA).toContain("text-left");
    expect(CLASE_TABLA).toContain("text-sm");
  });

  it("uses border-separate + border-spacing-0 so dotted cell rules paint per cell (tinta y sello)", () => {
    expect(CLASE_TABLA).toContain("border-separate");
    expect(CLASE_TABLA).toContain("border-spacing-0");
    expect(CLASE_TABLA).not.toContain("border-collapse");
  });

  it("the header band is opaque but does NOT sticky-capture the table (no internal scroll region)", () => {
    expect(CLASE_TABLA_CABECERA).toContain("bg-surface");
    expect(CLASE_TABLA_CABECERA).not.toContain("sticky");
  });

  it("styles headers once: sentence-case muted labels with a 2px hairline (no ALL-CAPS)", () => {
    expect(CLASE_TABLA_TH).toContain("px-4");
    expect(CLASE_TABLA_TH).toContain("text-xs");
    expect(CLASE_TABLA_TH).toContain("font-medium");
    expect(CLASE_TABLA_TH).not.toContain("uppercase");
    expect(CLASE_TABLA_TH).toContain("text-ink-muted");
    expect(CLASE_TABLA_TH).toContain("border-b-2 border-line");
    expect(CLASE_TABLA_TH).toContain("whitespace-nowrap");

    // Alignment discipline: numeric headers are right-aligned and tabular.
    expect(CLASE_TABLA_TH_R).toContain("text-right");
    expect(CLASE_TABLA_TH_R).toContain("tabular-nums");
    expect(CLASE_TABLA_TH_R).toContain("text-xs");
  });

  it("zebra + hover + focus ring identify the row under the pointer", () => {
    // `even:` — the approved artboard tints `nth-child(even)`, so the 2nd row is
    // the first tinted one (verified to compile under Tailwind 4).
    expect(CLASE_TABLA_TR).toContain("even:bg-surface-muted");
    expect(CLASE_TABLA_TR).toContain("hover:bg-surface-raised");
    expect(CLASE_TABLA_TR).toContain("focus-within:outline");
    expect(CLASE_TABLA_TR).toContain("focus-within:outline-link");
  });

  it("cells share the padding, middle alignment and the dotted derived separator", () => {
    expect(CLASE_TABLA_TD).toContain("px-4");
    expect(CLASE_TABLA_TD).toContain("align-middle");
    expect(CLASE_TABLA_TD).toContain("border-b");
    expect(CLASE_TABLA_TD).toContain("border-dotted");
    // Ratified contrast (same values as CxcBoardScreen): 70% ink-muted + line
    // for the row rule (>=3:1 on --surface in both registries), never a new hex.
    expect(CLASE_TABLA_TD).toContain(
      "border-b-[color:color-mix(in_srgb,var(--ink-muted)_70%,var(--line))]",
    );
    expect(CLASE_TABLA_TD).not.toContain("border-b border-line");
    expect(CLASE_TABLA_TD_R).toContain("text-right");
    expect(CLASE_TABLA_TD_R).toContain("tabular-nums");
  });

  it("pins the row identity: the first column sticks to the left edge (T2 step B)", () => {
    // Artboard `01-quiet-zebra.html`, "Vista estrecha": the first column stays
    // put while the rest scrolls horizontally, so the row never loses its name.
    expect(CLASE_TABLA_PRIMERA_CELDA).toContain("sticky");
    expect(CLASE_TABLA_PRIMERA_CELDA).toContain("left-0");
    expect(CLASE_TABLA_PRIMERA_CELDA).toContain("z-[5]");
    // Opaque header corner: the header scrolls over the body cells.
    expect(CLASE_TABLA_PRIMERA_CELDA).toContain("bg-surface");
    // The inset hairline separates the pinned column from the scrolling ones.
    expect(CLASE_TABLA_PRIMERA_CELDA).toContain("shadow-[inset_-1px_0_0_var(--line)]");
  });

  it("makes the pinned BODY cell track the zebra and the hover through bg-inherit", () => {
    expect(CLASE_TABLA_PRIMERA_CELDA_CUERPO).toContain("sticky");
    expect(CLASE_TABLA_PRIMERA_CELDA_CUERPO).toContain("left-0");
    expect(CLASE_TABLA_PRIMERA_CELDA_CUERPO).toContain("z-[5]");
    // `bg-inherit` takes the ROW's computed background-color, so the cell matches
    // `even:bg-surface-muted` / `hover:bg-surface-raised` without re-declaring it.
    expect(CLASE_TABLA_PRIMERA_CELDA_CUERPO).toContain("bg-inherit");
    expect(CLASE_TABLA_PRIMERA_CELDA_CUERPO).toContain("shadow-[inset_-1px_0_0_var(--line)]");

    // bg-inherit only paints if the row itself is opaque: an ODD row must not be
    // transparent, or the columns scrolled underneath would show through the pin.
    expect(CLASE_TABLA_TR).toContain("bg-surface");
    expect(CLASE_TABLA_TR).toContain("even:bg-surface-muted");
    expect(CLASE_TABLA_TR).toContain("hover:bg-surface-raised");
  });

  it("draws the pin hairline from the runtime token, never a palette value", () => {
    const ofensas = [CLASE_TABLA_PRIMERA_CELDA, CLASE_TABLA_PRIMERA_CELDA_CUERPO].flatMap(
      (valor) => [
        ...(valor.match(RAW_PALETTE) ?? []),
        ...(valor.match(ARBITRARY_COLOR) ?? []),
        ...(valor.match(DARK_VARIANT) ?? []),
      ],
    );
    expect(ofensas).toEqual([]);
    expect(CLASE_TABLA_PRIMERA_CELDA).toContain("var(--line)");
    expect(CLASE_TABLA_PRIMERA_CELDA_CUERPO).toContain("var(--line)");
  });

  it("uses registry tokens only: no raw palette, no arbitrary color, no dark: variant", () => {
    const ofensas = Object.entries(CLASES).flatMap(([nombre, valor]) => [
      ...(valor.match(RAW_PALETTE) ?? []).map((c) => `${nombre}: ${c}`),
      ...(valor.match(ARBITRARY_COLOR) ?? []).map((c) => `${nombre}: ${c}`),
      ...(valor.match(DARK_VARIANT) ?? []).map((c) => `${nombre}: ${c}`),
    ]);
    expect(ofensas).toEqual([]);
  });
});

describe("Table primitive — unchanged for consumers that do not opt in (S5)", () => {
  it("keeps its previous container classes unless a screen passes containerClassName", () => {
    const { container, unmount } = render(
      createElement(Table, null, createElement(TableBody, null, createElement(TableRow, null, createElement(TableCell, null, "x")))),
    );
    expect(container.querySelector('[data-slot="table-container"]')?.className).toBe(
      "relative w-full overflow-x-auto",
    );
    unmount();

    const optIn = render(
      createElement(Table, { containerClassName: "max-h-[calc(100vh-11rem)] overflow-y-auto" }),
    );
    const region = optIn.container.querySelector('[data-slot="table-container"]');
    expect(region?.className).toContain("relative w-full overflow-x-auto");
    expect(region?.className).toContain("max-h-[calc(100vh-11rem)]");
    unmount();

    // The POS cart does NOT opt in and must never gain the (now retired)
    // vertical cap either: natural height everywhere outside the opt-in.
    const natural = render(
      createElement(Table, null, createElement(TableBody, null, createElement(TableRow, null, createElement(TableCell, null, "x")))),
    );
    const naturalRegion = natural.container.querySelector('[data-slot="table-container"]');
    expect(naturalRegion?.className).toBe("relative w-full overflow-x-auto");
    expect(naturalRegion?.className).not.toContain("max-h-");
    unmount();
  });
});

describe("Clientes screen — the recipe is wired into a real table (S1, S2)", () => {
  function montar() {
    return render(
      createElement(ClientesScreen, {
        inicial: { ok: true, data: { items: [ACME], total: 1, page: 1 } },
        filtrosIniciales: { busqueda: "", estado: "activos" },
        puedeGestionar: true,
        puedeVerCredito: true,
      }),
    );
  }

  it("renders the natural-height table with the zebra row and horizontal-only region", () => {
    montar();

    const cabecera = screen.getByRole("columnheader", { name: "Nombre" }).closest("thead");
    expect(cabecera).not.toBeNull();
    expect(cabecera?.className).toContain("bg-surface");
    expect(cabecera?.className).not.toContain("sticky");

    const fila = screen.getByTestId("cliente-fila-4");
    expect(fila.className).toContain("even:bg-surface-muted");
    expect(fila.className).toContain("hover:bg-surface-raised");

    const region = fila.closest("table")?.parentElement;
    expect(region?.className).toContain("overflow-x-auto");
    expect(region?.className).not.toContain("max-h-");
    expect(region?.className).not.toContain("overflow-y-auto");
  });

  it("pins the first column: the header and the body first cell carry the sticky recipe", () => {
    montar();

    const cabeceraNombre = screen.getByRole("columnheader", { name: "Nombre" });
    expect(cabeceraNombre.className).toContain("sticky");
    expect(cabeceraNombre.className).toContain("left-0");
    expect(cabeceraNombre.className).toContain("bg-surface");

    const fila = within(screen.getByTestId("cliente-fila-4"));
    const primeraCelda = fila.getAllByRole("cell")[0];
    expect(primeraCelda.textContent).toBe("Acme SRL");
    expect(primeraCelda.className).toContain("sticky");
    expect(primeraCelda.className).toContain("left-0");
    expect(primeraCelda.className).toContain("bg-inherit");
    // Pinning must not truncate the row identity (cobros-ui.spec.tsx forbids it).
    expect(primeraCelda.className).not.toContain("truncate");
    expect(primeraCelda.className).not.toContain("max-w-");
  });

  it("right-aligns the numeric column in tabular figures and never truncates the name", () => {
    montar();

    const fila = within(screen.getByTestId("cliente-fila-4"));
    const limite = fila.getByText("RD$ 20,000.00");
    expect(limite.className).toContain("text-right");
    expect(limite.className).toContain("tabular-nums");

    // cobros-ui.spec.tsx forbids truncate/max-w- on name cells: keep it that way.
    const nombre = fila.getByText("Acme SRL");
    expect(nombre.className).not.toContain("truncate");
    expect(nombre.className).not.toContain("max-w-");
  });
});
