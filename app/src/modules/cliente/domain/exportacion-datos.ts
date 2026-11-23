/**
 * Ley 172-13 access right: shape of the per-client personal-data export
 * (data-lifecycle S5). Pure types and constants; no Prisma/Next/React.
 *
 * The file is JSON (UTF-8, no BOM). `formato` + `version` identify the shape;
 * a breaking change of the shape bumps `version`. Money is a fixed-point
 * string with two decimals, every date is a UTC ISO-8601 string.
 */

export const FORMATO_EXPORTACION_CLIENTE = "systemfact.cliente-datos-personales";
export const VERSION_EXPORTACION_CLIENTE = 1;

/** Cap per fiscal-document kind (ventas, facturas, notas) in one export. */
export const LIMITE_DOCUMENTOS_EXPORTACION = 1000;
/** Cap for the audit rows about the client in one export. */
export const LIMITE_AUDITORIA_EXPORTACION = 1000;

export type TipoDocumentoExportado =
  | "VENTA"
  | "FACTURA"
  | "NOTA_CREDITO"
  | "NOTA_DEBITO";

export interface ClienteExportado {
  readonly id: number;
  readonly nombre: string;
  readonly telefono: string;
  readonly direccion: string;
  readonly identificacionFiscal: string | null;
  readonly tipoCliente: string;
  readonly creditoHabilitado: boolean;
  readonly limiteCredito: string;
  readonly plazoCreditoDias: number;
  readonly activo: boolean;
  readonly creadoEn: string;
  readonly actualizadoEn: string;
}

export interface DocumentoExportado {
  readonly tipo: TipoDocumentoExportado;
  readonly id: number;
  /** null for a Venta (it has no NCF; the Factura carries it). */
  readonly ncf: string | null;
  /** B01/B02 for a Factura; null for the other kinds. */
  readonly tipoNcf: string | null;
  readonly fecha: string;
  readonly estado: string;
  readonly subtotal: string | null;
  readonly itbis: string;
  readonly descuento: string | null;
  readonly total: string;
}

export interface AuditoriaExportada {
  readonly id: number;
  readonly accion: string;
  readonly fecha: string;
  /** Names of the fields the row refers to; values are never exported. */
  readonly campos: readonly string[];
  readonly motivo: string | null;
}

export interface ExportacionDatosCliente {
  readonly formato: typeof FORMATO_EXPORTACION_CLIENTE;
  readonly version: typeof VERSION_EXPORTACION_CLIENTE;
  readonly generadoEn: string;
  readonly limites: {
    readonly documentosPorTipo: number;
    readonly auditoria: number;
  };
  /** true per kind when more rows exist than the cap (newest rows kept). */
  readonly truncado: {
    readonly ventas: boolean;
    readonly facturas: boolean;
    readonly notasCredito: boolean;
    readonly notasDebito: boolean;
    readonly auditoria: boolean;
  };
  readonly cliente: ClienteExportado;
  readonly documentos: readonly DocumentoExportado[];
  readonly auditoria: readonly AuditoriaExportada[];
}

/** Filename carries the client id only: no personal data in a file name. */
export function nombreArchivoExportacion(clienteId: number): string {
  return `cliente-${clienteId}-datos.json`;
}

/**
 * Field names an audit row refers to. Rows written since data-lifecycle T1 hold
 * `{"campo":null}`; older rows hold values, which are never read out here.
 * Anything that is not a JSON object yields no names.
 */
export function camposDeAuditoria(
  valorAnterior: string | null,
  valorNuevo: string | null,
): string[] {
  const nombres: string[] = [];
  for (const crudo of [valorNuevo, valorAnterior]) {
    if (crudo === null) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(crudo);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      continue;
    }
    for (const clave of Object.keys(parsed)) {
      if (!nombres.includes(clave)) nombres.push(clave);
    }
  }
  return nombres;
}
