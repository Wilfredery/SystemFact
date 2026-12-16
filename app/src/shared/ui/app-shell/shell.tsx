/**
 * F0.4 — the server-rendered application shell (design D4.1).
 *
 * Every `(app)` page renders through this: the header always shows the
 * empresa + sucursal names (DOM invariant — never toggled off by scroll,
 * viewport size or role) plus the role-gated "Cambiar sucursal" affordance.
 * The admin verdict reaches the component as a plain prop already evaluated
 * on the server; NON-admins get ZERO markup (no `hidden`, no CSS-on) — see
 * the `{ctx.esAdmin && …}` server branch (F1: SEL-SLOT-05-B).
 * F1 (“auth-tenant-selector”, D6): the reserved placeholder is now the REAL
 * trigger into the selector flow — a plain `next/link` like the other nav
 * destinations (hitbox ≥44px via h-11), not `aria-disabled`.
 */

import Link from "next/link";
import { SidebarNav, type SidebarItemDef } from "./sidebar";

/** A nav row; `soloAdmin` rows are dropped on the server for non-administrators (S7). */
type NavItem = SidebarItemDef & { readonly soloAdmin?: boolean };

const NAV_ITEMS: readonly NavItem[] = [
  { label: "Dashboard", href: "/dashboard" },
  // The ten ratified modules in order (app-shell spec).
  { label: "Venta", href: "/venta" },
  { label: "Cobros", href: "/cobros" },
  { label: "Inventario", href: "/inventario" },
  { label: "Productos", href: "/productos" },
  { label: "Clientes", href: "/clientes" },
  { label: "Proveedores", href: "/proveedores" },
  { label: "Compras", href: "/compras" },
  { label: "Caja", href: "/caja" },
  { label: "Reportes", href: "/reportes" },
  { label: "Administración", href: "/administracion" },
  // Ajustes is visible to ALL roles (odd/tasks/ui-identity-arc.md S2/S3): the
  // page is per-user for everyone; only the company-color section is admin-only.
  { label: "Ajustes", href: "/ajustes" },
  { label: "Auditoría", href: "/auditoria", soloAdmin: true },
  // "Suscripción" is FULLY HIDDEN this version (odd/tasks/ui-identity-arc.md S1) — it
  // returns with the Paddle arc in a future version; /suscripcion redirects to the
  // dashboard meanwhile.
];

export function AuthShell({
  empresaNombre,
  sucursalNombre,
  esAdmin,
  children,
}: {
  readonly empresaNombre: string;
  readonly sucursalNombre: string;
  readonly esAdmin: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    // min-h-SCREEN (not min-h-full): the percentage resolves against an auto-height
    // body and never stretches — the rail gutter stayed content-tall and the
    // expanded overlay clipped items 7-12 on short-content pages (owner report,
    // fluid-layout T7). 100vh is parent-independent.
    <div className="flex min-h-screen flex-col">
      <header
        data-testid="app-shell-header"
        className="zone-header-band sticky top-0 z-50 flex items-center justify-between gap-3 border-b border-line px-4 py-2"
      >
        {/* Tinta y sello (S4): structural separation replaces the middle-dot
            string (JD-A-009 / JD-B-004). The empresa + sucursal invariant still
            renders for every role — the sucursal tag keeps its name. */}
        <div className="flex min-w-0 items-center gap-3">
          <p
            data-testid="empresa-nombre"
            className="truncate text-sm font-semibold text-ink"
          >
            {empresaNombre}
          </p>
          <p
            data-testid="sucursal-tag"
            className="shrink-0 border-l-2 border-line pl-2.5 text-xs font-semibold text-ink-muted"
          >
            Sucursal {sucursalNombre}
          </p>
        </div>
        {/* Server-only branch (SEL-SLOT-05): non-admins get NO node at all. */}
        {esAdmin && (
          <Link
            href="/selector-empresa-sucursal"
            data-testid="cambiar-sucursal"
            className="flex h-11 items-center rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Cambiar sucursal
          </Link>
        )}
      </header>
      <div className="flex flex-1 flex-col md:flex-row">
        <SidebarNav items={NAV_ITEMS.filter((item) => esAdmin || item.soloAdmin !== true)} />
        {children}
      </div>
    </div>
  );
}
