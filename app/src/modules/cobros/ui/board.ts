/**
 * Cobros UI — pure board model (fase-6 PR-4, R-C7 / R-C9).
 *
 * No React, no DOM, no network: just the deterministic transformations the CxC
 * board performs over the canonical `consultarSaldoCxcPaginado` page — the
 * three-way bucket (Pendiente / Parcial / En Mora) and the composition of a
 * section's `Pagina` from the SERVER pagination metadata. Keeping them pure
 * mirrors `venta/ui/carro.ts` and lets a plain unit test pin the bucketing and
 * the composition without a DB or a browser (AGENTS.md "Domain tests run with no
 * database"; board classification is the same class of logic).
 *
 * Every input row is a DERIVED fact from the single canonical aggregate — the
 * board NEVER re-queries a balance and never recomputes money here: it only
 * partitions the already-derived `estadoPago`/`enMora` flags the use case returns
 * (ADR-017 — nothing is materialized or cached; the flags ride in from the sole
 * entry point). The page cut itself lives in SQL (R-C9) — nothing here slices a
 * full set in memory (the old in-memory `paginar` page cut is gone; the
 * pagination caps live in the shared `@/shared/domain/pagination` playbook the
 * application normalizes through).
 *
 * The bucket FILTER (cobros-bucket-filter) is not applied here either: selecting
 * EN_MORA/PARCIAL/PENDIENTE narrows the rows in SQL (the repository maps the vista
 * onto a fixed, parity-tested fragment), and this module only re-exports the
 * bucket names, their labels and the chip counter each bucket reads. The pure
 * classifier below stays the reference the SQL fragments are pinned against.
 */

import type {
  ContadoresTableroCxc,
  SaldoCxCVista,
  SaldoCxCVistaPagina,
} from "../application/consultar-saldo-cxc";
import {
  VISTAS_TABLERO,
  VISTA_TABLERO_POR_DEFECTO,
  parsearVistaTablero,
  type VistaTableroCxc,
} from "../domain/vista-tablero";
import { ESTADO_PAGO_DERIVADO } from "../domain/pago";

/**
 * The bucket selection belongs to the DOMAIN (`domain/vista-tablero.ts`, D-1): it
 * is re-exported here so the screen and its tests have ONE import for the board
 * model, while `http/` and `infrastructure/` keep importing the domain module
 * directly (no infrastructure/HTTP layer reaches into a ui/ module, JD-B-005).
 */
export {
  VISTAS_TABLERO,
  VISTA_TABLERO_POR_DEFECTO,
  parsearVistaTablero,
  type VistaTableroCxc,
};

/**
 * The visible chip label of each bucket. Deliberately different phrasing from the
 * SECTIONS' `aria-label`s (En mora / Parciales / Pendientes), so the chips get
 * their own accessible names (`Ver solo <label>`) and the section lookups stay
 * unambiguous.
 */
export const ETIQUETA_VISTA: Record<VistaTableroCxc, string> = {
  TODAS: "Todas",
  EN_MORA: "En mora",
  PARCIAL: "Parciales",
  PENDIENTE: "Pendientes",
};

/**
 * Which server counter each chip renders (S3). A lookup, not a second rule: the
 * numbers come from the ONE count statement (`contadores`), so a chip can never
 * disagree with the KPI strip, its own bucket's total or the page count.
 */
export const CONTADOR_DE_VISTA: Record<
  VistaTableroCxc,
  keyof ContadoresTableroCxc
> = {
  TODAS: "todas",
  EN_MORA: "enMora",
  PARCIAL: "parcial",
  PENDIENTE: "pendiente",
};

/**
 * The three outstanding-receivable buckets the board renders (spec R-C7).
 * Generic over the row type (`SaldoCxCVista` by default) so the paged board's
 * enriched `SaldoCxCVistaTablero` rows — client name + Días — flow through the
 * classifier without a cast or a re-derivation.
 */
export interface TableroCxc<T extends SaldoCxCVista = SaldoCxCVista> {
  readonly pendiente: readonly T[];
  readonly parcial: readonly T[];
  readonly enMora: readonly T[];
}

/**
 * Partition the canonical rows into the board's three buckets. The buckets are
 * mutually exclusive and the settled (`PAGADA`) receivables are dropped entirely:
 * the board shows what is still collectable. Settled rows can never reach this
 * classification from the paged serving mode either — the SQL wrapper already
 * applies the classifier's threshold — so the drop is the same pure-parity
 * defense, never a second derivation.
 *   • En Mora     — overdue AND not yet settled (an unpaid balance past its due
 *                   date, resolved in `America/Santo_Domingo` upstream in R-B3);
 *   • Pendiente   — not in mora, zero applied cobros;
 *   • Parcial     — not in mora, some but not all cobros applied.
 * Mora takes precedence over the PENDIENTE/PARCIAL split because a past-due
 * partial is a collection-urgency signal the board must surface once, not twice.
 */
export function clasificarTableroCxc<T extends SaldoCxCVista>(
  filas: readonly T[],
): TableroCxc<T> {
  const pendiente: T[] = [];
  const parcial: T[] = [];
  const enMora: T[] = [];

  for (const fila of filas) {
    const pagada = fila.estadoPago === ESTADO_PAGO_DERIVADO.PAGADA;
    if (pagada) continue;
    if (fila.enMora) {
      enMora.push(fila);
    } else if (fila.estadoPago === ESTADO_PAGO_DERIVADO.PARCIAL) {
      parcial.push(fila);
    } else {
      pendiente.push(fila);
    }
  }
  return { pendiente, parcial, enMora };
}

/** One board section's render window, composed from the served server page. */
export interface Pagina<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly totalPages: number;
  readonly total: number;
}

/**
 * Compose ONE section's `Pagina` FROM the served server page (R-C9, design D4 —
 * `paginar` is now a composition over server pages, not an in-memory slice):
 * the page cursor and page count ARE the server metadata (the cut already
 * executed in SQL; the caps ride the shared playbook upstream — R-QC-07), and
 * `items` is the page-scoped bucket slice for the section.
 *
 * `total` is therefore the PAGE-SCOPED bucket count of the section it composes —
 * the accepted behavior change of H1 (design risk #3). The TENANT-wide per-bucket
 * counts that used to be "impossible without re-encoding the derived mora/estado
 * rules in SQL" now exist: they come from the shared, parity-tested fragments in
 * `infrastructure/saldo-cxc.repository.ts` (`contadores`, cobros-bucket-filter S3),
 * and the sections render theirs QUALIFIED as page-scoped so the two numbers can
 * never be read as one. The TS classifier here stays the reference those fragments
 * are pinned against. Pure and total — a stale snapshot never crashes the board
 * (page display clamps into `[1, max(1, totalPages)]`, the board's min-1 semantics
 * composed HERE, not re-encoded from the shared base).
 */
export function paginar<T>(
  items: readonly T[],
  servida: Pick<SaldoCxCVistaPagina, "page" | "totalPages">,
): Pagina<T> {
  const totalPages = Math.max(1, servida.totalPages);
  const page = Math.min(Math.max(1, servida.page), totalPages);
  return {
    items,
    page,
    totalPages,
    total: items.length,
  };
}

/**
 * The Días column label (board-03 S10): the SD calendar days since the invoice
 * was issued. `0` reads "Hoy" (issued today), `1` is singular, everything else
 * is plural. Pure and total — a negative count (clock skew) clamps to "Hoy"
 * rather than rendering a nonsense past date.
 */
export function etiquetaDiasTranscurridos(dias: number): string {
  if (dias <= 0) return "Hoy";
  return dias === 1 ? "1 día" : `${dias} días`;
}
