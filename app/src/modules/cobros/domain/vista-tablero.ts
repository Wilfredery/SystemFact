/**
 * Cobros domain — the CxC board's bucket selection (cobros-bucket-filter, S1/S4).
 *
 * Pure TS: no Prisma, no React, no Next runtime (ADR-013) — the same discipline as
 * `clasificar-estado-pago.ts`. This module is the SINGLE source of truth for the
 * bucket names: the route shell parses `?vista=` through {@link parsearVistaTablero}
 * and the HTTP schema builds its zod enum from {@link VISTAS_TABLERO} (S8), so a new
 * bucket can never exist in one layer only.
 *
 * The bucket RULES themselves are not re-implemented here: the SQL fragment that
 * selects a bucket lives in `infrastructure/saldo-cxc.repository.ts` (a domain file
 * cannot hold a `Prisma.Sql` without importing the client), and the TS classifier
 * that owns the precedence stays `ui/board.ts#clasificarTableroCxc`. This file only
 * names the four views and maps a URL value onto one.
 *
 *   • TODAS     — the unfiltered board (the S4 default; no parametrized SQL filter);
 *   • EN_MORA   — overdue AND outstanding (mora wins over the split, S6);
 *   • PARCIAL   — not overdue, some cobros applied;
 *   • PENDIENTE — not overdue, no cobros applied.
 */

/**
 * The four views the board can serve. A closed union, exactly the values the HTTP
 * enum accepts and the ones the repository maps to a fixed SQL fragment (S8: the
 * user-derived value is never interpolated into SQL).
 */
export type VistaTableroCxc = "TODAS" | "EN_MORA" | "PARCIAL" | "PENDIENTE";

/**
 * The frozen, ORDERED bucket list — render order included (the chips iterate it).
 * `TODAS` is first on purpose: it is both the default and the widest view.
 */
export const VISTAS_TABLERO = [
  "TODAS",
  "EN_MORA",
  "PARCIAL",
  "PENDIENTE",
] as const satisfies readonly VistaTableroCxc[];

/** The S4 default view: an absent/invalid `?vista=` serves the unfiltered board. */
export const VISTA_TABLERO_POR_DEFECTO: VistaTableroCxc = "TODAS";

/** Type guard over {@link VISTAS_TABLERO} — one membership rule, no second list. */
export function esVistaTablero(valor: unknown): valor is VistaTableroCxc {
  return (
    typeof valor === "string" &&
    (VISTAS_TABLERO as readonly string[]).includes(valor)
  );
}

/**
 * Map a `searchParams.vista` value onto a bucket. An absent, blank, unknown or
 * array-valued param resolves to {@link VISTA_TABLERO_POR_DEFECTO} (`TODAS`) and a
 * repeated param keeps its FIRST value (the reportes deep-link convention): a
 * malformed deep link never breaks the page, it just shows the whole board.
 */
export function parsearVistaTablero(
  valor: string | string[] | undefined,
): VistaTableroCxc {
  const primero = Array.isArray(valor) ? valor[0] : valor;
  return esVistaTablero(primero) ? primero : VISTA_TABLERO_POR_DEFECTO;
}
