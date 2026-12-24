/**
 * Recibo80 ESC/POS byte renderer + interpreter — pure unit tests
 * (factura-print-80mm.md T2, S2/S4/S5).
 */

import {
  CP1252,
  interpretarEscpos,
  renderizarReciboEscpos,
} from "./recibo80-escpos";
import type { Recibo80Fila, Recibo80Layout } from "./recibo80";

const QR_URL = "https://systemfact.vercel.app/facturas/abc";

function layout(over: Partial<Recibo80Layout> = {}, filas?: Recibo80Fila[]): Recibo80Layout {
  const base: Recibo80Fila[] = filas ?? [
    { kind: "texto", texto: "Colmado Demo", alineacion: "centro", fuerte: true },
    { kind: "regla" },
    { kind: "dosColumnas", izquierda: "NCF: B0200000001", derecha: "Vence: 2027-12-31" },
    { kind: "texto", texto: "Factura de Consumo", alineacion: "centro", fuerte: true },
    { kind: "tituloColumnas" },
    {
      kind: "item",
      cantidadLinea: "2 x 65.00",
      descripcion: "Arroz",
      codigo: "A1",
      marcador: "A",
      itbis: "19.52",
      valor: "130.00",
    },
    {
      kind: "item",
      cantidadLinea: "1 x 10.00",
      descripcion: "Pan",
      codigo: null,
      marcador: "B",
      itbis: "0.00",
      valor: "10.00",
    },
    { kind: "dosColumnas", izquierda: "TOTAL A PAGAR", derecha: "176.32", fuerte: true },
    { kind: "resumenTasa", marcador: "A", tasa: "18.00", itbis: "21.32" },
    { kind: "resumenTasa", marcador: "B", tasa: "0.00", itbis: "0.00" },
    { kind: "dosColumnas", izquierda: "TOTAL ITBIS", derecha: "21.32", fuerte: true },
    { kind: "texto", texto: "Le Atendió: María Peña", alineacion: "centro" },
  ];
  return {
    columnas: 48,
    filas: base,
    qrUrl: QR_URL,
    fechaEmision: "2026-12-21T15:30:00.000Z",
    usuarioNombre: "María Peña",
    ...over,
  };
}

function indiceDe(bytes: Uint8Array, patron: readonly number[], desde = 0): number {
  for (let i = desde; i <= bytes.length - patron.length; i++) {
    if (patron.every((b, j) => bytes[i + j] === b)) return i;
  }
  return -1;
}

const GS_K = [0x1d, 0x28, 0x6b];

describe("renderizarReciboEscpos — framing", () => {
  it("starts with ESC @ ESC t 16 and ends with the cut", () => {
    const b = renderizarReciboEscpos(layout());
    expect(Array.from(b.slice(0, 5))).toEqual([0x1b, 0x40, 0x1b, 0x74, 16]);
    expect(Array.from(b.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);
  });

  it("is deterministic", () => {
    expect(Array.from(renderizarReciboEscpos(layout()))).toEqual(
      Array.from(renderizarReciboEscpos(layout())),
    );
  });
});

describe("renderizarReciboEscpos — QR (GS ( k Function B)", () => {
  it("emits model, size, store and print blocks when qrUrl is set", () => {
    const b = renderizarReciboEscpos(layout());
    const modelo = indiceDe(b, [...GS_K, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]);
    const tam = indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x43, 0x03]);
    const almacena = indiceDe(b, [...GS_K, (QR_URL.length + 3) & 0xff, (QR_URL.length + 3) >> 8, 0x31, 0x50, 0x30]);
    const imprime = indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x51, 0x30]);
    expect(modelo).toBeGreaterThan(0);
    expect(tam).toBeGreaterThan(modelo);
    expect(almacena).toBeGreaterThan(tam);
    expect(imprime).toBeGreaterThan(almacena);
    const datos = b.slice(almacena + 8, almacena + 8 + QR_URL.length);
    expect(String.fromCharCode(...datos)).toBe(QR_URL);
  });

  it("centers the QR and restores left justification afterwards", () => {
    const b = renderizarReciboEscpos(layout());
    const modelo = indiceDe(b, [...GS_K, 0x04, 0x00, 0x31, 0x41]);
    expect(Array.from(b.slice(modelo - 3, modelo))).toEqual([0x1b, 0x61, 0x01]);
    const imprime = indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x51, 0x30]);
    expect(Array.from(b.slice(imprime + 8, imprime + 11))).toEqual([0x1b, 0x61, 0x00]);
  });

  it("sets error correction level M before storing the data", () => {
    const b = renderizarReciboEscpos(layout());
    const ecc = indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x45, 0x31]);
    const almacena = indiceDe(b, [...GS_K, (QR_URL.length + 3) & 0xff, (QR_URL.length + 3) >> 8, 0x31, 0x50, 0x30]);
    expect(ecc).toBeGreaterThan(0);
    expect(ecc).toBeLessThan(almacena);
  });

  it("prints a visible non-fiscal caption right before the QR", () => {
    const lineas = interpretarEscpos(renderizarReciboEscpos(layout())).split("\n");
    const i = lineas.findIndex((l) => l.startsWith("<<QR"));
    expect(lineas[i - 1]!.trim()).toBe("QR NO FISCAL");
  });

  it("emits NO QR bytes when qrUrl is null", () => {
    const b = renderizarReciboEscpos(layout({ qrUrl: null }));
    expect(indiceDe(b, GS_K)).toBe(-1);
    expect(interpretarEscpos(b)).not.toContain("<<QR");
  });
});

describe("renderizarReciboEscpos — control byte hygiene", () => {
  it("never lets control bytes from text reach the printer (ESC/GS injection)", () => {
    const b = renderizarReciboEscpos(
      layout({ qrUrl: null }, [{ kind: "texto", texto: "A\x1bB\x1dC\x00D\x7fE", alineacion: "izq" }]),
    );
    expect(interpretarEscpos(b)).toContain("A B C D E");
    // Only the renderer's own init (ESC @) and code-table (ESC t) ESC bytes may exist.
    expect(indiceDe(b, [0x1b, 0x42])).toBe(-1);
    expect(indiceDe(b, [0x1d, 0x43])).toBe(-1);
  });
});

describe("renderizarReciboEscpos — encoding", () => {
  it("encodes accented characters with the CP1252 table", () => {
    expect(CP1252["á"]).toBe(0xe1);
    expect(CP1252["ñ"]).toBe(0xf1);
    expect(CP1252["Ñ"]).toBe(0xd1);
    expect(CP1252["Ó"]).toBe(0xd3);
    expect(CP1252["°"]).toBe(0xb0);
    expect(CP1252["—"]).toBe(0x97);
    expect(CP1252["–"]).toBe(0x96);
    expect(CP1252["’"]).toBe(0x92);
    expect(CP1252["ü"]).toBe(0xfc);
    const b = renderizarReciboEscpos(
      layout({ qrUrl: null }, [{ kind: "texto", texto: "áéíóúñÁÉÍÓÚÑ°—–’ü", alineacion: "izq" }]),
    );
    const esperado = [0xe1, 0xe9, 0xed, 0xf3, 0xfa, 0xf1, 0xc1, 0xc9, 0xcd, 0xd3, 0xda, 0xd1, 0xb0, 0x97, 0x96, 0x92, 0xfc];
    expect(indiceDe(b, esperado)).toBeGreaterThan(0);
    expect(interpretarEscpos(b)).toContain("áéíóúñÁÉÍÓÚÑ°—–’ü");
  });

  it("maps unknown characters to '?'", () => {
    const b = renderizarReciboEscpos(
      layout({ qrUrl: null }, [{ kind: "texto", texto: "A€B日C", alineacion: "izq" }]),
    );
    expect(interpretarEscpos(b)).toContain("A?B?C");
  });
});

describe("interpretarEscpos — round trip", () => {
  const texto = interpretarEscpos(renderizarReciboEscpos(layout()));
  const lineas = texto.split("\n");

  it("centers the business name padded to 48 columns", () => {
    const nombre = "Colmado Demo";
    const izq = Math.floor((48 - nombre.length) / 2);
    expect(lineas).toContain(" ".repeat(izq) + nombre + " ".repeat(48 - nombre.length - izq));
  });

  it("renders NCF line, title, items and totals", () => {
    expect(lineas.some((l) => l.startsWith("NCF: B0200000001") && l.endsWith("Vence: 2027-12-31") && l.length === 48)).toBe(true);
    expect(texto).toContain("Factura de Consumo");
    expect(texto).toContain("Arroz");
    expect(texto).toContain("Pan");
    expect(texto).toContain("2 x 65.00");
    expect(lineas).toContain("TOTAL A PAGAR" + " ".repeat(48 - 13 - 6) + "176.32");
    expect(lineas).toContain("TOTAL ITBIS" + " ".repeat(48 - 11 - 5) + "21.32");
    expect(texto).toContain("Le Atendió: María Peña");
  });

  it("aligns item rows and the column title on the same grid", () => {
    const titulo = lineas.find((l) => l.startsWith("DESCRIPCION"))!;
    expect(titulo.length).toBe(48);
    expect(titulo.endsWith("VALOR")).toBe(true);
    expect(titulo.slice(24, 34)).toBe("     ITBIS");
    const fila = lineas.find((l) => l.startsWith("A ") && l.endsWith("130.00"))!;
    expect(fila.length).toBe(48);
    expect(fila.slice(24, 34)).toBe("     19.52");
  });

  it("prints the code line only when codigo is present", () => {
    expect(lineas).toContain("A1");
    expect(lineas.indexOf("Pan") + 1).toBe(lineas.findIndex((l) => l.startsWith("B ")));
  });

  it("renders the rate summary lines", () => {
    expect(lineas.some((l) => l.startsWith("Items A grabados con 18.00% ITBIS") && l.endsWith("21.32") && l.length === 48)).toBe(true);
    expect(lineas.some((l) => l.startsWith("Items B exentos") && l.endsWith("0.00") && l.length === 48)).toBe(true);
  });

  it("ends with the QR and CUT placeholders", () => {
    expect(lineas.filter((l) => l !== "").slice(-2)).toEqual([`<<QR ${QR_URL}>>`, "<<CUT>>"]);
  });

  it("renders the rule as dashes", () => {
    expect(lineas).toContain("-".repeat(48));
  });
});

describe("renderizarReciboEscpos — banner and widths", () => {
  it("wraps a long banner into several centered lines <= columnas", () => {
    const banner =
      "DOCUMENTO CANCELADO — SIN EFECTO FISCAL; NO SE REPORTA EN EL 607 NI EN EL 608";
    const t = interpretarEscpos(
      renderizarReciboEscpos(layout({ qrUrl: null }, [{ kind: "banner", texto: banner }])),
    );
    const l = t.split("\n").filter((x) => x !== "" && x !== "<<CUT>>");
    expect(l.length).toBeGreaterThan(1);
    for (const x of l) expect(x.length).toBeLessThanOrEqual(48);
    expect(l.map((x) => x.trim()).join(" ")).toBe(banner);
  });

  it("never exceeds columnas, except documented overlong dosColumnas", () => {
    const filas: Recibo80Fila[] = [
      { kind: "texto", texto: "x".repeat(30) + " " + "y".repeat(30), alineacion: "izq" },
      {
        kind: "item",
        cantidadLinea: "1 x 1.00",
        descripcion: "Descripcion muy larga de producto " + "z".repeat(10) + " con mas palabras",
        codigo: null,
        marcador: "A",
        itbis: "0.18",
        valor: "1.00",
      },
      { kind: "dosColumnas", izquierda: "Corto", derecha: "1.00" },
    ];
    const t = interpretarEscpos(renderizarReciboEscpos(layout({ qrUrl: null, columnas: 32 }, filas)), { columnas: 32 });
    for (const x of t.split("\n")) expect(x.length).toBeLessThanOrEqual(32);
  });

  it("keeps both parts of an overlong dosColumnas on one line, separated by one space", () => {
    const izq = "I".repeat(30);
    const der = "D".repeat(20);
    const t = interpretarEscpos(
      renderizarReciboEscpos(layout({ qrUrl: null }, [{ kind: "dosColumnas", izquierda: izq, derecha: der }])),
    );
    expect(t.split("\n")).toContain(`${izq} ${der}`);
  });

  it("uses bold only for fuerte rows", () => {
    const b = renderizarReciboEscpos(
      layout({ qrUrl: null }, [{ kind: "dosColumnas", izquierda: "T", derecha: "1", fuerte: true }]),
    );
    expect(indiceDe(b, [0x1b, 0x45, 0x01])).toBeGreaterThan(0);
  });
});

describe("renderizarReciboEscpos — public QR link (T6)", () => {
  const PUBLICO =
    "https://systemfact.vercel.app/f/v1.5.9.1234.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";

  it("PRESERVE: old link keeps the exact QR block and ONLY the 'QR NO FISCAL' caption", () => {
    const b = renderizarReciboEscpos(layout());
    const largo = QR_URL.length + 3;
    const bloque = [
      0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00,
      0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x03,
      0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31,
      0x1d, 0x28, 0x6b, largo & 0xff, largo >> 8, 0x31, 0x50, 0x30,
      ...Array.from(QR_URL, (c) => c.charCodeAt(0)),
      0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30,
    ];
    expect(indiceDe(b, bloque)).toBeGreaterThan(0);
    const texto = interpretarEscpos(b);
    expect(texto).toContain("QR NO FISCAL");
    expect(texto).not.toContain("Descargar factura");
  });

  it("public link: store block length (16-bit) matches and the data round-trips", () => {
    expect(PUBLICO.length).toBeGreaterThan(80);
    const b = renderizarReciboEscpos(layout({ qrUrl: PUBLICO, qrEnlacePublico: true }));
    const largo = PUBLICO.length + 3;
    const almacena = indiceDe(b, [...GS_K, largo & 0xff, largo >> 8, 0x31, 0x50, 0x30]);
    expect(almacena).toBeGreaterThan(0);
    expect(String.fromCharCode(...b.slice(almacena + 8, almacena + 8 + PUBLICO.length))).toBe(PUBLICO);
    expect(indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x45, 0x31])).toBeLessThan(almacena);
    expect(indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x51, 0x30])).toBeGreaterThan(almacena);
  });

  it("public link: prints 'QR NO FISCAL' then 'Descargar factura (PDF):' right before the QR", () => {
    const lineas = interpretarEscpos(
      renderizarReciboEscpos(layout({ qrUrl: PUBLICO, qrEnlacePublico: true })),
    ).split("\n");
    const i = lineas.findIndex((l) => l.startsWith("<<QR"));
    expect(lineas[i - 2]!.trim()).toBe("QR NO FISCAL");
    expect(lineas[i - 1]!.trim()).toBe("Descargar factura (PDF):");
    expect(lineas[i]).toBe(`<<QR ${PUBLICO}>>`);
    expect(interpretarEscpos(renderizarReciboEscpos(layout({ qrUrl: PUBLICO, qrEnlacePublico: true })))).not.toContain(
      "Ver esta factura",
    );
  });

  it("PRESERVE: qrUrl null emits nothing, even with the public flag", () => {
    const b = renderizarReciboEscpos(layout({ qrUrl: null, qrEnlacePublico: true }));
    expect(indiceDe(b, GS_K)).toBe(-1);
    expect(interpretarEscpos(b)).not.toContain("QR NO FISCAL");
  });
});

describe("renderizarReciboEscpos — QR module size (phone-test legibility)", () => {
  const PUBLICO_90 =
    "https://systemfact.vercel.app/f/v1.5.9.1234.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";

  it("public link: module size 5 and the QR fits the 576-dot paper", () => {
    expect(PUBLICO_90.length).toBeGreaterThanOrEqual(85);
    const b = renderizarReciboEscpos(layout({ qrUrl: PUBLICO_90, qrEnlacePublico: true }));
    expect(indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x43, 0x05])).toBeGreaterThan(0);
    expect(indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x43, 0x03])).toBe(-1);
    // ~90 bytes at level M = version 6 = 41 modules: 41 * 5 = 205 dots <= 576.
    expect(41 * 5).toBeLessThanOrEqual(576);
  });

  it("public link too long for 5 dots/module clamps the module size so width <= 576", () => {
    const enorme = "https://x.test/" + "a".repeat(1500); // version 31 = 145 modules
    const c = renderizarReciboEscpos(layout({ qrUrl: enorme, qrEnlacePublico: true }));
    const i = indiceDe(c, [...GS_K, 0x03, 0x00, 0x31, 0x43]);
    const n = c[i + 7]!;
    expect(n).toBe(3); // floor(576 / 145)
    expect(145 * n).toBeLessThanOrEqual(576);
  });

  it("PRESERVE: old link keeps module size 3", () => {
    const b = renderizarReciboEscpos(layout());
    expect(indiceDe(b, [...GS_K, 0x03, 0x00, 0x31, 0x43, 0x03])).toBeGreaterThan(0);
  });
});
