import type { EstadoPagoDerivado } from "@/modules/cobros/domain/pago";
import type { ProximidadVencimiento } from "@/modules/cobros/domain/en-mora";
import { type VistaTableroCxc } from "../board";

/** Tighter horizontal cell padding for THIS board only (0.71.4): with px-4 the
 *  8-column table + inline action buttons needs ~1007px, more than the 957px the
 *  owner's 1093px viewport leaves, so the buttons wrapped into a second line
 *  (row 114px tall). px-3 lets them stay on one line (row 62px). */
export const COMPACTA = "px-3";

/**
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4, PR B; design/ui-identity/
 * 03-tinta-sello.html). Board-scoped visual layer, token-derived only:
 *   • dotted separators derived with color-mix from --ink-muted (70% row rule
 *     >=3:1 on --surface in both registries; --ink-muted header rule), never
 *     a new hex;
 *   • border-separate + per-th bottom rule so the sticky header keeps its
 *     separator (JD-A-005);
 *   • hover vs selected row states kept distinct (JD-B-009).
 * Kept in an inline <style> (same convention as the cobros print screens) so
 * the locked token registry in globals.css stays untouched.
 */
export const ESTILO_TINTA_SELLO = `
      .cxc-board {
        --cxc-punteado: color-mix(in srgb, var(--ink-muted) 70%, var(--line));
        --cxc-punteado-fuerte: var(--ink-muted);
        --cxc-borde-control: color-mix(in srgb, var(--ink-muted) 70%, var(--line));
        background-color: var(--surface);
        background-image: linear-gradient(var(--zone-body), var(--zone-body));
      }
      /* Header "tipografía pura" (owner 2026-12-17, artboard
         design/cobros-header/02-tipografia-pura.html): the figures render as
         inline data columns with dotted left separators — no cards. */
      .cxc-board .cxc-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 9px;
        border: 1px solid color-mix(in srgb, var(--ink) 55%, var(--surface));
        border-radius: 0.375rem;
        background: var(--surface);
        color: var(--ink);
        font-size: 12px;
        font-weight: 500;
        line-height: 1.3;
        white-space: normal;
      }
      .cxc-board .cxc-punto {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        flex: 0 0 auto;
      }
      .cxc-board .cxc-punto-mora { background: var(--danger); }
      .cxc-board .cxc-punto-parcial { background: var(--link); }
      .cxc-board .cxc-punto-pendiente { background: var(--ink-muted); }
      .cxc-board .cxc-punto-aviso { background: var(--warn); }
      .cxc-board .cxc-chip-filtro {
        border: 1px solid var(--cxc-borde-control);
        background: var(--surface);
        color: var(--ink);
        font-weight: 500;
      }
      .cxc-board .cxc-chip-filtro:hover:not([aria-pressed="true"]) {
        background: var(--surface-muted);
      }
      .cxc-board .cxc-chip-filtro[aria-pressed="true"] {
        border-color: var(--accent);
        box-shadow: inset 0 0 0 1px var(--accent);
        background: color-mix(in srgb, var(--accent) 12%, var(--surface));
        color: var(--ink);
        font-weight: 700;
      }
      .cxc-board .cxc-chip-filtro[aria-pressed="true"]:hover {
        background: color-mix(in srgb, var(--accent) 16%, var(--surface));
      }
      .cxc-board .cxc-chip-filtro:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 2px;
      }
      .cxc-board .cxc-paginacion {
        color: var(--ink-muted);
      }
      .cxc-board .cxc-tabla {
        border-collapse: separate;
        border-spacing: 0;
      }
      /* Sticky header keeps its own dotted bottom rule under border-separate
         (JD-A-005). Separator contrast on --surface: rows 3.4:1 light / 4.7:1
         dark; header 5.7:1 / 6.9:1. */
      .cxc-board .cxc-tabla thead tr {
        border-bottom: 0;
      }
      .cxc-board .cxc-tabla thead th {
        position: sticky;
        top: 0;
        z-index: 2;
        background-color: var(--surface);
        background-image: linear-gradient(var(--zone-body), var(--zone-body));
        border-bottom: 1px dotted var(--cxc-punteado-fuerte);
      }
      .cxc-board .cxc-tabla tbody tr {
        border-bottom: 0;
        background-color: var(--surface);
      }
      .cxc-board .cxc-tabla tbody tr:hover {
        background-color: var(--surface-muted);
      }
      .cxc-board .cxc-tabla tbody tr[aria-current="true"] {
        background-color: color-mix(in srgb, var(--accent) 8%, var(--surface));
      }
      .cxc-board .cxc-tabla tbody tr[aria-current="true"]:hover {
        background-color: color-mix(in srgb, var(--accent) 12%, var(--surface));
      }
      .cxc-board .cxc-tabla tbody tr[aria-current="true"] td:first-child {
        box-shadow: inset 3px 0 0 var(--accent), inset -1px 0 0 var(--line);
      }
      .cxc-board .cxc-tabla tbody td {
        border-bottom: 1px dotted var(--cxc-punteado);
      }
    `;

/** Which invoice is open in the shared confirmation modal (one at a time). */
export type CobroAbierto = {
  readonly facturaId: number;
  readonly saldoPendiente: string;
};

export const ETIQUETA_ESTADO: Record<EstadoPagoDerivado, string> = {
  PENDIENTE: "Pendiente",
  PARCIAL: "Parcial",
  PAGADA: "Pagada",
};

/** S12 badges: token classes only (F0.1 registry, no `dark:` overrides). */
export const ETIQUETA_PROXIMIDAD: Record<ProximidadVencimiento, string> = {
  PROXIMA: "Próxima",
  VENCE_HOY: "Vence hoy",
  VENCIDA: "Vencida",
};

export const CLASE_PUNTO_PROXIMIDAD: Record<ProximidadVencimiento, string> = {
  PROXIMA: "cxc-punto-pendiente",
  VENCE_HOY: "cxc-punto-aviso",
  VENCIDA: "cxc-punto-mora",
};

/** The board's bucket tone → its state-chip dot (a lookup, never a ternary chain). */
export const CLASE_PUNTO: Record<"pendiente" | "parcial" | "mora", string> = {
  mora: "cxc-punto-mora",
  parcial: "cxc-punto-parcial",
  pendiente: "cxc-punto-pendiente",
};

/** The board's section tones, in render order (En mora → Parciales → Pendientes). */
export type Tono = keyof typeof CLASE_PUNTO;

/** The tone of a bucket-only view (TODAS renders the three sections instead). */
export const TONO_VISTA: Record<Exclude<VistaTableroCxc, "TODAS">, Tono> = {
  EN_MORA: "mora",
  PARCIAL: "parcial",
  PENDIENTE: "pendiente",
};

