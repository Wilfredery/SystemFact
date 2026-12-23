/**
 * Public (login-less) invoice view — strict WHITELIST DTO (factura-pdf-qr S2/S8/S13).
 *
 * Never built from `FacturaParaImpresionVista`: that one carries `usuarioNombre`
 * and `saldo`. Every output field is copied by name; nothing is spread.
 * Money stays as strings (Decimal-compatible); sums use decimal.js.
 *
 * Error-code note: the venta catalog (`errors.ts`) is frozen by a census test
 * (`__tests__/errors.spec.ts`), so `FACTURA_DEMASIADAS_LINEAS` stays LOCAL here
 * and the result follows the same `{ ok:false, code, message }` shape as
 * `VentaResult`.
 */

import { ANONIMIZADO_CAMPO } from "../../cliente/domain/anonimizacion";
import { desglosarItbisPorTasa, type DesgloseItbisFila } from "./itbis-desglose";
import type { EstadoDocumento } from "./recibo80";

export const LIMITE_LINEAS_PDF = 500;
export const FACTURA_DEMASIADAS_LINEAS = "FACTURA_DEMASIADAS_LINEAS";

export const ETIQUETA_COPIA_REPRESENTACION =
  "COPIA / REPRESENTACIÓN IMPRESA — sin valor fiscal propio — no es comprobante fiscal electrónico";
export const ETIQUETA_NOTAS_CREDITO_POSTERIORES =
  "Notas de crédito posteriores no se reflejan en esta copia";

const MENSAJE_DEMASIADAS_LINEAS = "La factura excede el máximo de líneas del PDF";

export type ClientePublico =
  | { readonly visible: true; readonly nombre: string; readonly rnc: string }
  | { readonly visible: false };

/** Only B01 + exactly 9 digits (company RNC) shows the client; never a cédula. */
export function decidirDatosClientePublico(entrada: {
  readonly tipoNcf: string;
  readonly nombre: string | null;
  readonly identificacionFiscal: string | null;
}): ClientePublico {
  if (entrada.tipoNcf !== "B01") return { visible: false };
  const crudo = entrada.identificacionFiscal ?? "";
  if (/[^0-9\s-]/.test(crudo)) return { visible: false };
  const digitos = crudo.replace(/[\s-]/g, "");
  if (!/^[0-9]{9}$/.test(digitos)) return { visible: false };
  const nombre = (entrada.nombre ?? "").trim();
  if (nombre.length === 0) return { visible: false };
  return { visible: true, nombre, rnc: digitos };
}

/** S13(b): anonymized = telefono AND direccion both equal the anonymization marker. */
export function esClienteAnonimizado(cliente: {
  readonly telefono: string | null;
  readonly direccion: string | null;
}): boolean {
  return cliente.telefono === ANONIMIZADO_CAMPO && cliente.direccion === ANONIMIZADO_CAMPO;
}

export interface FacturaPublicaFuente {
  readonly empresa: {
    readonly razonSocial: string;
    readonly rnc: string;
    readonly direccionFiscal: string;
  };
  readonly sucursal: { readonly nombre: string; readonly direccion: string };
  readonly ncf: string;
  readonly tipoNcf: string;
  readonly fechaEmision: Date;
  readonly estado: EstadoDocumento;
  readonly lineas: readonly {
    readonly descripcion: string;
    readonly cantidad: string;
    readonly precioUnitario: string;
    readonly tasaItbis: string;
    readonly subtotalLinea: string;
    readonly itbisLinea: string;
  }[];
  readonly descuento: string;
  readonly subtotalGravado: string;
  readonly subtotalExento: string;
  readonly itbis: string;
  readonly total: string;
  readonly metodoPago: string | null;
  readonly cliente: {
    readonly nombre: string | null;
    readonly identificacionFiscal: string | null;
    /** Read only so callers can run `esClienteAnonimizado`; never copied to the DTO. */
    readonly telefono?: string | null;
    readonly direccion?: string | null;
  };
}

export interface LineaPublica {
  readonly descripcion: string;
  readonly cantidad: string;
  readonly precioUnitario: string;
  readonly tasaItbis: string;
  readonly subtotalLinea: string;
  readonly itbisLinea: string;
}

export interface FacturaPublicaVista {
  readonly empresa: {
    readonly razonSocial: string;
    readonly rnc: string;
    readonly direccionFiscal: string;
  };
  readonly sucursal: { readonly nombre: string; readonly direccion: string };
  readonly ncf: string;
  readonly tipoNcf: string;
  readonly fechaEmision: Date;
  readonly lineas: readonly LineaPublica[];
  readonly desgloseItbis: readonly DesgloseItbisFila[];
  readonly descuento: string;
  readonly subtotalGravado: string;
  readonly subtotalExento: string;
  readonly itbis: string;
  readonly total: string;
  readonly metodoPago: string | null;
  readonly cliente: ClientePublico;
  readonly generadoEn: Date;
  readonly estadoAlGenerar: EstadoDocumento;
}

export type ResultadoFacturaPublica =
  | { readonly ok: true; readonly data: FacturaPublicaVista }
  | {
      readonly ok: false;
      readonly code: typeof FACTURA_DEMASIADAS_LINEAS;
      readonly message: string;
    };

export function construirFacturaPublica(
  fuente: FacturaPublicaFuente,
  generadoEn: Date,
): ResultadoFacturaPublica {
  if (fuente.lineas.length > LIMITE_LINEAS_PDF) {
    return {
      ok: false,
      code: FACTURA_DEMASIADAS_LINEAS,
      message: MENSAJE_DEMASIADAS_LINEAS,
    };
  }
  const lineas: LineaPublica[] = fuente.lineas.map((l) => ({
    descripcion: l.descripcion,
    cantidad: l.cantidad,
    precioUnitario: l.precioUnitario,
    tasaItbis: l.tasaItbis,
    subtotalLinea: l.subtotalLinea,
    itbisLinea: l.itbisLinea,
  }));
  return {
    ok: true,
    data: {
      empresa: {
        razonSocial: fuente.empresa.razonSocial,
        rnc: fuente.empresa.rnc,
        direccionFiscal: fuente.empresa.direccionFiscal,
      },
      sucursal: { nombre: fuente.sucursal.nombre, direccion: fuente.sucursal.direccion },
      ncf: fuente.ncf,
      tipoNcf: fuente.tipoNcf,
      fechaEmision: fuente.fechaEmision,
      lineas,
      desgloseItbis: desglosarItbisPorTasa(lineas),
      descuento: fuente.descuento,
      subtotalGravado: fuente.subtotalGravado,
      subtotalExento: fuente.subtotalExento,
      itbis: fuente.itbis,
      total: fuente.total,
      metodoPago: fuente.metodoPago,
      cliente: decidirDatosClientePublico({
        tipoNcf: fuente.tipoNcf,
        nombre: fuente.cliente.nombre,
        identificacionFiscal: fuente.cliente.identificacionFiscal,
      }),
      generadoEn,
      estadoAlGenerar: fuente.estado,
    },
  };
}
