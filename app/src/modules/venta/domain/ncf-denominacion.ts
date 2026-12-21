/**
 * Denomination printed for each NCF type (DGII 254-06 Art. 7). Single source for
 * the browser-print invoice and the 80mm receipt layout — never re-embed it.
 */
export const DENOMINACION_POR_TIPO: Record<string, string> = {
  B01: "Factura de Crédito Fiscal",
  B02: "Factura de Consumo",
};
