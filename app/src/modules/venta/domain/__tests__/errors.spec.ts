/**
 * Error-catalog unit tests — the Phase-5c delta (spec R-V13, task 2.1). Pure.
 *
 * `venta.spec.ts` keeps the historical R-V13 length assertion (updated 14→19);
 * THIS file is the focused 5c coverage: it proves the five new confirm codes are
 * real catalog members with Spanish copy, that the two warning channels stay OUT
 * of the error catalog, and — via a `Record<VentaErrorCode, true>` — that the
 * union is exhaustive (tsc rejects any code missing here). No database.
 */

import {
  messageFor,
  NCF_AGOTADA,
  NCF_VENCIDA,
  NCF_SEC_INEXISTENTE,
  FACTURA_AUTOMATICA_FALTA,
  STOCK_INSUFICIENTE_BLOQUEO,
  STOCK_MAXIMO_EXCEDIDO,
  CREDITO_RECHAZADO,
  CAMBIO_INVALIDO,
  IMPRESION_NO_DISPONIBLE,
  FECHA_VENTA_FUTURA,
  FECHA_VENTA_RETROACTIVA_EXCEDIDA,
  type VentaErrorCode,
} from "../errors";

describe("venta error catalog — 5c confirm delta (R-V13 / R-V15)", () => {
  // Exhaustiveness guard: adding a member to `VentaErrorCode` without a key here
  // is a COMPILE error, so this object is a machine-checked catalog census.
  const CENSUS: Record<VentaErrorCode, true> = {
    VENTA_NO_ENCONTRADO: true,
    RECIBO_B01_CLIENTE_INCOMPLETO: true,
    VENTA_INMUTABLE: true,
    CONCURRENCIA_CONFLICTO: true,
    LINEAS_VACIAS: true,
    LINEA_INVALIDA: true,
    PRODUCTO_NO_ENCONTRADO: true,
    PRODUCTO_INACTIVO: true,
    TASA_ITBIS_VIGENCIA_FALTA: true,
    DESCUENTO_EXCEDE_MAXIMO: true,
    DESCUENTO_EXCEDE_BASE: true,
    DESCUENTO_INVALIDO: true,
    DESCUENTO_NO_AUTORIZADO: true,
    CLIENTE_NO_ENCONTRADO: true,
    CLIENTE_INACTIVO: true,
    NCF_AGOTADA: true,
    NCF_VENCIDA: true,
    NCF_SEC_INEXISTENTE: true,
    FACTURA_AUTOMATICA_FALTA: true,
    STOCK_INSUFICIENTE_BLOQUEO: true,
    // Phase-5d return delta (task 1.5: 601-604).
    DEVOLUCION_FUERA_DE_PLAZO: true,
    CANTIDAD_EXCEDE_ORIGINAL: true,
    FACTURA_NO_VIGENTE: true,
    FACTURA_NO_ENCONTRADA: true,
    VENTA_NO_CONFIRMADA: true,
    // Phase-5d idempotency-gate delta (R-D5 amendment: 605).
    DEVOLUCION_YA_REGISTRADA: true,
    // F5 sale-date band delta (audit v2r-11).
    FECHA_VENTA_FUTURA: true,
    FECHA_VENTA_RETROACTIVA_EXCEDIDA: true,
    // L6 additive stock-ceiling delta: the shared repository guard's stable
    // code, mapped to venta's own copy by the confirmed-cancel reposition and
    // the VENDIBLE return (both THROW it so the transaction rolls back).
    STOCK_MAXIMO_EXCEDIDO: true,
    // Board 02 remediation: promoted from an ad-hoc PosScreen UI code into
    // the frozen catalog (discounted drafts are view/cancel only, ADR-018).
    EDICION_DESCUENTO_NO_DISPONIBLE: true,
    // Audit PR-3 role exposure (S2b): the ONE neutral rejection a caller
    // outside ROLES_COBROS receives instead of a specific credit-gate code.
    CREDITO_RECHAZADO: true,
    // venta-cambio-monto-recibido D2: tendered amount rejected PRE-CONSUME.
    CAMBIO_INVALIDO: true,
    // Audit M6 (2026-12-24): the ONE code for TCP printer transport failures.
    IMPRESION_NO_DISPONIBLE: true,
  };

  it("carries exactly 33 stable codes (32 + the audit M6 delta IMPRESION_NO_DISPONIBLE)", () => {
    expect(Object.keys(CENSUS)).toHaveLength(33);
  });

  it("exposes IMPRESION_NO_DISPONIBLE with its stable value and Spanish copy", () => {
    expect(IMPRESION_NO_DISPONIBLE).toBe("IMPRESION_NO_DISPONIBLE");
    expect(messageFor(IMPRESION_NO_DISPONIBLE)).toBe(
      "No se pudo enviar el recibo a la impresora",
    );
  });

  it("exposes CAMBIO_INVALIDO with its stable value and Spanish copy", () => {
    expect(CAMBIO_INVALIDO).toBe("CAMBIO_INVALIDO");
    expect(messageFor(CAMBIO_INVALIDO)).toBe(
      "El monto recibido debe ser igual o mayor al total de la venta.",
    );
  });

  it("exposes the restricted-role credit rejection with neutral, figure-free copy", () => {
    expect(CREDITO_RECHAZADO).toBe("CREDITO_RECHAZADO");
    expect(messageFor(CREDITO_RECHAZADO)).toBe(
      "No se puede confirmar esta venta a crédito con su usuario; solicítelo a un administrador",
    );
    // Neutral by construction (JD risk 5): no figure and no mora/limit/
    // not-enabled distinction, so the copy cannot become a hint channel.
    expect(messageFor(CREDITO_RECHAZADO)).not.toMatch(/\d/);
  });

  it("exposes the stock-ceiling code with venta's own copy (never inventario's)", () => {
    expect(STOCK_MAXIMO_EXCEDIDO).toBe("STOCK_MAXIMO_EXCEDIDO");
    expect(messageFor(STOCK_MAXIMO_EXCEDIDO)).toBe(
      "La operación dejaría la existencia por encima del máximo permitido (999,999,999.999)",
    );
  });

  it("exposes the five confirm codes with distinct stable values", () => {
    expect(NCF_AGOTADA).toBe("NCF_AGOTADA");
    expect(NCF_VENCIDA).toBe("NCF_VENCIDA");
    expect(NCF_SEC_INEXISTENTE).toBe("NCF_SEC_INEXISTENTE");
    expect(FACTURA_AUTOMATICA_FALTA).toBe("FACTURA_AUTOMATICA_FALTA");
    expect(STOCK_INSUFICIENTE_BLOQUEO).toBe("STOCK_INSUFICIENTE_BLOQUEO");
  });

  it("exposes the F5 sale-date band codes with distinct stable values and copy", () => {
    expect(FECHA_VENTA_FUTURA).toBe("FECHA_VENTA_FUTURA");
    expect(FECHA_VENTA_RETROACTIVA_EXCEDIDA).toBe("FECHA_VENTA_RETROACTIVA_EXCEDIDA");
    expect(messageFor(FECHA_VENTA_FUTURA)).toBe("La fecha de la venta no puede ser futura");
    expect(messageFor(FECHA_VENTA_RETROACTIVA_EXCEDIDA)).toMatch(/horizonte retroactivo/);
  });

  it("gives every catalog code a non-empty Spanish message (incl. the new five)", () => {
    for (const code of Object.keys(CENSUS) as VentaErrorCode[]) {
      expect(messageFor(code)).toMatch(/\S/);
    }
  });

  it("keeps the two warning channels OUT of the error catalog", () => {
    const catalogo = new Set<string>(Object.keys(CENSUS));
    // Draft-save warning and the 90% NCF threshold are WARNING codes, never errors.
    expect(catalogo.has("STOCK_INSUFICIENTE")).toBe(false);
    expect(catalogo.has("NCF_UMBRAL_90")).toBe(false);
  });
});
