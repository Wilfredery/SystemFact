/**
 * Public invoice PDF builder (factura-pdf-qr T5a, S8) — a customer-facing REPRESENTATION of an
 * invoice, a pure projection of the whitelist DTO `FacturaPublicaVista`.
 *
 * Same constraints as the caja close PDF (`app/api/caja/cierre-pdf/cierre-pdf.ts`): pdfkit with the
 * built-in Helvetica only (no font file, no network, no file system), A4, uncompressed content
 * stream. Money is printed from the Decimal STRINGS (grouped and padded to 2 decimals by string
 * manipulation) — never converted to `number`. Metadata is minimal: generic title, no author, no
 * NCF/client in info or filename.
 */

import PDFDocument from "pdfkit";
import {
  ETIQUETA_COPIA_REPRESENTACION,
  ETIQUETA_NOTAS_CREDITO_POSTERIORES,
  type FacturaPublicaVista,
} from "../domain/factura-publica";
import { formatearFechaHoraSD, formatearFechaSD } from "@/shared/ui/format";

const MARGEN = 54;
const ANCHO_PAGINA = 595.28;
const ANCHO_UTIL = ANCHO_PAGINA - MARGEN * 2;
const DERECHA = MARGEN + ANCHO_UTIL;
const LIMITE_PAGINA = 760;
/** Room reserved so the totals block and labels are never split across a page edge. */
const ALTO_CIERRE = 230;
const TINTA = "#18181b";
const TENUE = "#52525b";
const BORDE = "#d4d4d8";

const COL = {
  descripcion: { x: MARGEN, width: 205 },
  cantidad: { x: 264, width: 52 },
  precio: { x: 320, width: 72 },
  itbis: { x: 396, width: 68 },
  subtotal: { x: 468, width: DERECHA - 468 },
} as const;

/** Printable WinAnsi extras above U+007F that are NOT in the Latin-1 range (windows-1252 0x80-0x9F). */
const WINANSI_EXTRA = new Set(
  [..."€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ"].map((c) => c.codePointAt(0) as number),
);

/**
 * Make any string printable with the built-in WinAnsi fonts: U+2212 folds to "-", every other code
 * point WinAnsi cannot carry (emoji, CJK, controls) becomes "?" — one "?" per code point.
 */
function textoSeguro(texto: string): string {
  let salida = "";
  for (const simbolo of texto.replace(/−/g, "-")) {
    const cp = simbolo.codePointAt(0) as number;
    const imprimible =
      (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRA.has(cp);
    salida += imprimible ? simbolo : "?";
  }
  return salida;
}

/** Decimal string → `1,234.50` (string-only; out-of-domain input is returned verbatim). */
function dinero(valor: string): string {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(valor.trim());
  if (m === null) return textoSeguro(valor);
  const entero = m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${m[1]}${entero}.${(m[3] ?? "").padEnd(2, "0")}`;
}

function creaDoc(): PDFKit.PDFDocument {
  return new PDFDocument({
    size: "A4",
    margin: MARGEN,
    compress: false,
    info: { Title: "Factura", Creator: "", Producer: "" },
  });
}

function filaCifra(
  doc: PDFKit.PDFDocument,
  y: number,
  etiqueta: string,
  valor: string,
  negrita = false,
): void {
  doc
    .fillColor(TENUE)
    .font("Helvetica")
    .fontSize(10)
    .text(etiqueta, DERECHA - 260, y, { width: 150 });
  doc
    .fillColor(TINTA)
    .font(negrita ? "Helvetica-Bold" : "Helvetica")
    .fontSize(negrita ? 12 : 10)
    .text(valor, DERECHA - 110, y, { width: 110, align: "right" });
}

function encabezadoTabla(doc: PDFKit.PDFDocument, y: number): number {
  doc.fillColor(TENUE).font("Helvetica-Bold").fontSize(9);
  doc.text("Descripción", COL.descripcion.x, y, { width: COL.descripcion.width });
  for (const [titulo, col] of [
    ["Cant.", COL.cantidad],
    ["Precio", COL.precio],
    ["ITBIS", COL.itbis],
    ["Subtotal", COL.subtotal],
  ] as const) {
    doc.text(titulo, col.x, y, { width: col.width, align: "right" });
  }
  doc
    .moveTo(MARGEN, y + 13)
    .lineTo(DERECHA, y + 13)
    .strokeColor(BORDE)
    .lineWidth(1)
    .stroke();
  return y + 18;
}

/** Render the public invoice representation to PDF bytes. */
export async function generarPdfFacturaPublica(vista: FacturaPublicaVista): Promise<Uint8Array> {
  const doc = creaDoc();
  const trozos: Buffer[] = [];
  const fin = new Promise<Uint8Array>((resolve, reject) => {
    doc.on("data", (trozo: Buffer) => trozos.push(trozo));
    doc.on("end", () => resolve(new Uint8Array(Buffer.concat(trozos))));
    doc.on("error", reject);
  });

  // Header: company, branch, NCF.
  doc
    .fillColor(TINTA)
    .font("Helvetica-Bold")
    .fontSize(16)
    .text(textoSeguro(vista.empresa.razonSocial), MARGEN, MARGEN, { width: ANCHO_UTIL });
  doc.fillColor(TENUE).font("Helvetica").fontSize(10);
  doc.text(`RNC ${textoSeguro(vista.empresa.rnc)}`, MARGEN, doc.y + 2, { width: ANCHO_UTIL });
  doc.text(textoSeguro(vista.empresa.direccionFiscal), MARGEN, doc.y, { width: ANCHO_UTIL });
  doc.text(`Sucursal: ${textoSeguro(vista.sucursal.nombre)}`, MARGEN, doc.y, {
    width: ANCHO_UTIL,
  });
  doc.moveDown(0.6);

  doc
    .fillColor(TINTA)
    .font("Helvetica-Bold")
    .fontSize(12)
    .text(`NCF ${textoSeguro(vista.ncf)}  (${textoSeguro(vista.tipoNcf)})`, MARGEN, doc.y, {
      width: ANCHO_UTIL,
    });
  doc
    .fillColor(TENUE)
    .font("Helvetica")
    .fontSize(10)
    .text(`Fecha de emisión: ${formatearFechaSD(vista.fechaEmision)}`, MARGEN, doc.y + 2, {
      width: ANCHO_UTIL,
    });
  doc.moveDown(0.6);

  // Client block.
  doc.fillColor(TENUE).font("Helvetica-Bold").fontSize(9).text("CLIENTE", MARGEN, doc.y);
  doc.fillColor(TINTA).font("Helvetica").fontSize(10);
  if (vista.cliente.visible) {
    doc.text(textoSeguro(vista.cliente.nombre), MARGEN, doc.y, { width: ANCHO_UTIL });
    doc.text(`RNC ${textoSeguro(vista.cliente.rnc)}`, MARGEN, doc.y, { width: ANCHO_UTIL });
  } else {
    doc.text("Consumidor final", MARGEN, doc.y, { width: ANCHO_UTIL });
  }
  doc.moveDown(0.8);

  // Lines table with automatic page breaks (header row repeated on each new page).
  let y = encabezadoTabla(doc, doc.y);
  for (const linea of vista.lineas) {
    const descripcion = textoSeguro(linea.descripcion);
    doc.font("Helvetica").fontSize(9);
    const alto = Math.max(
      12,
      doc.heightOfString(descripcion, { width: COL.descripcion.width }),
    );
    if (y + alto > LIMITE_PAGINA) {
      doc.addPage();
      y = encabezadoTabla(doc, MARGEN);
    }
    doc.fillColor(TINTA).font("Helvetica").fontSize(9);
    doc.text(descripcion, COL.descripcion.x, y, { width: COL.descripcion.width });
    doc.text(textoSeguro(linea.cantidad), COL.cantidad.x, y, {
      width: COL.cantidad.width,
      align: "right",
    });
    doc.text(dinero(linea.precioUnitario), COL.precio.x, y, {
      width: COL.precio.width,
      align: "right",
    });
    doc.text(dinero(linea.itbisLinea), COL.itbis.x, y, {
      width: COL.itbis.width,
      align: "right",
    });
    doc.text(dinero(linea.subtotalLinea), COL.subtotal.x, y, {
      width: COL.subtotal.width,
      align: "right",
    });
    y += alto + 4;
  }

  // Totals + labels block: kept together on one page.
  if (y + ALTO_CIERRE > LIMITE_PAGINA) {
    doc.addPage();
    y = MARGEN;
  }
  doc.moveTo(MARGEN, y).lineTo(DERECHA, y).strokeColor(BORDE).lineWidth(1).stroke();
  y += 10;
  filaCifra(doc, y, "Subtotal gravado", dinero(vista.subtotalGravado));
  y += 16;
  filaCifra(doc, y, "Subtotal exento", dinero(vista.subtotalExento));
  y += 16;
  filaCifra(doc, y, "Descuento", dinero(vista.descuento));
  y += 16;
  for (const fila of vista.desgloseItbis) {
    filaCifra(doc, y, `ITBIS ${textoSeguro(fila.tasa)}%`, dinero(fila.itbis));
    y += 16;
  }
  filaCifra(doc, y, "ITBIS total", dinero(vista.itbis));
  y += 18;
  filaCifra(doc, y, "TOTAL (RD$)", dinero(vista.total), true);
  y += 24;
  doc
    .fillColor(TINTA)
    .font("Helvetica")
    .fontSize(10)
    .text(
      `Método de pago: ${vista.metodoPago === null ? "—" : textoSeguro(vista.metodoPago)}`,
      MARGEN,
      y,
      { width: ANCHO_UTIL },
    );
  y += 28;

  doc
    .fillColor(TINTA)
    .font("Helvetica-Bold")
    .fontSize(9)
    .text(textoSeguro(ETIQUETA_COPIA_REPRESENTACION), MARGEN, y, { width: ANCHO_UTIL });
  doc
    .fillColor(TENUE)
    .font("Helvetica")
    .fontSize(9)
    .text(textoSeguro(ETIQUETA_NOTAS_CREDITO_POSTERIORES), MARGEN, doc.y + 4, {
      width: ANCHO_UTIL,
    });
  doc.text(
    `Generado: ${formatearFechaHoraSD(vista.generadoEn)} (America/Santo_Domingo)`,
    MARGEN,
    doc.y + 4,
    { width: ANCHO_UTIL },
  );
  doc.text(`Estado de la factura al generar: ${vista.estadoAlGenerar}`, MARGEN, doc.y + 2, {
    width: ANCHO_UTIL,
  });

  doc.end();
  return fin;
}
