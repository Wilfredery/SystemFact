"use server";

import { createClient } from "@/lib/supabase/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { ReporteDomainError } from "../domain/errors";
import type { DashboardVista } from "../domain/dashboard";
import { consultarDashboard } from "../application/consultar-dashboard";
import {
  normalizarFiltro,
  type ReporteFiltro,
  type ReporteFiltroEntrada,
} from "../domain/reporte-filtro";
import type { Pagina, ReportResult } from "../domain/reporte-resultado";
import type {
  EstadoFacturaCelda,
  InventarioValorizadoFila,
  ProductoVendidoFila,
  VentasPeriodoFila,
} from "../domain/operacional";
import {
  consultarEstadoFacturas,
  consultarInventarioValorizado,
  consultarProductosVendidos,
  consultarVentasPorPeriodo,
} from "../application/operacional";
import { consultarCxcAging } from "../application/cxc-aging";
import { consultarComparativa, consultarCxP } from "../application/financiero";
import { consultarRentabilidad } from "../application/rentabilidad";
import {
  consultarCasillasIT1,
  consultarResumenITBIS,
  esReporteTxtFiscal,
  generarTxtReporte,
} from "../application/fiscal";
import { esReporteId } from "../domain/catalogo";
import { REPORTE_NO_AUTORIZADO, messageFor } from "../domain/errors";
import type { CasillasIT1, ResumenITBIS } from "../domain/fiscal";
import type { CxcAgingFila } from "../domain/aging";
import type { ComparativaFila, CxpFila } from "../domain/financiero";
import type { RentabilidadFila } from "../domain/margen";
import {
  SESION_INVALIDA,
  VALIDATION_ERROR,
  mensajeTransporte,
  zDashboardInput,
  zReporteFiltroInput,
} from "./validations";
import { type ActionResult, fail, ok } from "./shared";

/** The tenant context comes from the Supabase session (auth read), not the DB. */
async function resolverCtx() {
  const supabase = await createClient();
  return getCurrentTenantContext(supabase);
}

/**
 * Reportes Server Action — thin HTTP adapter for the role-aware dashboard (DB-1..DB-6).
 *
 * The whole action is the SAME three steps and NOTHING more (zero business logic), mirroring
 * `auditoria/http/actions.ts` and `cobros/http/actions.ts`:
 *   1. Zod-parse the payload → stable `VALIDATION_ERROR` on a bad SHAPE (the dashboard has
 *      no business filter, so this is a no-op guard the later report actions share).
 *   2. Resolve the tenant context from the Supabase session — an AUTH read, not tenant-DB
 *      access, so it precedes the wrapper (venta/devolucion convention).
 *   3. Inside `withTenantTransaction`: delegate to the `consultarDashboard` use case, which
 *      owns the server-side role gate (DB-2 — it refuses an unauthorized actor BEFORE any
 *      aggregate and applies the ratified company-wide widen for Admin, DB-4) and forward
 *      its typed result.
 *
 * A consultation writes NO audit event (DB-6): there is no `registrarEventoAuditoria` call
 * anywhere in the reportes module — reading a report is not a significant write. Every read
 * is tenant-pinned + RLS-scoped inside the wrapper (DB-3), and business errors cross ONLY through
 * the typed ActionResult's stable catalog codes - unexpected Prisma/DB failures are rethrown
 * untranslated and redacted to a generic error by the Next production action boundary (AGENTS.md
 * "Never expose stack traces or internal Prisma errors"). No `withTenantTransaction` call sits outside a
 * wrapper, so the project-local ESLint rule `systemfact/server-action-must-wrap-tenant`
 * passes.
 */

/**
 * Loads the current SD-period dashboard for the acting user. The role gate, the admin
 * company-wide widen and the CxC reuse all live in the use case; this adapter only wires
 * session → tenant transaction → delegation.
 */
export async function consultarDashboardAction(
  input?: unknown,
): Promise<ActionResult<DashboardVista>> {
  const parsed = zDashboardInput.safeParse(input ?? {});
  if (!parsed.success) {
    return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));
  }

  const ctx = await resolverCtx();
  if (ctx === null) {
    return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const result = await consultarDashboard(tx, ctx, {});
    if (!result.ok) return fail(result.code, result.message);
    return ok(result.data);
  }, { suscripcion: "omitir" });
}

/**
 * The shared operational-consultation adapter (OP-6). The WHOLE flow is transport + wiring,
 * zero business logic:
 *   1. Zod-parse the transport shape (a `YYYY-MM-DD` SD date, positive-int page/sucursalId).
 *   2. `normalizarFiltro` (the shared DB-5 domain contract) resolves the SD window, presets,
 *      the 25/100 clamp and REJECTS a `desde > hasta` range with `REPORTE_VALIDACION` —
 *      BEFORE the tenant transaction opens, so an invalid range never queries (OP-6).
 *   3. Resolve the session ctx, then inside `withTenantTransaction` delegate to the report
 *      use case (which owns the server-side role gate + admin widen, DB-2/DB-4) and forward
 *      its typed `Pagina`. Only stable catalog codes cross this boundary; a Prisma/DB error
 *      PROPAGATES to the Next action layer and is never translated into a business code here.
 */
async function consultarReporteOperativo<T>(
  input: unknown,
  usarCaso: (
    tx: PrismaTx,
    ctx: TenantCtx,
    filtro: ReporteFiltro,
  ) => Promise<ReportResult<Pagina<T>>>,
): Promise<ActionResult<Pagina<T>>> {
  const parsed = zReporteFiltroInput.safeParse(input ?? {});
  if (!parsed.success) {
    return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));
  }

  const entrada: ReporteFiltroEntrada = parsed.data;
  let filtro: ReporteFiltro;
  try {
    filtro = normalizarFiltro(entrada);
  } catch (e) {
    if (e instanceof ReporteDomainError) {
      return fail(e.code, e.message);
    }
    throw e;
  }

  const ctx = await resolverCtx();
  if (ctx === null) {
    return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const result = await usarCaso(tx, ctx, filtro);
    if (!result.ok) return fail(result.code, result.message);
    return ok(result.data);
  }, { suscripcion: "omitir" });
}

/** OP-1 — Ventas por período (confirmed sales grouped by SD calendar day). */
export async function consultarVentasPorPeriodoAction(
  input?: unknown,
): Promise<ActionResult<Pagina<VentasPeriodoFila>>> {
  return consultarReporteOperativo(input, consultarVentasPorPeriodo);
}

/** OP-2 — Productos más/menos vendidos (units-ranked, monto secondary). */
export async function consultarProductosVendidosAction(
  input?: unknown,
): Promise<ActionResult<Pagina<ProductoVendidoFila>>> {
  return consultarReporteOperativo(input, consultarProductosVendidos);
}

/** OP-3 — Inventario actual / valorizado por sucursal. */
export async function consultarInventarioValorizadoAction(
  input?: unknown,
): Promise<ActionResult<Pagina<InventarioValorizadoFila>>> {
  return consultarReporteOperativo(input, consultarInventarioValorizado);
}

/** OP-4 — Estado de facturas (estado × tipoNcf grid + derived payment state). */
export async function consultarEstadoFacturasAction(
  input?: unknown,
): Promise<ActionResult<Pagina<EstadoFacturaCelda>>> {
  return consultarReporteOperativo(input, consultarEstadoFacturas);
}

/**
 * FIN-1/FIN-2 — CxC aging (canonical reuse + bucket summary). The SAME
 * {@link consultarReporteOperativo} adapter runs the pre-transaction `normalizarFiltro` (an invalid
 * range never queries) and delegates to the aging use case, which owns the CxC role gate + the
 * Admin company-wide widen / branch-pin / Cobrador own-branch scope (FIN-1, FIN-3).
 */
export async function consultarCxcAgingAction(
  input?: unknown,
): Promise<ActionResult<Pagina<CxcAgingFila>>> {
  return consultarReporteOperativo(input, consultarCxcAging);
}

/** FIN-4 — CxP derived outstanding balances (Administrador-only; a Cobrador is denied). */
export async function consultarCxPAction(
  input?: unknown,
): Promise<ActionResult<Pagina<CxpFila>>> {
  return consultarReporteOperativo(input, consultarCxP);
}

/** FIN-5 — analytical comparativa, current vs the immediately-preceding equal-length SD window. */
export async function consultarComparativaAction(
  input?: unknown,
): Promise<ActionResult<Pagina<ComparativaFila>>> {
  return consultarReporteOperativo(input, consultarComparativa);
}

/**
 * REN-1/REN-2 — Rentabilidad por producto (Administrador-only). The SAME
 * {@link consultarReporteOperativo} adapter runs the pre-transaction `normalizarFiltro` (an invalid
 * range never queries) and delegates to the use case, which owns the role gate + company-wide widen
 * and the current-cost margin math (with the REN-3 limitation surfaced by the panel + CSV).
 */
export async function consultarRentabilidadAction(
  input?: unknown,
): Promise<ActionResult<Pagina<RentabilidadFila>>> {
  return consultarReporteOperativo(input, consultarRentabilidad);
}

/**
 * FIS-1 — the per-period ITBIS summary (Administrador-only). A bespoke adapter: the ITBIS/IT-1
 * screens render a DECIMAL SUMMARY (not a paginated `Pagina`), so they share the SAME transport
 * pre-check flow (`zReporteFiltroInput` → `normalizarFiltro`, which rejects an invalid range with
 * `REPORTE_VALIDACION` BEFORE any query — OP-6) and the same `withTenantTransaction` + role gate
 * (DB-2), but delegate to the fiscal use case that returns a summary object. The DGII 606/607/608
 * TXT export does NOT go through a Server Action — it is the `/reportes/exportar-txt` route (a file
 * response, EXP-3), which re-runs the SAME gate server-side (EXP-4).
 */
async function consultarReporteFiscal<T>(
  input: unknown,
  usarCaso: (
    tx: PrismaTx,
    ctx: TenantCtx,
    filtro: ReporteFiltro,
  ) => Promise<ReportResult<T>>,
): Promise<ActionResult<T>> {
  const parsed = zReporteFiltroInput.safeParse(input ?? {});
  if (!parsed.success) {
    return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));
  }
  let filtro: ReporteFiltro;
  try {
    filtro = normalizarFiltro(parsed.data);
  } catch (e) {
    if (e instanceof ReporteDomainError) return fail(e.code, e.message);
    throw e;
  }
  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  return withTenantTransaction(ctx, async (tx) => {
    const result = await usarCaso(tx, ctx, filtro);
    if (!result.ok) return fail(result.code, result.message);
    return ok(result.data);
  }, { suscripcion: "omitir" });
}

/** FIS-1 — ITBIS summary consult. */
export async function consultarResumenITBISAction(
  input?: unknown,
): Promise<ActionResult<ResumenITBIS>> {
  return consultarReporteFiscal(input, consultarResumenITBIS);
}

/** FIS-2 — IT-1 casilla worksheet consult (a summary, never a TXT). */
export async function consultarCasillasIT1Action(
  input?: unknown,
): Promise<ActionResult<CasillasIT1>> {
  return consultarReporteFiscal(input, consultarCasillasIT1);
}

/**
 * FIS-6 — how many TXT files a DGII period splits into (606/607/608). A read-only adapter over the
 * SAME dispatcher the `/reportes/exportar-txt` route calls (`generarTxtReporte`), so the count carries
 * the identical role gate, widen and predicate as the download itself (EXP-4); the panel uses it to link
 * every part. An id that is not a DGII TXT format is denied before any read.
 */
export async function consultarCantidadArchivosTxtDgiiAction(
  reporte: unknown,
  input?: unknown,
): Promise<ActionResult<{ readonly cantidadArchivos: number }>> {
  if (!esReporteId(reporte) || !esReporteTxtFiscal(reporte)) {
    return fail(REPORTE_NO_AUTORIZADO, messageFor(REPORTE_NO_AUTORIZADO));
  }
  return consultarReporteFiscal(input, async (tx, ctx, filtro) => {
    const result = await generarTxtReporte(tx, ctx, reporte, filtro);
    if (!result.ok) return result;
    return { ok: true, data: { cantidadArchivos: result.data.cantidadArchivos } };
  });
}
