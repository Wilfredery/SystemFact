/**
 * Venta application use cases (PR-2).
 *
 * Thin orchestrators over the pure domain calculators and the venta repository:
 * they resolve the client (R-V10), prepare/validate the lines through the shared
 * {@link prepararLineasVenta} pipeline (rates, validity, admin+cap discounts,
 * config hard-fail, stock warnings), then perform ONE guarded write + ONE audit
 * row inside the caller's `withTenantTransaction`. No business logic lives here;
 * no `prisma.*` call is made directly (ADR-013: data access only via infra).
 *
 * 5b lifecycle is DRAFT-FIRST: `crearVenta` produces a `BORRADOR`, `actualizarVenta`
 * replaces all lines while still `BORRADOR` (guarded), and `cancelarVenta` moves
 * `BORRADOR → CANCELADA` (guarded). Nothing here confirms or touches NCF/stock.
 *
 * F5 remediation of audit v2r-11: BOTH save paths first run
 * {@link validarFechaVentaEnTx}, which bounds the wire `fecha` to
 * `hoy_SD − horizonteDias … hoy_SD` against the SERVER clock. The value used to
 * be persisted verbatim after a mere parseability check, letting a client shift
 * the B04 return-window anchor and every period attribution.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { PAGINA_MAXIMA } from "@/lib/paginacion";
import { registrarReposicionCancelacion } from "@/modules/inventario/application/registrar-salidas-venta";
import {
  InventarioDomainError,
  STOCK_MAXIMO_EXCEDIDO as INVENTARIO_STOCK_MAXIMO_EXCEDIDO,
} from "@/modules/inventario/domain/errors";
import { leerPriorNCsPorFacturaEnTx } from "@/modules/devolucion/infrastructure/devolucion-repository";
import { calcularReposicionNeta } from "../domain/reposicion-neta";
import {
  ESTADO_VENTA,
  DESCUENTO_CERO,
  transicionarCancelarConfirmada,
  type Descuento,
  type EstadoVentaDraft,
  type VentaLineaInput,
} from "../domain/venta";
import {
  VENTA_INMUTABLE,
  VENTA_NO_ENCONTRADO,
  CONCURRENCIA_CONFLICTO,
  DESCUENTO_NO_AUTORIZADO,
  STOCK_MAXIMO_EXCEDIDO,
  messageFor,
  VentaDomainError,
  type StockWarning,
  type VentaErrorCode,
  type VentaResult,
} from "../domain/errors";
import { validarFechaVenta } from "../domain/fecha-venta";
import { leerRetroactivoFechaVentaEnTx } from "../infrastructure/config-repository";
import {
  crearVentaConLineasEnTx,
  actualizarVentaBorradorEnTx,
  reemplazarLineasVentaEnTx,
  cancelarVentaEnTx,
  cancelarVentaConfirmadaEnTx,
  anularFacturaDeVentaEnTx,
  leerFacturaVigenteDeVentaEnTx,
  registrarAuditFacturaEnTx,
  leerVentaParaConfirmarEnTx,
  leerVentaEnTx,
  listarVentasEnTx,
  contarVentasEnTx,
  obtenerVentaDetalleEnTx,
  registrarAuditVentaEnTx,
  tieneRolPermitidoEnTx,
  type ListarVentasFiltro,
  type VentaDetalle,
  type VentaListRow,
} from "../infrastructure/venta-repository";
import { resolverClienteParaVentaEnTx } from "./resolver-cliente-venta";
import { prepararLineasVenta } from "./preparar-lineas-venta";
import {
  type VentaGuardadoSaveResult,
  ventaGuardadoError,
} from "./venta-guardado";

// --- Create ----------------------------------------------------------------

/**
 * R-F5 (audit v2r-11) — the sale-date band gate, shared by create and update so
 * the two paths can never drift.
 *
 * Both bounds come from the SERVER clock: the horizon is read from the tenant
 * config and the wire `fecha` is compared against that same instant, so a stale
 * or hostile client clock cannot widen the band. A `VentaDomainError` (one of the
 * two frozen catalog codes) becomes a typed save result; ANY other throw is a
 * defect and propagates. A missing `RETROACTIVO_FECHA_VENTA_DIAS` row throws
 * `VentaConfigError` and is deliberately NOT caught — a tenant without the
 * parameter has no legal band, and failing loud beats silently defaulting it
 * (AGENTS.md: parameters from DB, never hardcoded constants).
 */
async function validarFechaVentaEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  fecha: Date,
): Promise<{ ok: true } | { ok: false; code: VentaErrorCode; message: string }> {
  const ahora = new Date();
  const horizonteDias = await leerRetroactivoFechaVentaEnTx(tx, ctx.empresaId, ahora);
  try {
    validarFechaVenta(fecha, horizonteDias, ahora);
    return { ok: true };
  } catch (err) {
    if (err instanceof VentaDomainError) {
      return { ok: false, code: err.code, message: err.message };
    }
    throw err;
  }
}

export interface CrearVentaInput {
  /** `null` (contado) resolves to the empresa's Consumidor Final. */
  readonly clienteId: number | null;
  readonly fecha: Date;
  readonly lineas: readonly VentaLineaInput[];
  readonly descuentoCabecera?: Descuento;
}

export interface CrearVentaOutput {
  readonly id: number;
  readonly estado: EstadoVentaDraft;
  readonly total: string;
  readonly subtotalGravado: string;
  readonly subtotalExento: string;
}

export type CrearVentaResult = VentaGuardadoSaveResult<CrearVentaOutput>;

/**
 * VENT-CREATE: persist a `BORRADOR` at the session empresa+branch. The client is
 * resolved first (contado → CF); lines are validated, rates frozen with a
 * validity window, discounts capped against `DESC_MAX` (admin-only) and branch
 * stock shortages surfaced as warnings — all in {@link prepararLineasVenta} and
 * all BEFORE any write. On success: one header + lines insert and one CREAR
 * audit row, in the same transaction.
 */
export async function crearVenta(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: CrearVentaInput,
): Promise<CrearVentaResult> {
  // Earliest possible point: an out-of-band `fecha` is rejected before the client
  // resolution, the batch product read or ANY write. The persisted `fecha` is
  // the anchor of the B04 return window and of period attribution, so this is the
  // only place a sale can be bound.
  const fechaOk = await validarFechaVentaEnTx(tx, ctx, input.fecha);
  if (!fechaOk.ok) return fechaOk;

  const resuelto = await resolverClienteParaVentaEnTx(tx, ctx, input.clienteId);
  if (!resuelto.ok) return resuelto;

  const preparado = await prepararLineasVenta(tx, ctx, {
    lineas: input.lineas,
    descuentoCabecera: input.descuentoCabecera ?? DESCUENTO_CERO,
    fecha: input.fecha,
  });
  if (!preparado.ok) return preparado;
  const { data } = preparado;

  const { id } = await crearVentaConLineasEnTx(tx, ctx, {
    sucursalId: ctx.sucursalId,
    clienteId: resuelto.data.clienteId,
    usuarioId: ctx.usuarioId,
    fecha: input.fecha,
    lineas: data.lineas,
    totales: data.totales,
  });

  await registrarAuditVentaEnTx(tx, ctx, "CREAR", id, null, {
    id,
    estado: ESTADO_VENTA.BORRADOR,
    clienteId: resuelto.data.clienteId,
    total: data.total,
  });

  return {
    ok: true,
    data: {
      id,
      estado: ESTADO_VENTA.BORRADOR,
      total: data.total,
      subtotalGravado: data.subtotalGravado,
      subtotalExento: data.subtotalExento,
    },
    warnings: data.warnings,
  };
}

// --- Update ----------------------------------------------------------------

export interface ActualizarVentaInput {
  readonly id: number;
  /** Full replacement line set (delete-and-reinsert). */
  readonly lineas: readonly VentaLineaInput[];
  /** `undefined` keeps the current client; `null` switches to contado/CF. */
  readonly clienteId?: number | null;
  readonly fecha: Date;
  readonly descuentoCabecera?: Descuento;
}

export type ActualizarVentaResult = VentaGuardadoSaveResult<{
  readonly id: number;
  readonly total: string;
}>;

/**
 * VENT-EDIT: replace all lines (and optionally re-select the client) of a draft,
 * allowed ONLY while it is `BORRADOR`. A non-draft target is `VENTA_INMUTABLE`;
 * the guarded `UPDATE ... WHERE id AND empresaId AND sucursalId AND
 * estado='BORRADOR'` losing a concurrent race returns `CONCURRENCIA_CONFLICTO`
 * with NO line replacement and NO audit (no mixed line-set can persist). Totals
 * recompute from the new lines/rates.
 */
export async function actualizarVenta(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: ActualizarVentaInput,
): Promise<ActualizarVentaResult> {
  const actual = await leerVentaEnTx(tx, ctx, input.id);
  if (actual === null) return ventaGuardadoError(VENTA_NO_ENCONTRADO);
  if (actual.estado !== ESTADO_VENTA.BORRADOR) {
    return ventaGuardadoError(VENTA_INMUTABLE);
  }

  // Client re-selection: undefined keeps the stored client; otherwise resolve
  // (null → contado CF, id → named/active) through the sale resolver.
  const clienteIdAResolver =
    input.clienteId === undefined ? actual.clienteId : input.clienteId;
  const resuelto = await resolverClienteParaVentaEnTx(tx, ctx, clienteIdAResolver);
  if (!resuelto.ok) return resuelto;

  // R-F5: the wire `fecha` drives the ITBIS-rate and DESC_MAX window selection
  // inside `prepararLineasVenta`, so an out-of-band value must be rejected before
  // those parameters are picked (the guarded update itself only writes
  // clienteId + totales; the persisted B04 anchor is bound at CREATE).
  const fechaOk = await validarFechaVentaEnTx(tx, ctx, input.fecha);
  if (!fechaOk.ok) return fechaOk;

  const preparado = await prepararLineasVenta(tx, ctx, {
    lineas: input.lineas,
    descuentoCabecera: input.descuentoCabecera ?? DESCUENTO_CERO,
    fecha: input.fecha,
  });
  if (!preparado.ok) return preparado;
  const { data } = preparado;

  const { updated } = await actualizarVentaBorradorEnTx(
    tx,
    ctx,
    input.id,
    actual.updatedAt,
    { clienteId: resuelto.data.clienteId, totales: data.totales },
  );
  if (!updated) {
    // Lost the guarded race since the read: no lines replaced, no audit.
    return ventaGuardadoError(CONCURRENCIA_CONFLICTO);
  }

  await reemplazarLineasVentaEnTx(tx, ctx.empresaId, input.id, data.lineas);

  await registrarAuditVentaEnTx(tx, ctx, "ACTUALIZAR", input.id, {
    estado: ESTADO_VENTA.BORRADOR,
    clienteId: actual.clienteId,
  }, {
    estado: ESTADO_VENTA.BORRADOR,
    clienteId: resuelto.data.clienteId,
    total: data.total,
  });

  return {
    ok: true,
    data: { id: input.id, total: data.total },
    warnings: data.warnings,
  };
}

// --- Cancel ----------------------------------------------------------------

export interface CancelarVentaInput {
  readonly id: number;
  /** Optional motivo — the draft never had fiscal effect. */
  readonly motivo?: string;
}

export type CancelarVentaResult = VentaResult<{
  readonly id: number;
  readonly estado: EstadoVentaDraft;
}>;

/** Lifecycle cancellation errors are all domain codes; build a typed error. */
function cancelError(
  code:
    | typeof VENTA_NO_ENCONTRADO
    | typeof VENTA_INMUTABLE
    | typeof CONCURRENCIA_CONFLICTO,
): { ok: false; code: VentaErrorCode; message: string } {
  return { ok: false, code, message: messageFor(code) };
}

/** The default non-empty reposition reason when the operator supplies none. */
const REPOSICION_MOTIVO_DEFECTO = "Cancelación de venta confirmada";

/**
 * VENT-CANCEL: cancel a sale. Two distinct, mutually-exclusive lifecycles
 * (spec R-V16):
 *
 *   - DRAFT (`BORRADOR → CANCELADA`, R-V4, UNCHANGED): one guarded `updateMany`
 *     (`WHERE estado='BORRADOR'`) + affected-rows check. No invoice, no movement,
 *     no NCF — a draft never had fiscal or inventory effect.
 *   - CONFIRMADA (`CONFIRMADA → CANCELADA`, R-V16 / 608): guarded flip, then the
 *     linked `FACTURA` flips `VIGENTE → ANULADA` (never deleted), then the
 *     stock is restored via `registrarReposicionCancelacion`, with audit rows for
 *     BOTH reversals. The consumed NCF is NEVER rewound.
 *
 * A repeat cancel of an already-`CANCELADA` sale is the stable `VENTA_INMUTABLE`
 * error (terminal state, zero effects); a lost flip race is `CONCURRENCIA_CONFLICTO`.
 * Once the sale flip succeeds, every later failure (invoice not `VIGENTE`, or a
 * reposition rejection) THROWS so the whole cancellation rolls back — a confirmed
 * sale is never left half-reversed.
 */
export async function cancelarVenta(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: CancelarVentaInput,
): Promise<CancelarVentaResult> {
  const venta = await leerVentaEnTx(tx, ctx, input.id);
  if (venta === null) return cancelError(VENTA_NO_ENCONTRADO);
  if (venta.estado === ESTADO_VENTA.CANCELADA) {
    // Terminal: a repeated cancel is a stable no-op, never a double reversal.
    return cancelError(VENTA_INMUTABLE);
  }

  // --- DRAFT path (R-V4 / R-V16 "Draft-cancel path untouched"). ---
  if (venta.estado === ESTADO_VENTA.BORRADOR) {
    const { cancelled } = await cancelarVentaEnTx(tx, ctx, input.id);
    if (!cancelled) {
      // Raced with a concurrent cancel/confirm between the read and the guard.
      return cancelError(CONCURRENCIA_CONFLICTO);
    }
    await registrarAuditVentaEnTx(
      tx,
      ctx,
      "CANCELAR",
      input.id,
      { estado: ESTADO_VENTA.BORRADOR },
      { estado: ESTADO_VENTA.CANCELADA },
      input.motivo?.trim() ? input.motivo.trim() : null,
    );
    return { ok: true, data: { id: input.id, estado: ESTADO_VENTA.CANCELADA } };
  }

  // --- CONFIRMADA path (R-V16). ---
  const permitido = await tieneRolPermitidoEnTx(tx, ctx.usuarioId, ctx.empresaId, ["Administrador"]);
  if (!permitido) {
    return { ok: false, code: DESCUENTO_NO_AUTORIZADO, message: messageFor(DESCUENTO_NO_AUTORIZADO) };
  }
  return cancelarVentaConfirmada(tx, ctx, input.id, input.motivo);
}

/**
 * The confirmed-cancellation reversal (R-V16). Precondition: the caller read the
 * sale as `CONFIRMADA`. Runs INSIDE the same tenant transaction and rolls back
 * atomically on any throw. The lost-flip race returns a typed error (nothing was
 * written); every failure AFTER the flip throws so a half-reversed sale can
 * never persist. The FACTURA `FOR UPDATE` anchor is taken FIRST (slice C2, D9).
 */
async function cancelarVentaConfirmada(
  tx: PrismaTx,
  ctx: TenantCtx,
  ventaId: number,
  motivo: string | undefined,
): Promise<CancelarVentaResult> {
  const gate = transicionarCancelarConfirmada(ESTADO_VENTA.CONFIRMADA);
  // The total transition documents that ONLY a CONFIRMADA sale can enter this
  // path (draft/terminal are routed away upstream). `permitido: false` is
  // unreachable for a `CONFIRMADA` input, so this explicit guard is
  // behavior-identical to the previous `void` dismissal — it just consumes the
  // gate honestly instead of via the `void` operator (S3735, quality-polish 1e)
  // without touching the transaction semantics of the steps below.
  if (!gate.permitido) {
    return cancelError(VENTA_INMUTABLE);
  }
  const trimmed = motivo?.trim();

  // 1. GLOBAL LOCK-ORDER ANCHOR first (hardening slice C2, design D9): take the
  //    sale's VIGENTE invoice UNDER `FOR UPDATE` BEFORE touching the VENTA row —
  //    the same FACTURA → EMPRESA → INVENTARIO anchor documented at
  //    `crear-devolucion.ts` and used by every other money path on this invoice
  //    (cobro, devolucion, reembolso). The flip-first order was the only
  //    VENTA-before-FACTURA inversion on a money path: a cancel stacked on a
  //    concurrent return/cobro's FACTURA lock while ALREADY holding the VENTA
  //    row write-locked. A CONFIRMADA sale must own a VIGENTE invoice; its
  //    absence is an integrity conflict (e.g. already annulled) — never a silent
  //    double-annul. It short-circuits here, BEFORE any write: nothing flipped,
  //    nothing written, nothing to roll back — and because nothing was written,
  //    the loser of a concurrent double cancel observes the SAME typed
  //    `CONCURRENCIA_CONFLICTO` the flip-lost guard always returned (the winner
  //    annulled the invoice under the same lock we just took).
  const factura = await leerFacturaVigenteDeVentaEnTx(tx, ctx, ventaId);
  if (factura === null) {
    return cancelError(CONCURRENCIA_CONFLICTO);
  }

  // 2. Guarded CONFIRMADA → CANCELADA, under the FACTURA lock. Zero rows = a
  //    concurrent cancel/confirm won → typed conflict; the updateMany matched no
  //    row, so the abort still leaves NOTHING written (rollback under the
  //    FACTURA lock).
  const { cancelled } = await cancelarVentaConfirmadaEnTx(tx, ctx, ventaId);
  if (!cancelled) {
    return cancelError(CONCURRENCIA_CONFLICTO);
  }

  // 3. The sale is now CANCELADA under this transaction's lock. Every step from
  //    here THROWS on failure (never returns) so the flip, the annul, the
  //    reposition and the audits all roll back together — a confirmed sale is
  //    never half-reversed.

  // 3b. NO payment reversal happens here (S3, owner 2026-12-14): cancelling a
  //     sale changes its state and the stock, NEVER the money. Both COBRO and
  //     REEMBOLSO rows stay APLICADO with their frozen monto, because the cash
  //     already entered/left the till on the day it happened and a caja day is
  //     DERIVED live from PAGO — flipping a row would rewrite a closed drawer.

  const { annulled } = await anularFacturaDeVentaEnTx(tx, ctx, ventaId);
  if (!annulled) {
    // Lost the VIGENTE predicate after the read: abort so the flip rolls back.
    throw new VentaDomainError(CONCURRENCIA_CONFLICTO, { facturaId: factura.id });
  }

  // 4. Restore branch stock: one REPOSICION_CANCELACION movement per persisted
  //    line, positive deltas, under the SAME ascending-product-id locks as the
  //    exit. Throws on a foreign product (post-flip → whole cancel rolls back).
  //
  //    Audit run-3 `venta:cancelar-venta-confirmada:reposicion-ignora-devoluciones-vigentes`
  //    ("solo reposición neta", probe app/scripts/stock-shape.probe.ts): the raw
  //    persisted lines were restored in FULL (+10 on a sale of 10), ignoring
  //    units already returned through VIGENTE NOTA_CREDITO documents against this
  //    factura — VENDIBLE stock ended phantom-credited (90→94→104 vs fixed 100)
  //    and DANADO merma'd units came back as sellable (90→86→96 vs fixed 92).
  //    Inside THIS SAME transaction the cancel sums every VIGENTE NC line
  //    (ALL TipoReposicion kinds: a VENDIBLE return restocked the unit; a DANADO
  //    return physically disposed it — both are already gone from the sellable
   //    delta), aggregates the persisted lines per product, nets each product's
   //    sold total once against its devuelto and repositions only the strictly
   //    positive per-product remainder (R3-001: netting each line separately by
   //    the product's full return would multiply-credit the return). NCs are
   //    NEVER touched by the cancel (no annulment
  //    feature exists): they stay VIGENTE against the ANULADA factura. A product
  //    fully returned drops out (net ≤ 0, no negative reposition); if EVERYTHING
  //    was returned the reposition step is skipped entirely — the ledger gets no
  //    movement and the cancel still completes. Concurrency safety: a devolucion
  //    cannot interleave post-flip because its creation requires the factura
  //    VIGENTE and this transaction already holds the FACTURA row lock.
  const lineas = await leerVentaParaConfirmarEnTx(tx, ctx, ventaId);
  const lineasBrutas = (lineas?.lineas ?? []).map((l) => ({
    productoId: l.productoId,
    cantidad: l.cantidad,
  }));
  const devueltoPorProducto = await leerPriorNCsPorFacturaEnTx(
    tx,
    ctx,
    factura.id,
    lineasBrutas.map((l) => l.productoId),
  );
  const lineasNetas = calcularReposicionNeta(lineasBrutas, devueltoPorProducto);
  if (lineasNetas.length > 0) {
    try {
      await registrarReposicionCancelacion(tx, ctx, {
        ventaId,
        motivo: trimmed && trimmed.length > 0 ? trimmed : REPOSICION_MOTIVO_DEFECTO,
        lineas: lineasNetas,
      });
    } catch (err) {
      if (
        err instanceof InventarioDomainError &&
        err.code === INVENTARIO_STOCK_MAXIMO_EXCEDIDO
      ) {
        // Still throw after the state flip: the enclosing transaction must roll
        // back the sale, invoice, stock, and audits together.
        throw new VentaDomainError(STOCK_MAXIMO_EXCEDIDO, { ventaId });
      }
      throw err;
    }
  }

  // 5. Audit BOTH reversals (sale flip + invoice annul), append-only, same tx.
  await registrarAuditVentaEnTx(
    tx,
    ctx,
    "CANCELAR",
    ventaId,
    { estado: ESTADO_VENTA.CONFIRMADA },
    { estado: ESTADO_VENTA.CANCELADA },
    trimmed && trimmed.length > 0 ? trimmed : REPOSICION_MOTIVO_DEFECTO,
  );
  await registrarAuditFacturaEnTx(
    tx,
    ctx,
    factura.id,
    { estado: "VIGENTE" },
    { estado: "ANULADA" },
    trimmed && trimmed.length > 0 ? trimmed : REPOSICION_MOTIVO_DEFECTO,
  );

  return { ok: true, data: { id: ventaId, estado: ESTADO_VENTA.CANCELADA } };
}

// --- List / Detail ---------------------------------------------------------

export interface ListarVentasQuery {
  readonly page: number;
  readonly limit: number;
  readonly estado?: EstadoVentaDraft;
  /** "Mis borradores": restrict to the acting user's drafts. */
  readonly soloMios?: boolean;
}

export interface ListarVentasOutput {
  readonly items: readonly VentaListRow[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
}

export type ListarVentasResult = VentaResult<ListarVentasOutput>;

const LIMIT_MIN = 1;
const LIMIT_MAX = 100;

/**
 * VENT-LIST: tenant+branch-scoped, paginated, deterministic listing (R-V12). The
 * page size is defensively clamped to `[1,100]` so an unbounded query can never
 * run even if a caller bypasses the HTTP boundary; the HTTP layer already rejects
 * an out-of-range size with a stable validation error. Supports the `estado` and
 * `usuarioId` ("mis borradores") filters.
 */
export async function listarVentas(
  tx: PrismaTx,
  ctx: TenantCtx,
  query: ListarVentasQuery,
): Promise<ListarVentasResult> {
  const page = Math.min(PAGINA_MAXIMA, Math.max(1, Math.trunc(query.page)));
  const limit = Math.min(LIMIT_MAX, Math.max(LIMIT_MIN, Math.trunc(query.limit)));
  const filtro: ListarVentasFiltro = {
    page,
    limit,
    estado: query.estado,
    soloMios: query.soloMios,
  };

  const [items, total] = await Promise.all([
    listarVentasEnTx(tx, ctx, filtro),
    contarVentasEnTx(tx, ctx, filtro),
  ]);

  return { ok: true, data: { items, total, page, limit } };
}

export interface ObtenerVentaInput {
  readonly id: number;
}

export type ObtenerVentaResult = VentaResult<VentaDetalle>;

/**
 * VENT-GET: same-tenant/branch detail with lines (R-V12). A foreign id is
 * indistinguishable from a missing one (the repository filter pins both).
 */
export async function obtenerVenta(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: ObtenerVentaInput,
): Promise<ObtenerVentaResult> {
  const detalle = await obtenerVentaDetalleEnTx(tx, ctx, input.id);
  if (detalle === null) {
    return {
      ok: false,
      code: VENTA_NO_ENCONTRADO,
      message: messageFor(VENTA_NO_ENCONTRADO),
    };
  }
  return { ok: true, data: detalle };
}

// Re-exported so callers/tests can reference the warnings shape from one place.
export type { StockWarning };
