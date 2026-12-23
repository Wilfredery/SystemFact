/**
 * Recibo80 — pure layout model for the 80mm thermal receipt (factura-print-80mm.md T1).
 *
 * Built from the frozen print DTO; no fiscal math lives here (totals are the
 * persisted strings). Renderers (HTML, ESC/POS) consume the same layout.
 * Classic 254-06 NCF receipt (B01/B02) with a NON-fiscal QR link only.
 */

/**
 * Frozen fiscal-document states (AGENTS.md data integrity: no free strings),
 * defined HERE in the domain — the domain layer never imports the generated
 * Prisma client (every other domain file follows the same pattern: see
 * `venta.ts` EstadoVenta). The application/HTTP layers keep passing the
 * Prisma enum value: the generated union is the same three literals, so it
 * is structurally assignable and the type system carries the guarantee.
 */
export type EstadoDocumento = "VIGENTE" | "CANCELADA" | "ANULADA";

import { Decimal } from "decimal.js";
import { DENOMINACION_POR_TIPO } from "./ncf-denominacion";
import {
  messageFor,
  RECIBO_B01_CLIENTE_INCOMPLETO,
  type VentaResult,
} from "./errors";

export interface Recibo80Entrada {
  readonly tipoNcf: string;
  readonly ncf: string;
  readonly ncfVigenciaFin: string | null;
  readonly estado: EstadoDocumento;
  readonly fechaEmision: string;
  readonly empresa: {
    readonly nombreComercial: string;
    readonly rnc: string;
    readonly direccionFiscal: string;
    readonly telefono: string;
  };
  readonly sucursal: {
    readonly nombre: string;
    readonly direccion: string;
    readonly telefono: string;
  };
  readonly cliente: {
    readonly nombre: string;
    readonly identificacionFiscal: string | null;
    readonly esConsumidorFinal: boolean;
  };
  readonly usuarioNombre: string;
  readonly lineas: readonly {
    readonly productoNombre: string;
    readonly cantidad: string;
    readonly precioUnitario: string;
    readonly tasaItbis: string;
    readonly itbisLinea: string;
    readonly subtotalLinea: string;
    readonly codigo: string | null;
  }[];
  readonly desgloseItbis: readonly { readonly tasa: string; readonly itbis: string }[];
  readonly subtotalGravado: string;
  readonly subtotalExento: string;
  readonly descuento: string;
  readonly itbis: string;
  readonly total: string;
  readonly metodoPago: string | null;
  /**
   * venta-cambio-monto-recibido D6: the chosen CONTADO COBRO Pago's tendered
   * amount and its `monto` (the subtraction base — never `total`, which can
   * diverge after a partial void/credit note). Both null when the invoice has
   * no such Pago, or fail-closed when the read finds more than one.
   */
  readonly montoRecibido: string | null;
  readonly montoPagado: string | null;
  readonly qrUrl: string | null;
  /**
   * factura-pdf-qr T6: true only when `qrUrl` is the server-minted PUBLIC link (PDF download).
   * Absent/false = the authenticated app link, whose receipt text stays exactly as before.
   */
  readonly qrEnlacePublico?: boolean;
}

/**
 * Pure Decimal subtraction for the CAMBIO line (decimal.js domain precedent;
 * never floats, never Prisma.Decimal in the domain). Callers decide whether
 * the result prints: the layout emits the row only when the change > 0.00.
 */
export function calcularCambio(montoRecibido: string, montoPagado: string): Decimal {
  return new Decimal(montoRecibido).minus(new Decimal(montoPagado));
}

export type Recibo80Fila =
  | {
      readonly kind: "texto";
      readonly texto: string;
      readonly alineacion: "izq" | "centro";
      readonly fuerte?: boolean;
    }
  | {
      readonly kind: "dosColumnas";
      readonly izquierda: string;
      readonly derecha: string;
      readonly fuerte?: boolean;
    }
  | { readonly kind: "regla" }
  | { readonly kind: "tituloColumnas" }
  | {
      readonly kind: "item";
      readonly cantidadLinea: string;
      readonly descripcion: string;
      readonly codigo: string | null;
      readonly marcador: string;
      readonly itbis: string;
      readonly valor: string;
    }
  | {
      readonly kind: "resumenTasa";
      readonly marcador: string;
      readonly tasa: string;
      readonly itbis: string;
    }
  | { readonly kind: "banner"; readonly texto: string };

export interface Recibo80Layout {
  readonly columnas: number;
  readonly filas: readonly Recibo80Fila[];
  readonly qrUrl: string | null;
  /** True when `qrUrl` is the public PDF link (caption "Descargar factura (PDF):"). */
  readonly qrEnlacePublico?: boolean;
  readonly fechaEmision: string;
  readonly usuarioNombre: string;
}

/** Caption under the QR for each link kind; shared by the HTML and ESC/POS lanes. */
export const LEYENDA_QR_APP = "Ver esta factura en la app:";
export const LEYENDA_QR_PUBLICO = "Descargar factura (PDF):";

const COLUMNAS_POR_DEFECTO = 48;
const LETRAS_MARCADOR = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Rate → letter, assigned in first-appearance order of the desglose rows. */
export function asignarMarcadoresTasa(
  desgloseItbis: readonly { readonly tasa: string; readonly itbis: string }[],
): ReadonlyMap<string, string> {
  const mapa = new Map<string, string>();
  for (const { tasa } of desgloseItbis) {
    if (mapa.has(tasa)) continue;
    const i = mapa.size;
    // Beyond Z (unrealistic) keep unique by suffixing the cycle number.
    const letra = LETRAS_MARCADOR[i % LETRAS_MARCADOR.length]!;
    const vuelta = Math.floor(i / LETRAS_MARCADOR.length);
    mapa.set(tasa, vuelta === 0 ? letra : `${letra}${vuelta + 1}`);
  }
  return mapa;
}

const REGLA: Recibo80Fila = { kind: "regla" };

function textoCentro(texto: string, fuerte = false): Recibo80Fila {
  return fuerte
    ? { kind: "texto", texto, alineacion: "centro", fuerte: true }
    : { kind: "texto", texto, alineacion: "centro" };
}

function bannerEstado(estado: EstadoDocumento): Recibo80Fila | null {
  if (estado === "VIGENTE") return null;
  if (estado === "CANCELADA") {
    return {
      kind: "banner",
      texto: "DOCUMENTO CANCELADO — SIN EFECTO FISCAL; NO SE REPORTA EN EL 607 NI EN EL 608",
    };
  }
  return { kind: "banner", texto: "DOCUMENTO ANULADO — CON EFECTO FISCAL; REPORTADO EN EL 608" };
}

export function construirRecibo80Layout(
  e: Recibo80Entrada,
  columnas: number = COLUMNAS_POR_DEFECTO,
): VentaResult<Recibo80Layout> {
  const esB01 = e.tipoNcf === "B01";
  if (
    esB01 &&
    (e.cliente.nombre.trim() === "" || (e.cliente.identificacionFiscal ?? "").trim() === "")
  ) {
    return {
      ok: false,
      code: RECIBO_B01_CLIENTE_INCOMPLETO,
      message: messageFor(RECIBO_B01_CLIENTE_INCOMPLETO),
    };
  }

  const marcadores = asignarMarcadoresTasa(e.desgloseItbis);
  const f: Recibo80Fila[] = [];

  f.push(textoCentro(e.empresa.nombreComercial, true));
  f.push(textoCentro(e.sucursal.nombre));
  f.push(textoCentro(e.sucursal.direccion));
  f.push(textoCentro(`Tel: ${e.sucursal.telefono}`));
  // Owner decision 2026-12-10: RNC prints only when set (same treatment as
  // direccion on the guard and the legal pages) — never a bare "RNC: ".
  if (e.empresa.rnc !== "") f.push(textoCentro(`RNC: ${e.empresa.rnc}`));
  f.push(REGLA);
  f.push({
    kind: "dosColumnas",
    izquierda: `NCF: ${e.ncf}`,
    derecha: e.ncfVigenciaFin === null ? "" : `Vence: ${e.ncfVigenciaFin}`,
  });
  f.push(REGLA);
  f.push(textoCentro(DENOMINACION_POR_TIPO[e.tipoNcf] ?? "Factura", true));
  f.push(REGLA);

  const banner = bannerEstado(e.estado);
  if (banner) f.push(banner);

  if (esB01) {
    f.push({ kind: "texto", texto: "DATOS DEL CLIENTE", alineacion: "izq", fuerte: true });
    f.push({ kind: "texto", texto: `Cliente: ${e.cliente.nombre}`, alineacion: "izq" });
    f.push({
      kind: "texto",
      texto: `RNC: ${e.cliente.identificacionFiscal ?? ""}`,
      alineacion: "izq",
    });
    f.push(REGLA);
  }

  f.push({ kind: "tituloColumnas" });
  f.push(REGLA);
  for (const l of e.lineas) {
    f.push({
      kind: "item",
      cantidadLinea: `${l.cantidad} x ${l.precioUnitario}`,
      descripcion: l.productoNombre,
      codigo: l.codigo,
      marcador: marcadores.get(l.tasaItbis) ?? "",
      itbis: l.itbisLinea,
      valor: l.subtotalLinea,
    });
  }
  f.push(REGLA);

  f.push({ kind: "dosColumnas", izquierda: "TOTAL A PAGAR", derecha: e.total, fuerte: true });
  if (e.metodoPago !== null) {
    f.push({ kind: "dosColumnas", izquierda: e.metodoPago, derecha: e.total });
  }
  if (e.montoRecibido !== null && e.montoPagado !== null) {
    const cambio = calcularCambio(e.montoRecibido, e.montoPagado);
    // Only a POSITIVE change prints: zero adds noise and a negative figure
    // would mean an inconsistent record (never print wrong money).
    if (cambio.greaterThan(0)) {
      f.push({ kind: "dosColumnas", izquierda: "CAMBIO", derecha: cambio.toFixed(2), fuerte: true });
    }
  }
  if (e.descuento !== "0.00") {
    f.push({ kind: "dosColumnas", izquierda: "Descuento", derecha: e.descuento });
  }
  f.push(REGLA);

  for (const d of e.desgloseItbis) {
    f.push({
      kind: "resumenTasa",
      marcador: marcadores.get(d.tasa) ?? "",
      tasa: d.tasa,
      itbis: d.itbis,
    });
  }
  f.push({ kind: "dosColumnas", izquierda: "TOTAL ITBIS", derecha: e.itbis, fuerte: true });
  f.push(textoCentro("LA COLUMNA VALOR"));
  f.push(textoCentro("INCLUYE ITBIS"));
  f.push(REGLA);
  f.push(textoCentro("GRACIAS POR SU COMPRA"));
  f.push(textoCentro(`Le Atendió: ${e.usuarioNombre}`));

  return {
    ok: true,
    data: {
      columnas,
      filas: f,
      qrUrl: e.qrUrl,
      qrEnlacePublico: e.qrUrl !== null && e.qrEnlacePublico === true,
      fechaEmision: e.fechaEmision,
      usuarioNombre: e.usuarioNombre,
    },
  };
}

/** Greedy word wrap for the fixed-width lane; over-long words are hard-split. */
export function envolverTexto(texto: string, ancho: number): string[] {
  const palabras = texto.split(/\s+/).filter((p) => p !== "");
  if (palabras.length === 0) return [""];
  const lineas: string[] = [];
  let actual = "";
  for (const palabra of palabras) {
    let resto = palabra;
    if (actual !== "" && actual.length + 1 + resto.length <= ancho) {
      actual += ` ${resto}`;
      continue;
    }
    if (actual !== "") {
      lineas.push(actual);
      actual = "";
    }
    while (resto.length > ancho) {
      lineas.push(resto.slice(0, ancho));
      resto = resto.slice(ancho);
    }
    actual = resto;
  }
  if (actual !== "") lineas.push(actual);
  return lineas;
}
