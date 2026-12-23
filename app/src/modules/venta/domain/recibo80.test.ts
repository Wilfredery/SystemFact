/**
 * Recibo80 layout — pure unit tests (factura-print-80mm.md T1, S3).
 * Assertions are on ROW STRUCTURE (kinds + text), never on rendered HTML.
 */

import {
  asignarMarcadoresTasa,
  construirRecibo80Layout,
  calcularCambio,
  envolverTexto,
  type Recibo80Entrada,
  type Recibo80Fila,
} from "./recibo80";
import { DENOMINACION_POR_TIPO } from "./ncf-denominacion";

function entrada(over: Partial<Recibo80Entrada> = {}): Recibo80Entrada {
  return {
    tipoNcf: "B02",
    ncf: "B0200000001",
    ncfVigenciaFin: "2027-12-31",
    estado: "VIGENTE",
    fechaEmision: "2026-12-21T15:30:00.000Z",
    empresa: {
      nombreComercial: "Colmado Demo",
      rnc: "101010101",
      direccionFiscal: "Calle 1, Santo Domingo",
      telefono: "809-555-0000",
    },
    sucursal: { nombre: "Sucursal Centro", direccion: "Av. Principal 5", telefono: "809-555-1111" },
    cliente: { nombre: "Consumidor Final", identificacionFiscal: null, esConsumidorFinal: true },
    usuarioNombre: "Maria",
    lineas: [
      { productoNombre: "Arroz", cantidad: "2", precioUnitario: "65.00", tasaItbis: "18.00", itbisLinea: "19.52", subtotalLinea: "130.00", codigo: "A1" },
      { productoNombre: "Pan", cantidad: "1", precioUnitario: "10.00", tasaItbis: "18.00", itbisLinea: "1.80", subtotalLinea: "10.00", codigo: null },
      { productoNombre: "Agua", cantidad: "3", precioUnitario: "5.00", tasaItbis: "0.00", itbisLinea: "0.00", subtotalLinea: "15.00", codigo: "W" },
    ],
    desgloseItbis: [
      { tasa: "18.00", itbis: "21.32" },
      { tasa: "0.00", itbis: "0.00" },
    ],
    subtotalGravado: "140.00",
    subtotalExento: "15.00",
    descuento: "0.00",
    itbis: "21.32",
    total: "176.32",
    metodoPago: "Efectivo",
    montoRecibido: null,
    montoPagado: null,
    qrUrl: "https://systemfact.vercel.app/facturas/abc",
    ...over,
  };
}

describe("calcularCambio (venta-cambio-monto-recibido D6)", () => {
  it("resta con Decimal: 200.00 - 118.00 = 82.00", () => {
    expect(calcularCambio("200.00", "118.00").toFixed(2)).toBe("82.00");
  });

  it("cero y negativo se detectan para omitir la fila", () => {
    expect(calcularCambio("118.00", "118.00").greaterThan(0)).toBe(false);
    expect(calcularCambio("100.00", "118.00").greaterThan(0)).toBe(false);
  });

  it("no usa flotantes: 0.1 + 0.2 estilo centavos exactos", () => {
    expect(calcularCambio("10.10", "10.00").toFixed(2)).toBe("0.10");
  });
});

describe("fila CAMBIO (venta-cambio-monto-recibido D6)", () => {
  it("emite la fila tras la fila de pago cuando ambos montos existen y el cambio > 0", () => {
    const f = filas(entrada({ montoRecibido: "200.00", montoPagado: "176.32" }));
    const idxPago = f.findIndex((x) => x.kind === "dosColumnas" && x.izquierda === "Efectivo");
    const idxCambio = f.findIndex((x) => x.kind === "dosColumnas" && x.izquierda === "CAMBIO");
    expect(idxCambio).toBeGreaterThan(idxPago);
    const cambio = f[idxCambio];
    if (cambio?.kind !== "dosColumnas") return fail("no es dosColumnas");
    expect(cambio.derecha).toBe("23.68");
    expect(cambio.fuerte).toBe(true);
  });

  it("sin fila cuando el cambio es cero, negativo o faltan montos", () => {
    for (const over of [
      { montoRecibido: "176.32", montoPagado: "176.32" },
      { montoRecibido: "100.00", montoPagado: "176.32" },
      { montoRecibido: null, montoPagado: null },
      { montoRecibido: "200.00", montoPagado: null },
      { montoRecibido: null, montoPagado: "176.32" },
    ]) {
      const f = filas(entrada(over));
      expect(f.some((x) => x.kind === "dosColumnas" && x.izquierda === "CAMBIO")).toBe(false);
    }
  });
});

function filas(e: Recibo80Entrada): readonly Recibo80Fila[] {
  const r = construirRecibo80Layout(e);
  if (!r.ok) throw new Error(`unexpected error ${r.code}`);
  return r.data.filas;
}

describe("construirRecibo80Layout — B02 VIGENTE", () => {
  it("builds the full layout with defaults", () => {
    const r = construirRecibo80Layout(entrada());
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.columnas).toBe(48);
    expect(r.data.qrUrl).toBe("https://systemfact.vercel.app/facturas/abc");
    expect(r.data.fechaEmision).toBe("2026-12-21T15:30:00.000Z");
    expect(r.data.usuarioNombre).toBe("Maria");
    const f = r.data.filas;
    expect(f[0]).toEqual({ kind: "texto", texto: "Colmado Demo", alineacion: "centro", fuerte: true });
    const textos = f.filter((x) => x.kind === "texto").map((x) => (x as { texto: string }).texto);
    expect(textos).toEqual(expect.arrayContaining(["Sucursal Centro", "Av. Principal 5", "RNC: 101010101"]));
    expect(f).toContainEqual({ kind: "dosColumnas", izquierda: "NCF: B0200000001", derecha: "Vence: 2027-12-31" });
    expect(f).toContainEqual({ kind: "texto", texto: "Factura de Consumo", alineacion: "centro", fuerte: true });
    expect(f.some((x) => x.kind === "banner")).toBe(false);
    expect(f.some((x) => x.kind === "texto" && x.texto === "DATOS DEL CLIENTE")).toBe(false);
    expect(f.filter((x) => x.kind === "tituloColumnas")).toHaveLength(1);
    const items = f.filter((x) => x.kind === "item");
    expect(items.map((i) => (i as { marcador: string }).marcador)).toEqual(["A", "A", "B"]);
    expect(items[0]).toMatchObject({ cantidadLinea: "2 x 65.00", descripcion: "Arroz", codigo: "A1", itbis: "19.52", valor: "130.00" });
    expect(f).toContainEqual({ kind: "dosColumnas", izquierda: "TOTAL A PAGAR", derecha: "176.32", fuerte: true });
    expect(f).toContainEqual({ kind: "dosColumnas", izquierda: "Efectivo", derecha: "176.32" });
    expect(f.some((x) => x.kind === "dosColumnas" && x.izquierda === "Descuento")).toBe(false);
    expect(f.filter((x) => x.kind === "resumenTasa")).toEqual([
      { kind: "resumenTasa", marcador: "A", tasa: "18.00", itbis: "21.32" },
      { kind: "resumenTasa", marcador: "B", tasa: "0.00", itbis: "0.00" },
    ]);
    expect(f).toContainEqual({ kind: "dosColumnas", izquierda: "TOTAL ITBIS", derecha: "21.32", fuerte: true });
    expect(f).toContainEqual({ kind: "texto", texto: "LA COLUMNA VALOR", alineacion: "centro" });
    expect(f).toContainEqual({ kind: "texto", texto: "INCLUYE ITBIS", alineacion: "centro" });
    const ult = f.slice(-2);
    expect(ult).toEqual([
      { kind: "texto", texto: "GRACIAS POR SU COMPRA", alineacion: "centro" },
      { kind: "texto", texto: "Le Atendió: Maria", alineacion: "centro" },
    ]);
  });

  it("omits Vence when the NCF has no expiry, and the payment row when metodoPago is null", () => {
    const f = filas(entrada({ ncfVigenciaFin: null, metodoPago: null }));
    expect(f).toContainEqual({ kind: "dosColumnas", izquierda: "NCF: B0200000001", derecha: "" });
    expect(f.some((x) => x.kind === "dosColumnas" && x.derecha.startsWith("Vence"))).toBe(false);
    expect(f.some((x) => x.kind === "dosColumnas" && x.izquierda === "Efectivo")).toBe(false);
  });

  it("prints the emisor RNC row only when set (owner decision 2026-12-10)", () => {
    const sinRnc = construirRecibo80Layout(entrada({ empresa: { ...entrada().empresa, rnc: "" } }));
    expect(sinRnc.ok).toBe(true);
    if (!sinRnc.ok) return;
    const textos = sinRnc.data.filas.filter((f) => f.kind === "texto").map((f) => f.texto);
    expect(textos.some((t) => t.startsWith("RNC:"))).toBe(false);
    expect(textos.some((t) => t.startsWith("Tel:"))).toBe(true);

    const conRnc = construirRecibo80Layout(entrada());
    expect(conRnc.ok).toBe(true);
    if (!conRnc.ok) return;
    const textosCon = conRnc.data.filas
      .filter((f) => f.kind === "texto")
      .map((f) => f.texto);
    expect(textosCon).toContain("RNC: 101010101");
  });

  it("prints Descuento only when non-zero and passes a null QR through", () => {
    const r = construirRecibo80Layout(entrada({ descuento: "10.00", qrUrl: null }));
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.qrUrl).toBeNull();
    expect(r.data.filas).toContainEqual({ kind: "dosColumnas", izquierda: "Descuento", derecha: "10.00" });
  });

  it("honors a custom column width", () => {
    const r = construirRecibo80Layout(entrada(), 32);
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.columnas).toBe(32);
  });
});

describe("construirRecibo80Layout — B01 client rule", () => {
  const b01 = (cliente: Recibo80Entrada["cliente"]) => entrada({ tipoNcf: "B01", cliente });

  it("renders the client block with nombre + RNC", () => {
    const f = filas(b01({ nombre: "Acme SRL", identificacionFiscal: "131313131", esConsumidorFinal: false }));
    expect(f).toContainEqual({ kind: "texto", texto: "DATOS DEL CLIENTE", alineacion: "izq", fuerte: true });
    expect(f).toContainEqual({ kind: "texto", texto: "Cliente: Acme SRL", alineacion: "izq" });
    expect(f).toContainEqual({ kind: "texto", texto: "RNC: 131313131", alineacion: "izq" });
    expect(f).toContainEqual({ kind: "texto", texto: "Factura de Crédito Fiscal", alineacion: "centro", fuerte: true });
  });

  it.each([
    [{ nombre: "Acme SRL", identificacionFiscal: null, esConsumidorFinal: false }],
    [{ nombre: "Acme SRL", identificacionFiscal: "", esConsumidorFinal: false }],
    [{ nombre: "", identificacionFiscal: "131313131", esConsumidorFinal: false }],
  ])("rejects an incomplete client %#", (cliente) => {
    const r = construirRecibo80Layout(b01(cliente));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("RECIBO_B01_CLIENTE_INCOMPLETO");
    expect(r.message.length).toBeGreaterThan(0);
  });

  it("never errors on B02 client fields", () => {
    const r = construirRecibo80Layout(entrada({ cliente: { nombre: "", identificacionFiscal: null, esConsumidorFinal: true } }));
    expect(r.ok).toBe(true);
  });
});

describe("state banners", () => {
  it("VIGENTE has none; CANCELADA and ANULADA carry the exact wording", () => {
    expect(filas(entrada({ estado: "VIGENTE" })).some((x) => x.kind === "banner")).toBe(false);
    expect(filas(entrada({ estado: "CANCELADA" }))).toContainEqual({
      kind: "banner",
      texto: "DOCUMENTO CANCELADO — SIN EFECTO FISCAL; NO SE REPORTA EN EL 607 NI EN EL 608",
    });
    expect(filas(entrada({ estado: "ANULADA" }))).toContainEqual({
      kind: "banner",
      texto: "DOCUMENTO ANULADO — CON EFECTO FISCAL; REPORTADO EN EL 608",
    });
  });
});

describe("asignarMarcadoresTasa (data-driven)", () => {
  it("assigns letters in first-appearance order", () => {
    const m = asignarMarcadoresTasa([
      { tasa: "18.00", itbis: "1" },
      { tasa: "16.00", itbis: "1" },
      { tasa: "0.00", itbis: "0" },
    ]);
    expect([...m.entries()]).toEqual([["18.00", "A"], ["16.00", "B"], ["0.00", "C"]]);
  });

  it("gives an unexpected rate the next letter", () => {
    const m = asignarMarcadoresTasa([{ tasa: "0.00", itbis: "0" }, { tasa: "7.50", itbis: "1" }]);
    expect(m.get("0.00")).toBe("A");
    expect(m.get("7.50")).toBe("B");
  });

  it("drives item markers in the layout", () => {
    const f = filas(entrada({
      desgloseItbis: [{ tasa: "0.00", itbis: "0.00" }, { tasa: "18.00", itbis: "21.32" }],
    }));
    expect(f.filter((x) => x.kind === "item").map((i) => (i as { marcador: string }).marcador)).toEqual(["B", "B", "A"]);
  });
});

describe("envolverTexto", () => {
  it("returns [''] for empty text", () => {
    expect(envolverTexto("", 48)).toEqual([""]);
  });
  it("wraps greedily at 32", () => {
    expect(envolverTexto("Arroz Selecto Premium Grano Largo Bolsa 5 libras", 32)).toEqual([
      "Arroz Selecto Premium Grano",
      "Largo Bolsa 5 libras",
    ]);
  });
  it("wraps greedily at 48", () => {
    expect(envolverTexto("Arroz Selecto Premium Grano Largo Bolsa 5 libras extra", 48)).toEqual([
      "Arroz Selecto Premium Grano Largo Bolsa 5 libras",
      "extra",
    ]);
  });
  it("collapses repeated spaces", () => {
    expect(envolverTexto("a   b", 10)).toEqual(["a b"]);
  });
  it("hard-splits a word longer than the width", () => {
    expect(envolverTexto("ABCDEFGHIJ", 4)).toEqual(["ABCD", "EFGH", "IJ"]);
    expect(envolverTexto("hi ABCDEFGHIJ", 4)).toEqual(["hi", "ABCD", "EFGH", "IJ"]);
  });
});

describe("DENOMINACION_POR_TIPO", () => {
  it("keeps the approved values byte-identical", () => {
    expect(DENOMINACION_POR_TIPO).toEqual({
      B01: "Factura de Crédito Fiscal",
      B02: "Factura de Consumo",
    });
  });
});

describe("construirRecibo80Layout — public QR link flag (T6)", () => {
  const PUBLICO = "https://systemfact.vercel.app/f/v1.5.9.1234.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";

  it("PRESERVE: default layout is the old authenticated link (no public flag)", () => {
    const r = construirRecibo80Layout(entrada());
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.qrUrl).toBe("https://systemfact.vercel.app/facturas/abc");
    expect(r.data.qrEnlacePublico).toBe(false);
  });

  it("carries the public URL and flag to every renderer", () => {
    const r = construirRecibo80Layout(entrada({ qrUrl: PUBLICO, qrEnlacePublico: true }));
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.qrUrl).toBe(PUBLICO);
    expect(r.data.qrEnlacePublico).toBe(true);
  });

  it("a null qrUrl never reports a public link", () => {
    const r = construirRecibo80Layout(entrada({ qrUrl: null, qrEnlacePublico: true }));
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.qrUrl).toBeNull();
    expect(r.data.qrEnlacePublico).toBe(false);
  });
});
