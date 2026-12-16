/**
 * Compra UI — tinta y sello estado chip (odd/tasks/ui-identity-arc.md S4,
 * T4 PR #5; design/ui-identity/03-tinta-sello.html).
 *
 * Shared by the Compras list and the read-only CxP panel so every purchase
 * state renders the same outlined chip pairing a color dot with its readable
 * text label (never a color-only pill, never raw hex). One dot token per
 * frozen purchase state.
 */

import { etiquetaEstadoCompra } from "./compras-filtros";

/** Dot tone per frozen purchase state (ratified F0 tokens). */
const CLASE_PUNTO_ESTADO: Record<string, string> = {
  BORRADOR: "bg-ink-muted",
  PENDIENTE: "bg-warn",
  RECIBIDA: "bg-success-fg",
  CANCELADA: "bg-danger",
};

export function ChipEstadoCompra({ estado }: { readonly estado: string }) {
  const punto = CLASE_PUNTO_ESTADO[estado] ?? "bg-ink-muted";
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-ink/55 bg-surface px-2 py-0.5 text-xs font-medium text-ink">
      <span
        aria-hidden="true"
        className={`h-[7px] w-[7px] shrink-0 rounded-full ${punto}`}
      />
      {etiquetaEstadoCompra(estado)}
    </span>
  );
}
