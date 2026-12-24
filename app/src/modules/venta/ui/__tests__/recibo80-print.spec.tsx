/**
 * @jest-environment jsdom
 */
/**
 * RTL — 80mm thermal receipt island (factura-print-80mm.md T2, HTML renderer).
 *
 * Pins the public contract: loading/error/vista states, the receipt content from
 * the pure layout, the NON-fiscal QR (L7) with its caption, state banners, the
 * scoped 80mm print CSS, and the absence of any e-CF fiscal wording. Every
 * rendered state asserts real text content (black-screen lesson).
 */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Recibo80PrintScreen } from "@/modules/venta/ui/Recibo80PrintScreen";
import { consultarFacturaParaImpresionAction } from "@/modules/venta/http/actions.lectura";
import type { FacturaParaImpresionVista } from "@/modules/venta/application/consultar-factura-impresion";

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock("@/modules/venta/http/actions.lectura", () => ({
  consultarFacturaParaImpresionAction: jest.fn(),
}));

const mockAction = jest.mocked(consultarFacturaParaImpresionAction);

const VISTA_BASE: FacturaParaImpresionVista = {
  facturaId: 77,
  ventaId: 501,
  metodoPago: "EFECTIVO",
  montoRecibido: null,
  montoPagado: null,
  tipoNcf: "B02",
  ncf: "B0200000522",
  correlativoInterno: "F-2026-0031",
  estado: "VIGENTE",
  fechaEmision: "2026-01-10T14:00:00.000Z",
  ventaFecha: "2026-01-10T14:00:00.000Z",
  ncfVigenciaFin: "2030-06-30",
  empresa: {
    nombreComercial: "Abarrotes SS",
    razonSocial: "Abarrotes SS SRL",
    rnc: "131045677",
    direccionFiscal: "Av. Duarte 45, Santo Domingo",
    telefono: "809-555-0101",
    regimenFiscal: "ORDINARIO",
  },
  sucursal: { nombre: "Matriz", direccion: "Av. Duarte 45", telefono: "809-555-0101" },
  cliente: { nombre: "Consumidor Final", identificacionFiscal: null, esConsumidorFinal: true },
  usuarioNombre: "Ana",
  lineas: [
    {
      productoNombre: "Arroz 25 lb",
      codigo: "746016383977",
      cantidad: "2",
      precioUnitario: "100.00",
      tasaItbis: "18.00",
      descuentoLinea: "0.00",
      descuentoTipo: "PORCENTAJE",
      itbisLinea: "36.00",
      subtotalLinea: "236.00",
    },
    {
      productoNombre: "Aceite 1 gal (tarifa reducida)",
      codigo: null,
      cantidad: "1",
      precioUnitario: "50.00",
      tasaItbis: "16.00",
      descuentoLinea: "0.00",
      descuentoTipo: "PORCENTAJE",
      itbisLinea: "8.00",
      subtotalLinea: "58.00",
    },
  ],
  desgloseItbis: [
    { tasa: "18.00", itbis: "36.00" },
    { tasa: "16.00", itbis: "8.00" },
  ],
  subtotalGravado: "250.00",
  subtotalExento: "0.00",
  descuento: "0.00",
  itbis: "44.00",
  total: "294.00",
  saldo: { total: "294.00", cobrosAplicados: "294.00", saldoPendiente: "0.00" },
};

const FORBIDDEN = [
  "AUTORIZADO POR DGII",
  "e-NCF",
  "Código de Seguridad",
  "Fecha de Firma Digital",
];

afterEach(() => {
  cleanup();
  mockAction.mockReset();
});

describe("Recibo80PrintScreen (factura-print-80mm.md T2)", () => {
  it("(a) shows the loading placeholder and no receipt yet", () => {
    mockAction.mockReturnValue(new Promise(() => {}));
    render(<Recibo80PrintScreen facturaId={77} />);

    expect(screen.getByText(/Cargando/).textContent).not.toBe("");
    expect(screen.queryByTestId("recibo80-print")).toBeNull();
  });

  it("(b) renders the typed error message and a link back to /venta, no receipt", async () => {
    mockAction.mockResolvedValue({
      ok: false,
      error: { code: "FACTURA_NO_ENCONTRADA", message: "Factura no encontrada" },
    } as never);
    render(<Recibo80PrintScreen facturaId={77} />);

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain("Factura no encontrada");
    expect(screen.getByRole("link", { name: /Volver a Venta/ }).getAttribute("href")).toBe("/venta");
    expect(screen.queryByTestId("recibo80-print")).toBeNull();
  });

  it("(c) renders the B02 receipt: identity, NCF, expiry, items, totals, payment, QR", async () => {
    mockAction.mockResolvedValue({ ok: true, data: VISTA_BASE });
    render(<Recibo80PrintScreen facturaId={77} />);
    const recibo = await screen.findByTestId("recibo80-print");
    const texto = recibo.textContent ?? "";

    expect(texto).toContain("Abarrotes SS");
    expect(texto).toContain("NCF: B0200000522");
    expect(texto).toContain("Vence: 2030-06-30");
    expect(texto).toContain("Factura de Consumo");
    expect(texto).toContain("Arroz 25 lb");
    expect(texto).toContain("746016383977");
    expect(texto).toContain("2 x 100.00");
    expect(texto).toMatch(/236\.00/);
    expect(texto).toContain("TOTAL A PAGAR");
    expect(texto).toContain("294.00");
    expect(texto).toContain("EFECTIVO");
    expect(texto).toContain("TOTAL ITBIS");
    expect(texto).toMatch(/Items A grabados con 18\.00% ITBIS/);
    expect(texto).toMatch(/Items B grabados con 16\.00% ITBIS/);
    expect(texto).toContain("Le Atendió: Ana");
    // Issue date: 14:00Z = 10:00 in America/Santo_Domingo (UTC-4), 2-digit year.
    expect(texto).toContain("10/01/26 10:00:00");

    const qr = screen.getByTestId("recibo80-qr");
    expect(qr.tagName.toLowerCase()).toBe("svg");
    expect(qr.getAttribute("aria-label")).toContain("QR no fiscal");
    expect(texto).toContain("Ver esta factura en la app:");
    expect(texto).toContain("QR NO FISCAL");
    expect(texto).toContain(`${window.location.origin}/venta/factura/77`);
    expect(screen.queryByTestId("recibo80-banner-estado")).toBeNull();
    expect(screen.getByTestId("recibo80-boton-imprimir")).toBeTruthy();
  });

  it("(d) CANCELADA shows the alert banner", async () => {
    mockAction.mockResolvedValue({ ok: true, data: { ...VISTA_BASE, estado: "CANCELADA" } });
    render(<Recibo80PrintScreen facturaId={77} />);
    await screen.findByTestId("recibo80-print");

    const banner = screen.getByTestId("recibo80-banner-estado");
    expect(banner.getAttribute("role")).toBe("alert");
    expect(banner.textContent).toContain("DOCUMENTO CANCELADO");
  });

  it("(e) B02 with metodoPago null renders no payment line", async () => {
    mockAction.mockResolvedValue({ ok: true, data: { ...VISTA_BASE, metodoPago: null } });
    render(<Recibo80PrintScreen facturaId={77} />);
    const recibo = await screen.findByTestId("recibo80-print");

    expect(recibo.textContent).toContain("TOTAL A PAGAR");
    expect(recibo.textContent).not.toContain("EFECTIVO");
  });

  it("(f) a B01 without client RNC renders the typed error, not an empty screen", async () => {
    mockAction.mockResolvedValue({
      ok: true,
      data: { ...VISTA_BASE, tipoNcf: "B01", ncf: "B0100000077" },
    });
    render(<Recibo80PrintScreen facturaId={77} />);

    const alerta = await screen.findByRole("alert");
    expect((alerta.textContent ?? "").length).toBeGreaterThan(5);
    expect(screen.queryByTestId("recibo80-print")).toBeNull();
  });

  it("(g) ships a scoped print style with @page 80mm", async () => {
    mockAction.mockResolvedValue({ ok: true, data: VISTA_BASE });
    const { container } = render(<Recibo80PrintScreen facturaId={77} />);
    await screen.findByTestId("recibo80-print");

    const css = container.querySelector("style")?.textContent ?? "";
    expect(css).toContain("@page");
    expect(css).toContain("80mm");
    expect(css).toContain("@media print");
    expect(css).toContain(".recibo80-print-root");
    expect(container.querySelector(".recibo80-print-root")).not.toBeNull();
  });

  it("(g2) does not touch the invoice lane's print CSS file", () => {
    const fuente = readFileSync(
      join(process.cwd(), "src/modules/venta/ui/FacturaPrintScreen.tsx"),
      "utf8",
    );
    expect(fuente).toContain(".factura-print-doc");
    expect(fuente).not.toContain("recibo80");
  });

  it("(h) never prints e-CF fiscal wording", async () => {
    mockAction.mockResolvedValue({ ok: true, data: VISTA_BASE });
    render(<Recibo80PrintScreen facturaId={77} />);
    const recibo = await screen.findByTestId("recibo80-print");

    for (const frase of FORBIDDEN) expect(recibo.textContent).not.toContain(frase);
  });
});

describe("Recibo80PrintScreen — public QR link (factura-pdf-qr T6)", () => {
  const PUBLICO =
    "https://systemfact.vercel.app/f/v1.5.9.77.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";

  it("uses the server-minted link and the PDF caption; keeps QR NO FISCAL", async () => {
    mockAction.mockResolvedValue({ ok: true, data: { ...VISTA_BASE, enlaceQrPublico: PUBLICO } });
    render(<Recibo80PrintScreen facturaId={77} />);
    const recibo = await screen.findByTestId("recibo80-print");
    const texto = recibo.textContent ?? "";
    const qr = screen.getByTestId("recibo80-qr");
    expect(qr.tagName.toLowerCase()).toBe("svg");
    expect(qr.getAttribute("aria-label")).toContain("QR no fiscal");
    expect(texto).toContain("QR NO FISCAL");
    expect(texto).toContain("Descargar factura (PDF):");
    expect(texto).toContain(PUBLICO);
    expect(texto).not.toContain("Ver esta factura en la app:");
    expect(texto).not.toContain("/venta/factura/77");
  });

  it("renders the public QR bigger (176px), with a 4-module quiet zone, level M", async () => {
    mockAction.mockResolvedValue({ ok: true, data: { ...VISTA_BASE, enlaceQrPublico: PUBLICO } });
    render(<Recibo80PrintScreen facturaId={77} />);
    const qr = await screen.findByTestId("recibo80-qr");
    expect(qr.getAttribute("width")).toBe("176");
    expect(qr.getAttribute("height")).toBe("176");
    // 41 modules (version 6) + 2 * 4 quiet modules = 49 viewBox units.
    expect(qr.getAttribute("viewBox")).toBe("0 0 49 49");
    expect(qr.getAttribute("class")).toContain("max-w-full");
  });

  it("PRESERVE: the old app link keeps the 96px QR with no quiet zone", async () => {
    mockAction.mockResolvedValue({ ok: true, data: { ...VISTA_BASE, enlaceQrPublico: null } });
    render(<Recibo80PrintScreen facturaId={77} />);
    const qr = await screen.findByTestId("recibo80-qr");
    expect(qr.getAttribute("width")).toBe("96");
    const w = Number((qr.getAttribute("viewBox") ?? "").split(" ")[2]);
    // No margin: viewBox is exactly the module count (17 + 4 * version, always odd).
    expect(w % 4).toBe(1);
    expect(qr.getAttribute("class") ?? "").not.toContain("max-w-full");
  });

  it("PRESERVE: link null or absent keeps the old authenticated URL and caption", async () => {
    for (const data of [
      { ...VISTA_BASE, enlaceQrPublico: null },
      VISTA_BASE,
    ]) {
      cleanup();
      mockAction.mockResolvedValue({ ok: true, data });
      render(<Recibo80PrintScreen facturaId={77} />);
      const texto = (await screen.findByTestId("recibo80-print")).textContent ?? "";
      expect(texto).toContain("QR NO FISCAL");
      expect(texto).toContain("Ver esta factura en la app:");
      expect(texto).toContain(`${window.location.origin}/venta/factura/77`);
      expect(texto).not.toContain("Descargar factura");
    }
  });
});

describe("Recibo80PrintScreen — accessibility (audit 2026-12-24 item 3)", () => {
  it("announces loading through an always-mounted polite live region", async () => {
    let resolver: (v: Awaited<ReturnType<typeof consultarFacturaParaImpresionAction>>) => void =
      () => {};
    mockAction.mockReturnValue(new Promise((r) => { resolver = r; }));
    render(<Recibo80PrintScreen facturaId={77} />);

    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toContain("Cargando recibo");

    await act(async () => {
      resolver({ ok: true, data: VISTA_BASE });
    });
    await screen.findByTestId("recibo80-print");
    // Same node survives the state change, now empty.
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("");
  });

  it("keeps the typed error as role=alert", async () => {
    mockAction.mockResolvedValue({
      ok: false,
      error: { code: "FACTURA_NO_ENCONTRADA", message: "Factura no encontrada" },
    } as never);
    render(<Recibo80PrintScreen facturaId={77} />);
    expect((await screen.findByRole("alert")).textContent).toBe("Factura no encontrada");
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("gives the receipt article an accessible name", async () => {
    mockAction.mockResolvedValue({ ok: true, data: VISTA_BASE });
    render(<Recibo80PrintScreen facturaId={77} />);
    await screen.findByTestId("recibo80-print");
    expect(screen.getByRole("article", { name: "Recibo de venta" })).toBe(
      screen.getByTestId("recibo80-print"),
    );
  });

  it("print button: named 'Imprimir recibo', never rendered disabled, prints once", async () => {
    mockAction.mockResolvedValue({ ok: true, data: VISTA_BASE });
    const original = window.print;
    const print = jest.fn();
    window.print = print;
    try {
      render(<Recibo80PrintScreen facturaId={77} />);
      const boton = await screen.findByRole("button", { name: "Imprimir recibo" });
      expect(boton.getAttribute("aria-label")).toBe("Imprimir recibo");
      expect(boton.hasAttribute("disabled")).toBe(false);
      fireEvent.click(boton);
      expect(print).toHaveBeenCalledTimes(1);
      expect(boton.hasAttribute("disabled")).toBe(false);
    } finally {
      window.print = original;
    }
  });

  it("locks the QR as an image with its non-fiscal label", async () => {
    mockAction.mockResolvedValue({ ok: true, data: VISTA_BASE });
    render(<Recibo80PrintScreen facturaId={77} />);
    const qr = await screen.findByTestId("recibo80-qr");
    expect(qr.getAttribute("role")).toBe("img");
    expect(screen.getByRole("img", { name: /QR no fiscal/ })).toBe(qr);
  });
});
