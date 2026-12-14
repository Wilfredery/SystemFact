/**
 * Cobros domain — the collections ROLE group (owner 2026-11-18, R-C6).
 *
 * Pure TypeScript (ADR-013): the single declarative source of truth for WHO may
 * read and register collections. It lives in `domain/` — the precedent is
 * `reportes/domain/roles.ts` — because the group must be reachable by another
 * module WITHOUT that module importing cobros' HTTP adapter or infrastructure:
 * `cobros/application/credit-port.ts` re-exports it (R-K1: venta's ONLY window
 * into cobros), and `cobros/http/shared.ts` re-exports it too so the cobros
 * actions keep importing one name from their own shared module.
 *
 * Board 03 of the factura.penpot wireframe is the source of truth (owner,
 * 2026-11-18, "wireframe wins" per the board-02 precedent): its header shows a
 * Cobrador collecting, so Cobrador joins. Despachador stays denied (R-C6).
 *
 * Consumers outside cobros use this group to decide WHAT a caller may SEE
 * (e.g. venta's credit-rejection specifics and the invoice-print saldo), never
 * whether the collection itself is allowed.
 */
export const ROLES_COBROS = ["Administrador", "Operador", "Cobrador"];
