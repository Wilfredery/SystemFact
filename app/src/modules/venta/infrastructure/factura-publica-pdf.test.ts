/**
 * @jest-environment node
 *
 * Public invoice PDF builder (factura-pdf-qr T5a, S8/S12). No database, no network.
 *
 * Text extraction: the builder writes an UNCOMPRESSED content stream (same as the caja close PDF);
 * pdfkit emits each text run as a `[...] TJ` array of HEX WinAnsi glyphs, so the visible text is
 * rebuilt by decoding those hex tokens as windows-1252. Runs are joined with a space so a label
 * that wrapped over two lines still matches as one sentence.
 */

import {
  construirFacturaPublica,
  ETIQUETA_COPIA_REPRESENTACION,
  ETIQUETA_NOTAS_CREDITO_POSTERIORES,
  type FacturaPublicaFuente,
  type FacturaPublicaVista,
} from "../domain/factura-publica";
import { generarPdfFacturaPublica } from "./factura-publica-pdf";

function texto(pdf: Uint8Array): string {
  const crudo = Buffer.from(pdf).toString("latin1");
  const decodificar = new TextDecoder("windows-1252");
  return [...crudo.matchAll(/\[([^\]]*)\]\s*TJ/gs)]
    .map((m) =>
      [...m[1].matchAll(/<([0-9A-Fa-f]+)>/g)]
        .map((h) => decodificar.decode(Buffer.from(h[1], "hex")))
        .join(""),
    )
    .join(" ")
    .replace(/\s+/g, " ");
}

function paginas(pdf: Uint8Array): number {
  return (Buffer.from(pdf).toString("latin1").match(/\/Type \/Page\b(?!s)/g) ?? []).length;
}

const GENERADO_EN = new Date("2026-12-24T02:30:00.000Z"); // 23/12/2026 22:30:00 in Santo Domingo (UTC-4)

const LINEA_BASE = {
  descripcion: "Arroz Selecto 5 lb",
  cantidad: "2.000",
  precioUnitario: "1500.00",
  tasaItbis: "18.00",
  subtotalLinea: "3000.00",
  itbisLinea: "540.00",
};

function fuente(extra: Partial<FacturaPublicaFuente> = {}): FacturaPublicaFuente {
  return {
    empresa: {
      razonSocial: "Comercial Demo SRL",
      rnc: "131234567",
      direccionFiscal: "Av. Winston Churchill 1, Santo Domingo",
    },
    sucursal: { nombre: "Sucursal Centro", direccion: "Calle Sucursal 5" },
    ncf: "B0100000042",
    tipoNcf: "B01",
    fechaEmision: new Date("2026-12-20T15:00:00.000Z"),
    estado: "VIGENTE",
    lineas: [LINEA_BASE, { ...LINEA_BASE, descripcion: "Aceite 1 L", tasaItbis: "0.00", itbisLinea: "0.00" }],
    descuento: "100.00",
    subtotalGravado: "3000.00",
    subtotalExento: "1500.00",
    itbis: "540.00",
    total: "4940.00",
    metodoPago: "EFECTIVO",
    cliente: {
      nombre: "Cliente Empresarial SA",
      identificacionFiscal: "101234567",
    },
    ...extra,
  };
}

function vista(extra: Partial<FacturaPublicaFuente> = {}): FacturaPublicaVista {
  const r = construirFacturaPublica(fuente(extra), GENERADO_EN);
  if (!r.ok) throw new Error("fixture must build");
  return r.data;
}

describe("generarPdfFacturaPublica", () => {
  it("returns a non-trivial %PDF byte array", async () => {
    const pdf = await generarPdfFacturaPublica(vista());
    expect(pdf).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(pdf.subarray(0, 4)).toString("latin1")).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(1024);
  });

  it("prints company, branch, NCF, type, emission date, lines and totals with 2 decimals", async () => {
    const t = texto(await generarPdfFacturaPublica(vista()));
    expect(t).toContain("Comercial Demo SRL");
    expect(t).toContain("131234567");
    expect(t).toContain("Av. Winston Churchill 1, Santo Domingo");
    expect(t).toContain("Sucursal Centro");
    expect(t).toContain("B0100000042");
    expect(t).toContain("B01");
    expect(t).toContain("20/12/2026");
    expect(t).toContain("Arroz Selecto 5 lb");
    expect(t).toContain("Aceite 1 L");
    expect(t).toContain("1,500.00");
    expect(t).toContain("3,000.00");
    expect(t).toContain("4,940.00");
    expect(t).toContain("100.00");
    expect(t).toContain("540.00");
    expect(t).toContain("18.00%");
    expect(t).toContain("EFECTIVO");
  });

  it("prints both mandatory labels, the Santo Domingo timestamp and the state", async () => {
    const t = texto(await generarPdfFacturaPublica(vista()));
    expect(t).toContain(ETIQUETA_COPIA_REPRESENTACION);
    expect(t).toContain(ETIQUETA_NOTAS_CREDITO_POSTERIORES);
    expect(t).toContain("23/12/2026, 22:30:00");
    expect(t).toContain("VIGENTE");
  });

  it("prints client name + RNC when visible and 'Consumidor final' otherwise", async () => {
    const visible = texto(await generarPdfFacturaPublica(vista()));
    expect(visible).toContain("Cliente Empresarial SA");
    expect(visible).toContain("101234567");
    expect(visible).not.toContain("Consumidor final");

    const oculto = texto(
      await generarPdfFacturaPublica(
        vista({ tipoNcf: "B02", cliente: { nombre: "Juan Perez", identificacionFiscal: "00112345678" } }),
      ),
    );
    expect(oculto).toContain("Consumidor final");
    expect(oculto).not.toContain("Juan Perez");
    expect(oculto).not.toContain("00112345678");
  });

  it("never carries excluded fields (saldo, cashier, phone, address, cédula) nor NCF/name in metadata", async () => {
    const conExtras = {
      ...fuente({
        tipoNcf: "B02",
        cliente: {
          nombre: "Maria Secreta",
          identificacionFiscal: "00198765432",
          telefono: "809-555-0199",
          direccion: "Calle Privada 99",
        },
      }),
      saldo: "7777.77",
      usuarioNombre: "Cajero Reservado",
      nombreUsuario: "cajero.interno",
      descuentoAutorizadoPor: "Gerente Oculto",
    };
    const r = construirFacturaPublica(conExtras, GENERADO_EN);
    if (!r.ok) throw new Error("fixture must build");
    const pdf = await generarPdfFacturaPublica(r.data);
    const crudo = Buffer.from(pdf).toString("latin1");
    const t = texto(pdf);
    for (const prohibido of [
      "7777.77",
      "7,777.77",
      "Cajero Reservado",
      "cajero.interno",
      "Gerente Oculto",
      "809-555-0199",
      "Calle Privada 99",
      "00198765432",
      "Maria Secreta",
    ]) {
      expect(t).not.toContain(prohibido);
      expect(crudo).not.toContain(prohibido);
    }
    // Metadata: the only info strings are the generic title and empty Creator/Producer.
    expect(crudo).toContain("obj\n(Factura)\nendobj");
    expect(crudo).toMatch(/\/Producer \d+ 0 R\n\/Creator \d+ 0 R/);
    expect(crudo).not.toMatch(/\/Author/);
    expect(crudo).not.toContain("PDFKit");
    expect(crudo).not.toMatch(/obj\n\([^)]*B0100000042/);
  });

  it("does not throw on characters outside WinAnsi and keeps the supported ones", async () => {
    const v = vista({
      lineas: [{ ...LINEA_BASE, descripcion: "Piña Ñandú á — 😀 日本語 − fin" }],
    });
    const t = texto(await generarPdfFacturaPublica(v));
    expect(t).toContain("Piña Ñandú á — ");
    expect(t).toContain("fin");
    expect(t).not.toContain("😀");
  });

  it("renders 500 lines over several pages without throwing, quickly", async () => {
    const lineas = Array.from({ length: 500 }, (_, i) => ({
      ...LINEA_BASE,
      descripcion: `Articulo numero ${i + 1}`,
    }));
    const inicio = Date.now();
    const pdf = await generarPdfFacturaPublica(vista({ lineas }));
    expect(Date.now() - inicio).toBeLessThan(5000);
    expect(paginas(pdf)).toBeGreaterThan(5);
    const t = texto(pdf);
    expect(t).toContain("Articulo numero 1 ");
    expect(t).toContain("Articulo numero 500");
    expect(t).toContain(ETIQUETA_NOTAS_CREDITO_POSTERIORES);
  });
});
