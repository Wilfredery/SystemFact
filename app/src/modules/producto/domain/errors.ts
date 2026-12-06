import {
  CODIGO_TASA_ITBIS_CONFIG_FALTANTE,
  MENSAJE_TASA_ITBIS_CONFIG_FALTANTE,
  mensajeTasaItbisInvalida,
} from "@/shared/domain/tasas-itbis";

export const CODIGO_PRODUCTO_DUPLICADO = "CODIGO_PRODUCTO_DUPLICADO";
export const TASA_ITBIS_INVALIDA = "TASA_ITBIS_INVALIDA";
// Single-source with the shared constant: the same stable code the sale and
// purchase paths will use (feature itbis-tasas-config, S15).
export const TASA_ITBIS_CONFIG_FALTANTE = CODIGO_TASA_ITBIS_CONFIG_FALTANTE;
export const PRECIO_BASE_INVALIDO = "PRECIO_BASE_INVALIDO";
export const MARGEN_PORCENTAJE_INVALIDO = "MARGEN_PORCENTAJE_INVALIDO";
export const VIGENCIA_INVALIDA = "VIGENCIA_INVALIDA";
export const LIMITE_PAGINACION_INVALIDO = "LIMITE_PAGINACION_INVALIDO";
export const PAGINA_INVALIDA = "PAGINA_INVALIDA";
export const CANTIDAD_INVALIDA = "CANTIDAD_INVALIDA";
export const NO_AUTORIZADO = "NO_AUTORIZADO";
export const SESION_INVALIDA = "SESION_INVALIDA";
export const CATEGORIA_INVALIDA = "CATEGORIA_INVALIDA";
export const VALIDATION_ERROR = "VALIDATION_ERROR";
export const PRODUCTO_NO_ENCONTRADO = "PRODUCTO_NO_ENCONTRADO";
export const CONCURRENCIA_CONFLICTO = "CONCURRENCIA_CONFLICTO";
export const PRODUCTO_YA_INACTIVO = "PRODUCTO_YA_INACTIVO";
export const PRODUCTO_TIENE_MOVIMIENTOS = "PRODUCTO_TIENE_MOVIMIENTOS";

export type ProductoErrorCode =
  | typeof CODIGO_PRODUCTO_DUPLICADO
  | typeof TASA_ITBIS_INVALIDA
  | typeof TASA_ITBIS_CONFIG_FALTANTE
  | typeof PRECIO_BASE_INVALIDO
  | typeof MARGEN_PORCENTAJE_INVALIDO
  | typeof VIGENCIA_INVALIDA
  | typeof LIMITE_PAGINACION_INVALIDO
  | typeof PAGINA_INVALIDA
  | typeof CANTIDAD_INVALIDA
  | typeof NO_AUTORIZADO
  | typeof SESION_INVALIDA
  | typeof CATEGORIA_INVALIDA
  | typeof VALIDATION_ERROR
  | typeof PRODUCTO_NO_ENCONTRADO
  | typeof CONCURRENCIA_CONFLICTO
  | typeof PRODUCTO_YA_INACTIVO
  | typeof PRODUCTO_TIENE_MOVIMIENTOS;

const MESSAGES: Record<ProductoErrorCode, string> = {
  [CODIGO_PRODUCTO_DUPLICADO]: "Ya existe un producto con ese código en la empresa",
  [TASA_ITBIS_INVALIDA]: mensajeTasaItbisInvalida(),
  [TASA_ITBIS_CONFIG_FALTANTE]: MENSAJE_TASA_ITBIS_CONFIG_FALTANTE,
  [PRECIO_BASE_INVALIDO]: "El precio base debe ser un monto mayor o igual a cero con hasta 2 decimales",
  [MARGEN_PORCENTAJE_INVALIDO]: "El margen debe estar entre 0 y 999.99 con hasta 2 decimales",
  [VIGENCIA_INVALIDA]: "La fecha de vigencia hasta no puede ser menor que la fecha desde",
  [LIMITE_PAGINACION_INVALIDO]: "El límite de paginación debe estar entre 1 y 100",
  [PAGINA_INVALIDA]: "La página debe ser mayor o igual a 1",
  [CANTIDAD_INVALIDA]: "La cantidad debe ser mayor o igual a cero",
  [NO_AUTORIZADO]: "No tiene permisos para realizar esta acción",
  [SESION_INVALIDA]: "Sesión no válida o expirada",
  [CATEGORIA_INVALIDA]: "La categoría no existe en la empresa",
  [VALIDATION_ERROR]: "Datos de entrada inválidos",
  [PRODUCTO_NO_ENCONTRADO]: "El producto no existe en la empresa",
  [CONCURRENCIA_CONFLICTO]: "Otro usuario modificó el producto; recargue y reintente",
  [PRODUCTO_YA_INACTIVO]: "El producto ya se encuentra inactivo",
  [PRODUCTO_TIENE_MOVIMIENTOS]: "El producto tiene referencias activas y no puede desactivarse",
};

export function messageFor(code: ProductoErrorCode): string {
  return MESSAGES[code];
}

export class ProductoDomainError extends Error {
  readonly code: ProductoErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ProductoErrorCode, details?: Record<string, unknown>) {
    super(messageFor(code));
    this.code = code;
    this.details = details;
  }
}
