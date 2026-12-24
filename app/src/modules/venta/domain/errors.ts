/**
 * Venta error catalog — stable codes versioned with the domain (19-directivas §9).
 *
 * Adapters and components must never invent codes; every business failure is
 * expressed as one of these constants plus a Spanish user message. `messageFor`
 * is the single source of truth for default copy. `STOCK_INSUFICIENTE` is NOT an
 * error code here — it is a draft-save WARNING (see {@link StockWarning}), never
 * a blocking failure (spec R-V9).
 *
 * Scope note (R-V13): the enumeration below mirrors the exhaustive code list in
 * the venta spec. Phase 5b pinned 14 codes (12 venta-owned + 2 re-emitted
 * `CLIENTE_*`). Phase 5c confirm (R-V15) adds five more — three NCF-consume codes
 * mapped from the ncf-engine port, one emission-gate code and one hard-stock
 * block — for a frozen catalog of **19**. Phase 5d devolucion adds four B04
 * codes (`DEVOLUCION_FUERA_DE_PLAZO`, `CANTIDAD_EXCEDE_ORIGINAL`,
 * `FACTURA_NO_VIGENTE`, `VENTA_NO_CONFIRMADA` — tasks 1.5, codes 601–604) plus
 * the R-D5 idempotency-gate code `DEVOLUCION_YA_REGISTRADA` (code 605, approved
 * design amendment: an identical retried return returns 605 and never burns a
 * second B04) for a frozen catalog of **24**. The F5 remediation of audit
 * finding `venta:crear-venta:backdated-fecha-devolucion-window` (v2r-11) adds two
 * more — `FECHA_VENTA_FUTURA` and `FECHA_VENTA_RETROACTIVA_EXCEDIDA`, the two
 * bounds of the sale-date band enforced by `domain/fecha-venta.ts` — for **26**.
 * L6 adds `STOCK_MAXIMO_EXCEDIDO`, mapped from additive inventory restoration
 * into venta's own copy, for **27**. Audit PR-3 (role exposure, S2b) adds
 * `CREDITO_RECHAZADO` — the ONE neutral rejection a caller outside the cobros
 * roles receives instead of the specific credit-gate code — for **28**.
 * `RECIBO_B01_CLIENTE_INCOMPLETO` (80mm receipt layout, B01 without client
 * nombre/RNC) is one more (+1; the running count above was not tracked past 28).
 * `CAMBIO_INVALIDO` (venta-cambio-monto-recibido D2: the tendered amount below the
 * total, non-positive, or sent on a credit sale) is the latest (+1, census 32).
 * `IMPRESION_NO_DISPONIBLE` (audit M6: every TCP printer transport failure is one
 * business outcome, mapped by `application/traducir-error-impresion.ts`) is the
 * latest (+1, census 33).
 * `STOCK_INSUFICIENTE` and `NCF_UMBRAL_90` stay WARNING channels, never catalog
 * error codes.
 */

// --- Stable code catalog (R-V13) ---
export const VENTA_NO_ENCONTRADO = "VENTA_NO_ENCONTRADO";
export const VENTA_INMUTABLE = "VENTA_INMUTABLE";
export const CONCURRENCIA_CONFLICTO = "CONCURRENCIA_CONFLICTO";
export const LINEAS_VACIAS = "LINEAS_VACIAS";
export const LINEA_INVALIDA = "LINEA_INVALIDA";
export const PRODUCTO_NO_ENCONTRADO = "PRODUCTO_NO_ENCONTRADO";
export const PRODUCTO_INACTIVO = "PRODUCTO_INACTIVO";
export const TASA_ITBIS_VIGENCIA_FALTA = "TASA_ITBIS_VIGENCIA_FALTA";
export const DESCUENTO_EXCEDE_MAXIMO = "DESCUENTO_EXCEDE_MAXIMO";
export const DESCUENTO_EXCEDE_BASE = "DESCUENTO_EXCEDE_BASE";
export const DESCUENTO_INVALIDO = "DESCUENTO_INVALIDO";
export const DESCUENTO_NO_AUTORIZADO = "DESCUENTO_NO_AUTORIZADO";
// Re-emitted resolver codes (R-V10): the cliente module owns these; venta
// re-exports them so the sale HTTP contract speaks a single versioned catalog.
export const CLIENTE_NO_ENCONTRADO = "CLIENTE_NO_ENCONTRADO";
export const CLIENTE_INACTIVO = "CLIENTE_INACTIVO";
// Phase 5c confirm codes (R-V15 / R-F1). The three `NCF_*` codes mirror the
// ncf-engine consume port's `NcfConsumoErrorCode` so `confirmarVenta` can surface
// a pre-consume failure in the SAME versioned catalog the sale speaks (the ncf
// module owns the throw; venta owns the user-facing code).
export const NCF_AGOTADA = "NCF_AGOTADA";
export const NCF_VENCIDA = "NCF_VENCIDA";
export const NCF_SEC_INEXISTENTE = "NCF_SEC_INEXISTENTE";
// Emission gate: `Empresa.facturaAutomatica=false` blocks confirm before any NCF
// is burned (R-F1, D1b — no deferred-emission path).
export const FACTURA_AUTOMATICA_FALTA = "FACTURA_AUTOMATICA_FALTA";
// Hard stock block at confirm (distinct from the draft-save `STOCK_INSUFICIENTE`
// WARNING). The authoritative debit lands in 5c Phase 3 (`registrarSalidasVenta`);
// the early HARD preview in confirm rejects with this same code before any burn.
export const STOCK_INSUFICIENTE_BLOQUEO = "STOCK_INSUFICIENTE_BLOQUEO";
// L6: an additive cancellation or VENDIBLE return cannot exceed Decimal(12,3).
export const STOCK_MAXIMO_EXCEDIDO = "STOCK_MAXIMO_EXCEDIDO";
// Audit PR-3 (role exposure, S2b; owner decision 2026-12-14): a credit gate
// rejection carries its SPECIFICS (mora / limit / not-enabled) only for a caller
// inside ROLES_COBROS. Every other sales role receives this ONE venta-owned code,
// so the rejection cannot become a hint channel and its copy is figure-free.
// Deliberately NOT a re-emitted cobros code — the vendored-code pin in
// `venta/ui/__tests__/credito.spec.ts` stays as it is.
export const CREDITO_RECHAZADO = "CREDITO_RECHAZADO";
// CAMBIO (venta-cambio-monto-recibido D2): the operator-entered tendered amount
// at confirm is rejected PRE-CONSUME (no NCF, no stock, no Pago) when it is
// non-positive, below the server-recomputed total, or sent for a CREDITO sale.
export const CAMBIO_INVALIDO = "CAMBIO_INVALIDO";
// Phase 5d devolucion codes (tasks 1.5, codes 601–604). Four codes for the
// B04 Nota de Crédito lifecycle: return window, cumulative cap, invoice state
// and sale state. These live in the SAME frozen venta catalog (single error
// contract, R-V13 extension).
export const DEVOLUCION_FUERA_DE_PLAZO = "DEVOLUCION_FUERA_DE_PLAZO"; // 601
export const CANTIDAD_EXCEDE_ORIGINAL = "CANTIDAD_EXCEDE_ORIGINAL"; // 602
export const FACTURA_NO_VIGENTE = "FACTURA_NO_VIGENTE"; // 603
export const FACTURA_NO_ENCONTRADA = "FACTURA_NO_ENCONTRADA"; // print view (factura-print.md S5)
export const VENTA_NO_CONFIRMADA = "VENTA_NO_CONFIRMADA"; // 604
// Idempotency gate (R-D5 "Idempotent retry does not double-consume", approved
// design amendment): an exact (productoId, cantidad, tipoReposicion) triple
// already emitted on a prior VIGENTE NC of the same factura is a RETRY, not a
// cumulative return — it must be rejected BEFORE any write or B04 burn.
export const DEVOLUCION_YA_REGISTRADA = "DEVOLUCION_YA_REGISTRADA"; // 605
// F5 (audit v2r-11) sale-date band codes. The wire `fecha` used to be persisted
// verbatim after a mere parseability check, so a forward-dated sale could anchor
// the B04 return window out of reach while a backdated one could shift period
// attribution. Both bounds are now enforced at the create/update boundary by
// `domain/fecha-venta.ts` against the SERVER clock in `America/Santo_Domingo`.
export const FECHA_VENTA_FUTURA = "FECHA_VENTA_FUTURA";
export const FECHA_VENTA_RETROACTIVA_EXCEDIDA = "FECHA_VENTA_RETROACTIVA_EXCEDIDA";
// Board 02 (v0.37.x remediation): promoted from an ad-hoc UI code in
// PosScreen.cargarBorrador into the frozen catalog — a persisted PORCENTAJE
// discount is not recoverable at re-edit (ADR-018 proration), so a discounted
// draft is view/cancel only.
export const EDICION_DESCUENTO_NO_DISPONIBLE = "EDICION_DESCUENTO_NO_DISPONIBLE";

// 80mm receipt (factura-print-80mm.md T1): a B01 receipt needs the client nombre + RNC.
export const RECIBO_B01_CLIENTE_INCOMPLETO = "RECIBO_B01_CLIENTE_INCOMPLETO";

// Audit M6 (owner decision 2026-12-24): the ONE code a TCP printer transport
// failure surfaces as. The adapter's four internal codes never reach callers.
export const IMPRESION_NO_DISPONIBLE = "IMPRESION_NO_DISPONIBLE";

export type VentaErrorCode =
  | typeof VENTA_NO_ENCONTRADO
  | typeof VENTA_INMUTABLE
  | typeof CONCURRENCIA_CONFLICTO
  | typeof LINEAS_VACIAS
  | typeof LINEA_INVALIDA
  | typeof PRODUCTO_NO_ENCONTRADO
  | typeof PRODUCTO_INACTIVO
  | typeof TASA_ITBIS_VIGENCIA_FALTA
  | typeof DESCUENTO_EXCEDE_MAXIMO
  | typeof DESCUENTO_EXCEDE_BASE
  | typeof DESCUENTO_INVALIDO
  | typeof DESCUENTO_NO_AUTORIZADO
  | typeof CLIENTE_NO_ENCONTRADO
  | typeof CLIENTE_INACTIVO
  | typeof NCF_AGOTADA
  | typeof NCF_VENCIDA
  | typeof NCF_SEC_INEXISTENTE
  | typeof FACTURA_AUTOMATICA_FALTA
  | typeof STOCK_INSUFICIENTE_BLOQUEO
  | typeof STOCK_MAXIMO_EXCEDIDO
  | typeof CREDITO_RECHAZADO
  | typeof CAMBIO_INVALIDO
  | typeof DEVOLUCION_FUERA_DE_PLAZO
  | typeof CANTIDAD_EXCEDE_ORIGINAL
  | typeof FACTURA_NO_VIGENTE
  | typeof FACTURA_NO_ENCONTRADA
  | typeof VENTA_NO_CONFIRMADA
  | typeof DEVOLUCION_YA_REGISTRADA
  | typeof FECHA_VENTA_FUTURA
  | typeof FECHA_VENTA_RETROACTIVA_EXCEDIDA
  | typeof EDICION_DESCUENTO_NO_DISPONIBLE
  | typeof RECIBO_B01_CLIENTE_INCOMPLETO
  | typeof IMPRESION_NO_DISPONIBLE;

const MESSAGES: Record<VentaErrorCode, string> = {
  [VENTA_NO_ENCONTRADO]: "La venta no existe en la empresa",
  [VENTA_INMUTABLE]: "La venta no puede editarse en su estado actual",
  [CONCURRENCIA_CONFLICTO]:
    "Otro usuario modificó la venta; recargue y reintente",
  [LINEAS_VACIAS]: "La venta debe contener al menos una línea",
  [LINEA_INVALIDA]: "La línea de venta es inválida",
  [PRODUCTO_NO_ENCONTRADO]: "El producto no existe en la empresa",
  [PRODUCTO_INACTIVO]: "El producto está inactivo",
  [TASA_ITBIS_VIGENCIA_FALTA]:
    "No hay una tasa de ITBIS vigente para el producto en la fecha de la venta",
  [DESCUENTO_EXCEDE_MAXIMO]:
    "El descuento supera el máximo permitido por la configuración",
  [DESCUENTO_EXCEDE_BASE]: "El descuento supera la base aplicable",
  [DESCUENTO_INVALIDO]: "El descuento es inválido",
  [DESCUENTO_NO_AUTORIZADO]:
    "Solo un administrador puede aplicar un descuento",
  [CLIENTE_NO_ENCONTRADO]: "El cliente no existe en la empresa",
  [CLIENTE_INACTIVO]: "El cliente está inactivo",
  [NCF_AGOTADA]: "El rango de secuencias NCF está agotado; no se puede confirmar la venta",
  [NCF_VENCIDA]: "El rango de secuencias NCF está vencido; no se puede confirmar la venta",
  [NCF_SEC_INEXISTENTE]:
    "No hay una secuencia NCF activa configurada para esta empresa y tipo",
  [FACTURA_AUTOMATICA_FALTA]:
    "La empresa no tiene facturación automática; active el parámetro para confirmar la venta",
  [STOCK_INSUFICIENTE_BLOQUEO]:
    "No hay suficiente existencias en la sucursal para confirmar la venta",
  [STOCK_MAXIMO_EXCEDIDO]:
    "La operación dejaría la existencia por encima del máximo permitido (999,999,999.999)",
  [CREDITO_RECHAZADO]:
    "No se puede confirmar esta venta a crédito con su usuario; solicítelo a un administrador",
  [CAMBIO_INVALIDO]:
    "El monto recibido debe ser igual o mayor al total de la venta.",
  [DEVOLUCION_FUERA_DE_PLAZO]:
    "La devolución excede el plazo máximo permitido desde la fecha de la factura",
  [CANTIDAD_EXCEDE_ORIGINAL]:
    "La cantidad a devolver excede la cantidad original de la factura",
  [FACTURA_NO_VIGENTE]:
    "La factura original no está vigente; no se puede devolver",
  [VENTA_NO_CONFIRMADA]:
    "La venta original no está confirmada; no se puede devolver",
  [DEVOLUCION_YA_REGISTRADA]:
    "La devolución ya fue registrada para esta factura; no se puede emitir una nota de crédito duplicada",
  [FACTURA_NO_ENCONTRADA]: "Factura no encontrada",
  [FECHA_VENTA_FUTURA]: "La fecha de la venta no puede ser futura",
  [FECHA_VENTA_RETROACTIVA_EXCEDIDA]:
    "La fecha de la venta supera el horizonte retroactivo permitido",
  [EDICION_DESCUENTO_NO_DISPONIBLE]:
    "Los borradores con descuento no se pueden re-editar aquí (el porcentaje no es recuperable); cancele y vuelva a crear",
  [RECIBO_B01_CLIENTE_INCOMPLETO]:
    "El recibo de crédito fiscal (B01) requiere el nombre y el RNC del cliente",
  [IMPRESION_NO_DISPONIBLE]: "No se pudo enviar el recibo a la impresora",
};

export function messageFor(code: VentaErrorCode): string {
  return MESSAGES[code];
}

/**
 * Typed use-case result: success data or a stable coded error (19-directivas §9).
 * Mirrors `CompraResult` so both sale and purchase surfaces share a shape.
 */
export type VentaResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly code: VentaErrorCode;
      readonly message: string;
    };

/**
 * A draft-save warning. `STOCK_INSUFICIENTE` is a WARNING, never an error: the
 * draft still saves while availability is short at the branch (spec R-V9). The
 * authoritative block happens at 5c confirm inside the transaction.
 */
export interface StockWarning {
  readonly code: "STOCK_INSUFICIENTE";
  readonly productoId: number;
  /** Branch availability as a `Decimal(12,3)` string. */
  readonly available: string;
  /** Requested quantity as a `Decimal(12,3)` string. */
  readonly requested: string;
}

/**
 * A save result: a {@link VentaResult} plus any non-blocking stock warnings.
 * The optional `warnings` never flips `ok` to `false`.
 */
export type VentaSaveResult<T> = VentaResult<T> & {
  readonly warnings?: readonly StockWarning[];
};

/**
 * Known domain violation raised by the infrastructure layer (e.g. the guarded
 * `updateMany` losing a race, or a state read after commit). The application
 * layer catches it and returns a typed result; anything that is NOT a
 * `VentaDomainError` is a defect and propagates.
 */
export class VentaDomainError extends Error {
  readonly code: VentaErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: VentaErrorCode, details?: Record<string, unknown>) {
    super(messageFor(code));
    this.name = "VentaDomainError";
    this.code = code;
    this.details = details;
  }
}
