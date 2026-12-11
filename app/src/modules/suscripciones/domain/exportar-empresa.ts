/**
 * Shape of the per-company data export (billing PR3b, odd/tasks/billing-pr3b-export.md
 * S2/S6). Pure types and constants; no Prisma/Next/React.
 *
 * The download is a ZIP of one JSON file per dataset (UTF-8, no BOM) plus a
 * manifest.json. `formato` + `version` identify the shape; a breaking change of the
 * shape bumps `version`. Money is a fixed-point string with two decimals, every date
 * is a UTC ISO-8601 string — same serialization contract as the per-client export.
 *
 * Design mapping (billing-feature.md D4 vs amendment A3): the design line named the
 * company's own COBRO_SUSCRIPCION list; under the Paddle rail that table does not
 * exist, so the company's own billing records are its SUSCRIPCION ledger rows and its
 * EVENTO_PADDLE events (suscripcion.json).
 */

export const FORMATO_EXPORTACION_EMPRESA = "systemfact.empresa-datos";
export const VERSION_EXPORTACION_EMPRESA = 1;

/** Cap per dataset in one export (newest rows kept when exceeded). */
export const LIMITE_EXPORTACION_EMPRESA = 1000;

/** ZIP file name; carries the empresa id only, never names or RNCs of people. */
export function nombreArchivoExportacionEmpresa(empresaId: number): string {
  return `empresa-${empresaId}-datos.zip`;
}

export interface FilaEmpresaExportada {
  readonly id: number;
  readonly nombreComercial: string;
  readonly rnc: string;
  readonly codigo: string;
  readonly razonSocial: string;
  readonly direccionFiscal: string;
  readonly telefono: string;
  readonly correo: string;
  readonly regimenFiscal: string;
  readonly activa: boolean;
  readonly facturaAutomatica: boolean;
  readonly creadoEn: string;
}

export interface FilaSucursalExportada {
  readonly id: number;
  readonly nombre: string;
  readonly direccion: string;
  readonly telefono: string;
  readonly activa: boolean;
  readonly creadoEn: string;
}

/** The user's own account record; NEVER carries passwordHash or authUserId. */
export interface FilaUsuarioExportada {
  readonly id: number;
  readonly nombre: string;
  readonly nombreUsuario: string;
  readonly sucursalId: number;
  readonly email: string | null;
  readonly activo: boolean;
  readonly creadoEn: string;
}

export interface FilaClienteExportada {
  readonly id: number;
  readonly nombre: string;
  readonly telefono: string;
  readonly direccion: string;
  readonly identificacionFiscal: string | null;
  readonly tipoCliente: string;
  readonly esConsumidorFinal: boolean;
  readonly creditoHabilitado: boolean;
  readonly limiteCredito: string;
  readonly plazoCreditoDias: number;
  readonly activo: boolean;
  readonly creadoEn: string;
}

export interface FilaProveedorExportada {
  readonly id: number;
  readonly nombre: string;
  readonly contacto: string;
  readonly telefono: string;
  readonly rnc: string | null;
  readonly tipoProveedor: string;
  readonly tipoPersona: string;
  readonly activo: boolean;
  readonly creadoEn: string;
}

export interface FilaProductoExportada {
  readonly id: number;
  readonly categoriaId: number;
  readonly nombre: string;
  readonly codigo: string;
  readonly codigoBarras: string;
  readonly unidadMedida: string;
  readonly unidadEmpaque: string;
  readonly stockMinimo: number;
  readonly descripcion: string | null;
  readonly precioCompra: string;
  readonly precioVenta: string;
  readonly costoPromedio: string;
  readonly margenPorcentaje: string | null;
  readonly tasaItbis: string;
  readonly activo: boolean;
  readonly creadoEn: string;
}

export interface FilaCategoriaExportada {
  readonly id: number;
  readonly nombre: string;
  readonly activa: boolean;
  readonly creadoEn: string;
}

export interface FilaVentaExportada {
  readonly id: number;
  readonly sucursalId: number;
  readonly usuarioId: number;
  readonly clienteId: number;
  readonly fecha: string;
  readonly estado: string;
  readonly subtotal: string;
  readonly descuento: string;
  readonly descuentoTipo: string;
  readonly itbis: string;
  readonly total: string;
}

export interface FilaFacturaExportada {
  readonly id: number;
  readonly ventaId: number | null;
  readonly tipoNcf: string;
  readonly ncf: string;
  readonly correlativoInterno: string;
  readonly estado: string;
  readonly subtotalGravado: string;
  readonly itbis: string;
  readonly subtotalExento: string;
  readonly descuento: string;
  readonly total: string;
  readonly fechaEmision: string;
}

export interface FilaCobroExportada {
  readonly id: number;
  readonly facturaId: number;
  readonly sucursalId: number;
  readonly usuarioId: number;
  readonly metodoPago: string;
  readonly monto: string;
  readonly fecha: string;
  readonly estado: string;
  readonly tipo: string;
  readonly correlativoRecibo: number;
  readonly referencia: string | null;
}

export interface FilaCompraExportada {
  readonly id: number;
  readonly sucursalId: number;
  readonly proveedorId: number;
  readonly usuarioId: number;
  readonly tipoNcf: string | null;
  readonly ncf: string | null;
  readonly correlativoInterno: string;
  readonly tipoCompra: string;
  readonly estado: string;
  readonly subtotal: string;
  readonly subtotalGravado: string;
  readonly itbis: string;
  readonly subtotalExento: string;
  readonly retencionIsr: string;
  readonly retencionItbis: string;
  readonly total: string;
  readonly fecha: string;
}

export interface FilaMovimientoExportada {
  readonly id: number;
  readonly inventarioId: number;
  readonly ventaId: number | null;
  readonly compraId: number | null;
  readonly notaCreditoId: number | null;
  readonly tipoMovimiento: string;
  readonly motivo: string;
  readonly cantidadMovida: string;
  readonly cantidadAnterior: string;
  readonly cantidadNueva: string;
  readonly usuarioId: number;
  readonly fecha: string;
}

/**
 * The company's own audit trail. Unlike the per-client export (which names fields
 * without values, protecting third-party personal data), this is the tenant's own
 * append-only log, so the recorded values travel too.
 */
export interface FilaAuditoriaExportada {
  readonly id: number;
  readonly sucursalId: number | null;
  readonly usuarioId: number;
  readonly fechaHora: string;
  readonly accion: string;
  readonly entidad: string;
  readonly idEntidad: string;
  readonly valorAnterior: string | null;
  readonly valorNuevo: string | null;
  readonly motivo: string | null;
}

export interface FilaSuscripcionExportada {
  readonly id: number;
  readonly estado: string;
  readonly plan: string | null;
  readonly inicio: string;
  readonly trialFin: string | null;
  readonly fin: string | null;
  readonly closedAt: string | null;
}

export interface FilaEventoPaddleExportada {
  readonly id: number;
  readonly eventoExterno: string;
  readonly tipo: string;
  readonly payload: unknown;
  readonly recibidoEn: string;
}

/** Datasets of one export, already serialized (pruned at the cap). */
export interface DatasetsExportacionEmpresa {
  readonly empresa: FilaEmpresaExportada;
  readonly sucursales: readonly FilaSucursalExportada[];
  readonly usuarios: readonly FilaUsuarioExportada[];
  readonly clientes: readonly FilaClienteExportada[];
  readonly proveedores: readonly FilaProveedorExportada[];
  readonly productos: readonly FilaProductoExportada[];
  readonly categorias: readonly FilaCategoriaExportada[];
  readonly ventas: readonly FilaVentaExportada[];
  readonly facturas: readonly FilaFacturaExportada[];
  readonly cobros: readonly FilaCobroExportada[];
  readonly compras: readonly FilaCompraExportada[];
  readonly movimientosInventario: readonly FilaMovimientoExportada[];
  readonly auditoria: readonly FilaAuditoriaExportada[];
  readonly suscripciones: readonly FilaSuscripcionExportada[];
  readonly eventosPaddle: readonly FilaEventoPaddleExportada[];
}

export interface ManifestExportacionEmpresa {
  readonly formato: typeof FORMATO_EXPORTACION_EMPRESA;
  readonly version: typeof VERSION_EXPORTACION_EMPRESA;
  readonly generadoEn: string;
  readonly empresaId: number;
  readonly limitePorDataset: number;
  /** true per dataset when more rows exist than the cap (newest rows kept). */
  readonly truncado: Record<ClaveTruncadaExportacionEmpresa, boolean>;
  /** Row counts actually included in the archive. */
  readonly conteos: Record<ClaveTruncadaExportacionEmpresa, number>;
}

/** Datasets that are capped (empresa and sucursales are not). */
export type ClaveTruncadaExportacionEmpresa =
  | "usuarios"
  | "clientes"
  | "proveedores"
  | "productos"
  | "categorias"
  | "ventas"
  | "facturas"
  | "cobros"
  | "compras"
  | "movimientosInventario"
  | "auditoria"
  | "suscripciones"
  | "eventosPaddle";

export interface ExportacionEmpresa {
  readonly manifest: ManifestExportacionEmpresa;
  readonly datasets: DatasetsExportacionEmpresa;
}
