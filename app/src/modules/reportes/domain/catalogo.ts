/**
 * Reportes domain — the report CATALOG: stable ids, families and display labels.
 *
 * Pure data. No framework imports. The `/reportes` selector and the deep-link contract
 * (`?reporte=<id>`) both key off {@link ReporteId}, so the URL, the selector UI and the
 * role-gate share ONE enumerable source of truth — a report id is never a free string
 * typed at a call site. `esReporteId` is the transport guard the URL mapper uses to drop
 * an unknown `reporte` value before it ever reaches an action.
 *
 * Slice A lands the DASHBOARD and the shell; the operational/financial/fiscal ids below
 * are the stable selectors the later slices (B–E) wire their panels to — declaring them
 * here keeps the deep-link contract frozen from PR 1, exactly as design "File Changes"
 * and proposal Routes intend.
 */

/** Every report family. Drives the selector's grouping and the role matrix keys. */
export const FAMILIA_REPORTE = {
  DASHBOARD: "DASHBOARD",
  OPERACIONAL: "OPERACIONAL",
  FINANCIERO: "FINANCIERO",
  COMPARATIVO: "COMPARATIVO",
  RENTABILIDAD: "RENTABILIDAD",
  FISCAL: "FISCAL",
} as const;
export type FamiliaReporte =
  (typeof FAMILIA_REPORTE)[keyof typeof FAMILIA_REPORTE];

/** Stable report identifiers — the `?reporte=` value. Frozen; never a free string. */
export const REPORTE_ID = {
  DASHBOARD: "dashboard",
  VENTAS: "ventas",
  PRODUCTOS: "productos",
  INVENTARIO: "inventario",
  FACTURAS: "facturas",
  CXC: "cxc",
  CXP: "cxp",
  COMPARATIVA: "comparativa",
  RENTABILIDAD: "rentabilidad",
  ITBIS: "itbis",
  IT1: "it1",
  DGII_606: "dgii-606",
  DGII_607: "dgii-607",
  DGII_608: "dgii-608",
} as const;
export type ReporteId = (typeof REPORTE_ID)[keyof typeof REPORTE_ID];

const IDS = new Set<string>(Object.values(REPORTE_ID));

/** True when `valor` is a known report id (transport guard for the URL mapper). */
export function esReporteId(valor: unknown): valor is ReporteId {
  return typeof valor === "string" && IDS.has(valor);
}

/** One catalog entry: an id, its family and the Spanish selector label. */
export interface EntradaCatalogo {
  readonly id: ReporteId;
  readonly familia: FamiliaReporte;
  readonly etiqueta: string;
}

/**
 * The selector catalog in display order. The DASHBOARD entry is the home tile (slice A);
 * the rest are the reports slices B–E attach panels to. Only DASHBOARD is `DISPONIBLES`
 * in slice A — the shell renders an honest "próximamente" for a not-yet-wired id so the
 * deep-link and selector contract is real before every panel exists.
 */
export const CATALOGO_REPORTES: readonly EntradaCatalogo[] = [
  { id: REPORTE_ID.DASHBOARD, familia: FAMILIA_REPORTE.DASHBOARD, etiqueta: "Panel de control" },
  { id: REPORTE_ID.VENTAS, familia: FAMILIA_REPORTE.OPERACIONAL, etiqueta: "Ventas por período" },
  { id: REPORTE_ID.PRODUCTOS, familia: FAMILIA_REPORTE.OPERACIONAL, etiqueta: "Productos vendidos" },
  { id: REPORTE_ID.INVENTARIO, familia: FAMILIA_REPORTE.OPERACIONAL, etiqueta: "Inventario valorizado" },
  { id: REPORTE_ID.FACTURAS, familia: FAMILIA_REPORTE.OPERACIONAL, etiqueta: "Estado de facturas" },
  { id: REPORTE_ID.CXC, familia: FAMILIA_REPORTE.FINANCIERO, etiqueta: "Cuentas por cobrar (CxC)" },
  { id: REPORTE_ID.CXP, familia: FAMILIA_REPORTE.FINANCIERO, etiqueta: "Cuentas por pagar (CxP)" },
  { id: REPORTE_ID.COMPARATIVA, familia: FAMILIA_REPORTE.COMPARATIVO, etiqueta: "Comparativa de períodos" },
  { id: REPORTE_ID.RENTABILIDAD, familia: FAMILIA_REPORTE.RENTABILIDAD, etiqueta: "Rentabilidad por producto" },
  { id: REPORTE_ID.ITBIS, familia: FAMILIA_REPORTE.FISCAL, etiqueta: "Resumen ITBIS" },
  { id: REPORTE_ID.IT1, familia: FAMILIA_REPORTE.FISCAL, etiqueta: "IT-1 (casillas)" },
  { id: REPORTE_ID.DGII_606, familia: FAMILIA_REPORTE.FISCAL, etiqueta: "DGII 606 (compras)" },
  { id: REPORTE_ID.DGII_607, familia: FAMILIA_REPORTE.FISCAL, etiqueta: "DGII 607 (ventas)" },
  { id: REPORTE_ID.DGII_608, familia: FAMILIA_REPORTE.FISCAL, etiqueta: "DGII 608 (anulados)" },
];

/**
 * Report ids live in slice A (dashboard only). The `/reportes` shell renders a data
 * panel for these and a "próximamente" for the rest, keeping the selector honest.
 */
export const REPORTES_DISPONIBLES_SLICE_A: readonly ReporteId[] = [
  REPORTE_ID.DASHBOARD,
];

/**
 * Report ids wired in slice B (the operational fleet + live CSV). The selector marks these
 * "disponible" (no `·` próxima marker) and the shell renders a real data panel + export for
 * them; slices C–E extend this same set as their panels land.
 */
export const REPORTES_OPERATIVOS_SLICE_B: readonly ReporteId[] = [
  REPORTE_ID.VENTAS,
  REPORTE_ID.PRODUCTOS,
  REPORTE_ID.INVENTARIO,
  REPORTE_ID.FACTURAS,
];

/**
 * Report ids wired in slice C (the financial fleet: CxC aging, CxP, comparativa + their live CSV).
 * A Cobrador sees only `CXC` (the others deny server-side, FIN-3); the selector marks these
 * "disponible" and the shell renders a real data panel + export for them.
 */
export const REPORTES_FINANCIEROS_SLICE_C: readonly ReporteId[] = [
  REPORTE_ID.CXC,
  REPORTE_ID.CXP,
  REPORTE_ID.COMPARATIVA,
];

/**
 * Report ids wired in slice D (rentabilidad por producto + its live CSV carrying the REN-3
 * cost-basis disclaimer). Administrador-only (proposal decision 5); the selector marks these
 * "disponible" and the shell renders a real data panel + export for it.
 */
export const REPORTES_RENTABILIDAD_SLICE_D: readonly ReporteId[] = [
  REPORTE_ID.RENTABILIDAD,
];

/**
 * Report ids wired in slice E (the fiscal fleet: ITBIS summary + IT-1 casilla worksheet with their
 * CSV, plus the DGII 606/607/608 TXT exporters). All Administrador-only (proposal decision 5). The
 * ITBIS/IT-1 panels render a data summary + a CSV "Exportar"; the 606/607/608 panels render a period
 * selector + a DGII TXT download link (which re-runs the SAME gate server-side, EXP-4). U1–U5 are
 * pre-validation acceptance gates the panel surfaces as a pending-tool-validation notice.
 */
export const REPORTES_FISCALES_SLICE_E: readonly ReporteId[] = [
  REPORTE_ID.ITBIS,
  REPORTE_ID.IT1,
  REPORTE_ID.DGII_606,
  REPORTE_ID.DGII_607,
  REPORTE_ID.DGII_608,
];

const REPORTES_IMPLEMENTADOS = new Set<string>([
  ...REPORTES_DISPONIBLES_SLICE_A,
  ...REPORTES_OPERATIVOS_SLICE_B,
  ...REPORTES_FINANCIEROS_SLICE_C,
  ...REPORTES_RENTABILIDAD_SLICE_D,
  ...REPORTES_FISCALES_SLICE_E,
]);

/** True when a report's panel is wired (dashboard + slice-B/C operational+financial + slice-D rentabilidad). */
export function esReporteImplementado(id: ReporteId): boolean {
  return REPORTES_IMPLEMENTADOS.has(id);
}

/** The catalog entry for an id, or `undefined` when unknown. */
export function entradaDeCatalogo(id: ReporteId): EntradaCatalogo | undefined {
  return CATALOGO_REPORTES.find((e) => e.id === id);
}

/** Stable ids of the selector categories (client state only; never a URL param). */
export const CATEGORIA_REPORTE_ID = {
  VENTAS_PRODUCTOS: "ventas-productos",
  INVENTARIO: "inventario",
  COBROS_PAGOS: "cobros-pagos",
  ANALISIS: "analisis",
  FISCAL: "fiscal",
} as const;
export type CategoriaReporteId =
  (typeof CATEGORIA_REPORTE_ID)[keyof typeof CATEGORIA_REPORTE_ID];

/** One selector category: its label, a one-sentence plain subtitle and its report ids. */
export interface CategoriaReporte {
  readonly id: CategoriaReporteId;
  readonly etiqueta: string;
  readonly subtitulo: string;
  readonly ids: readonly ReporteId[];
}

/**
 * The selector categories in display order. Every catalog id belongs to exactly one
 * category (pinned by a domain test). Presentation grouping only: it grants nothing, the
 * role gate stays in `roles.ts` and, authoritatively, in the server actions.
 */
export const CATEGORIAS_REPORTE: readonly CategoriaReporte[] = [
  {
    id: CATEGORIA_REPORTE_ID.VENTAS_PRODUCTOS,
    etiqueta: "Ventas y productos",
    subtitulo: "Lo que vendiste y lo que más se vende.",
    ids: [REPORTE_ID.VENTAS, REPORTE_ID.PRODUCTOS, REPORTE_ID.FACTURAS],
  },
  {
    id: CATEGORIA_REPORTE_ID.INVENTARIO,
    etiqueta: "Inventario",
    subtitulo: "Cuánta mercancía tienes y cuánto vale.",
    ids: [REPORTE_ID.INVENTARIO],
  },
  {
    id: CATEGORIA_REPORTE_ID.COBROS_PAGOS,
    etiqueta: "Cobros y pagos",
    subtitulo: "Quién te debe y a quién le debes.",
    ids: [REPORTE_ID.CXC, REPORTE_ID.CXP],
  },
  {
    id: CATEGORIA_REPORTE_ID.ANALISIS,
    etiqueta: "Análisis",
    subtitulo: "Tendencias, comparaciones y ganancia.",
    ids: [REPORTE_ID.DASHBOARD, REPORTE_ID.COMPARATIVA, REPORTE_ID.RENTABILIDAD],
  },
  {
    id: CATEGORIA_REPORTE_ID.FISCAL,
    etiqueta: "Impuestos (DGII)",
    subtitulo: "ITBIS, IT-1 y formatos DGII.",
    ids: [
      REPORTE_ID.ITBIS,
      REPORTE_ID.IT1,
      REPORTE_ID.DGII_606,
      REPORTE_ID.DGII_607,
      REPORTE_ID.DGII_608,
    ],
  },
];

/** The category that owns a report id (`undefined` only for an id outside the catalog). */
export function categoriaDeReporte(id: ReporteId): CategoriaReporte | undefined {
  return CATEGORIAS_REPORTE.find((c) => c.ids.includes(id));
}
