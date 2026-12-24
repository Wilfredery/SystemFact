/**
 * Recibo80 — ESC/POS byte renderer + minimal text interpreter
 * (factura-print-80mm.md T2, S2/S4). PURE: Uint8Array / number arrays only.
 *
 * ASSUMPTIONS (device-specific tuning is Phase 2):
 * - Code table: `ESC t 16` selects Code Page 1252 (WPC1252) on Epson-class
 *   printers. Other vendors number the page differently.
 * - Field grid shared by the column title and item rows: ITBIS right-aligned
 *   in 10 chars, VALOR right-aligned in 14 chars, DESCRIPCION / rate marker
 *   take the remainder (columnas - 24).
 * - Text rows longer than `columnas` are wrapped with `envolverTexto` so no
 *   line relies on printer auto-wrap. Only an overlong `dosColumnas` row may
 *   exceed `columnas` (label + one space + value; no data is dropped).
 * - QR: GS ( k Function B (model 2, module size 3, store, print). The size
 *   sub-command is cn=0x31 fn=0x43 (Epson function 167).
 */

import {
  envolverTexto,
  LEYENDA_QR_PUBLICO,
  type Recibo80Fila,
  type Recibo80Layout,
} from "./recibo80";

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;
const INTERROGACION = 0x3f;

const ANCHO_ITBIS = 10;
const ANCHO_VALOR = 14;

/** CP1252 subset for Spanish text. Everything else (>= 0x80) becomes '?'. */
export const CP1252: Readonly<Record<string, number>> = {
  á: 0xe1,
  é: 0xe9,
  í: 0xed,
  ó: 0xf3,
  ú: 0xfa,
  ñ: 0xf1,
  Á: 0xc1,
  É: 0xc9,
  Í: 0xcd,
  Ó: 0xd3,
  Ú: 0xda,
  Ñ: 0xd1,
  "°": 0xb0,
  "—": 0x97,
  "–": 0x96,
  "’": 0x92,
  ü: 0xfc,
};

const DECODIFICA_CP1252: ReadonlyMap<number, string> = new Map(
  Object.entries(CP1252).map(([c, b]) => [b, c]),
);

function codificarTexto(texto: string): number[] {
  const out: number[] = [];
  for (const c of texto) {
    const cp = c.codePointAt(0)!;
    // Control bytes (and DEL) would be executed by the printer as commands
    // (ESC/GS injection from user-controlled text), so they print as a space.
    if (cp < 0x20 || cp === 0x7f) out.push(0x20);
    else if (cp < 0x80) out.push(cp);
    else out.push(CP1252[c] ?? INTERROGACION);
  }
  return out;
}

function derecha(texto: string, ancho: number): string {
  return texto.length >= ancho ? texto : " ".repeat(ancho - texto.length) + texto;
}

function izquierda(texto: string, ancho: number): string {
  return texto.length >= ancho ? texto : texto + " ".repeat(ancho - texto.length);
}

/** `izq` padded so `der` ends exactly at `columnas`; overlong keeps both with one space. */
function dosColumnas(izq: string, der: string, columnas: number): string {
  if (der === "") return izq;
  if (izq.length + der.length + 1 > columnas) return `${izq} ${der}`;
  return izq + " ".repeat(columnas - izq.length - der.length) + der;
}

function lineaGrid(izq: string, itbis: string, valor: string, columnas: number): string {
  const anchoDesc = Math.max(columnas - ANCHO_ITBIS - ANCHO_VALOR, 1);
  const cabeza = izq.length >= anchoDesc ? `${izq} ` : izquierda(izq, anchoDesc);
  return cabeza + derecha(itbis, ANCHO_ITBIS) + derecha(valor, ANCHO_VALOR);
}

class Salida {
  readonly bytes: number[] = [];
  raw(...b: number[]): void {
    this.bytes.push(...b);
  }
  justificar(n: 0 | 1): void {
    this.raw(ESC, 0x61, n);
  }
  negrita(on: boolean): void {
    this.raw(ESC, 0x45, on ? 1 : 0);
  }
  linea(texto: string): void {
    this.bytes.push(...codificarTexto(texto), LF);
  }
}

function lineasAjustadas(texto: string, columnas: number): string[] {
  return texto.length <= columnas ? [texto] : envolverTexto(texto, columnas);
}

function emitirFila(o: Salida, fila: Recibo80Fila, columnas: number): void {
  switch (fila.kind) {
    case "texto":
      o.justificar(fila.alineacion === "centro" ? 1 : 0);
      o.negrita(fila.fuerte === true);
      for (const l of lineasAjustadas(fila.texto, columnas)) o.linea(l);
      return;
    case "dosColumnas":
      o.justificar(0);
      o.negrita(fila.fuerte === true);
      o.linea(dosColumnas(fila.izquierda, fila.derecha, columnas));
      return;
    case "regla":
      o.justificar(0);
      o.negrita(false);
      o.linea("-".repeat(columnas));
      return;
    case "tituloColumnas":
      o.justificar(0);
      o.negrita(false);
      o.linea(lineaGrid("DESCRIPCION", "ITBIS", "VALOR", columnas));
      return;
    case "item":
      o.justificar(0);
      o.negrita(false);
      o.linea(fila.cantidadLinea);
      o.negrita(true);
      for (const l of lineasAjustadas(fila.descripcion, columnas)) o.linea(l);
      o.negrita(false);
      if (fila.codigo !== null) o.linea(fila.codigo);
      o.linea(lineaGrid(fila.marcador, fila.itbis, fila.valor, columnas));
      return;
    case "resumenTasa": {
      o.justificar(0);
      o.negrita(false);
      const etiqueta =
        fila.tasa === "0.00"
          ? `Items ${fila.marcador} exentos`
          : `Items ${fila.marcador} grabados con ${fila.tasa}% ITBIS`;
      o.linea(dosColumnas(etiqueta, fila.itbis, columnas));
      return;
    }
    case "banner":
      o.justificar(1);
      o.negrita(true);
      for (const l of envolverTexto(fila.texto, columnas)) o.linea(l);
      return;
  }
}

/** Paper width in dots (80 mm at 203 dpi); the printed QR must never exceed it. */
const ANCHO_PAPEL_PUNTOS = 576;
/** Module size (dots) of the old authenticated link: unchanged bytes. */
const MODULO_QR_APP = 3;
/** Module size (dots) of the public link: ~0.62 mm/module, scannable by phones. */
const MODULO_QR_PUBLICO = 5;
/** Byte-mode capacity per QR version 1..40 at error correction level M. */
const CAPACIDAD_QR_M = [
  14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666,
  711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628, 1722, 1809, 1911, 1989,
  2099, 2213, 2331,
];

/** Largest module size <= the preferred one whose QR (17 + 4 * version modules) fits the paper. */
function moduloQrPublico(bytes: number): number {
  const idx = CAPACIDAD_QR_M.findIndex((c) => c >= bytes);
  const modulos = 17 + 4 * ((idx === -1 ? CAPACIDAD_QR_M.length : idx + 1));
  return Math.max(1, Math.min(MODULO_QR_PUBLICO, Math.floor(ANCHO_PAPEL_PUNTOS / modulos)));
}

function emitirQr(o: Salida, url: string, enlacePublico: boolean): void {
  const datos = codificarTexto(url);
  const modulo = enlacePublico ? moduloQrPublico(datos.length) : MODULO_QR_APP;
  const largo = datos.length + 3;
  o.justificar(1);
  o.linea("QR NO FISCAL");
  // T6: only the public link adds a caption line; the authenticated link's bytes are unchanged.
  if (enlacePublico) o.linea(LEYENDA_QR_PUBLICO);
  o.justificar(1);
  o.raw(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00); // model 2
  o.raw(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, modulo); // module size (3 old link, 5 public link)
  o.raw(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31); // error correction level M
  o.raw(GS, 0x28, 0x6b, largo & 0xff, (largo >> 8) & 0xff, 0x31, 0x50, 0x30, ...datos); // store
  o.raw(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30); // print
  o.justificar(0);
}

export function renderizarReciboEscpos(layout: Recibo80Layout): Uint8Array {
  const o = new Salida();
  o.raw(ESC, 0x40); // init
  o.raw(ESC, 0x74, 16); // code table: CP1252
  for (const fila of layout.filas) emitirFila(o, fila, layout.columnas);
  if (layout.qrUrl !== null) emitirQr(o, layout.qrUrl, layout.qrEnlacePublico === true);
  o.raw(GS, 0x56, 0x42, 0x00); // cut
  return Uint8Array.from(o.bytes);
}

/** Text-only interpreter used by the emulator and round-trip tests. */
export function interpretarEscpos(
  bytes: Uint8Array,
  opciones: { columnas: number } = { columnas: 48 },
): string {
  const { columnas } = opciones;
  const lineas: string[] = [];
  let actual = "";
  let justif = 0;
  let qr: number[] = [];

  const volcar = (): void => {
    if (justif === 1 && actual.length < columnas) {
      const izq = Math.floor((columnas - actual.length) / 2);
      actual = " ".repeat(izq) + actual + " ".repeat(columnas - actual.length - izq);
    } else if (justif === 2 && actual.length < columnas) {
      actual = " ".repeat(columnas - actual.length) + actual;
    }
    lineas.push(actual);
    actual = "";
  };

  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i]!;
    if (b === ESC) {
      const cmd = bytes[i + 1];
      if (cmd === 0x40) i += 2;
      else if (cmd === 0x61) {
        justif = bytes[i + 2] ?? 0;
        i += 3;
      } else if (cmd === 0x74 || cmd === 0x45) i += 3;
      else i += 2;
    } else if (b === GS) {
      const cmd = bytes[i + 1];
      if (cmd === 0x28 && bytes[i + 2] === 0x6b) {
        const largo = (bytes[i + 3] ?? 0) + (bytes[i + 4] ?? 0) * 256;
        const fn = bytes[i + 6];
        if (fn === 0x50) qr = Array.from(bytes.slice(i + 8, i + 5 + largo));
        else if (fn === 0x51) {
          if (actual !== "") volcar();
          lineas.push(`<<QR ${String.fromCharCode(...qr)}>>`);
        }
        i += 5 + largo;
      } else if (cmd === 0x56) {
        if (actual !== "") volcar();
        lineas.push("<<CUT>>");
        break;
      } else i += 2;
    } else if (b === LF) {
      volcar();
      i += 1;
    } else {
      if (b >= 0x20 && b < 0x80) actual += String.fromCharCode(b);
      else if (b >= 0x80) actual += DECODIFICA_CP1252.get(b) ?? "?";
      i += 1;
    }
  }
  return lineas.join("\n") + "\n";
}
