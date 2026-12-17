"use client";

/**
 * Sidebar navigation — icon rail + hover overlay (fluid-layout T3,
 * odd/tasks/fluid-layout.md S4; owner-approved artboard 05-sidebar-hover-rail).
 *
 * One "use client" island for the whole nav (the per-row islands it replaces
 * needed `usePathname` anyway). The rail shows ICONS only at md+ (64px gutter,
 * 44px rows); the label lives in the DOM as sr-only text so the accessible name
 * NEVER depends on hover. Hover OR keyboard focus expands the rail as an
 * absolutely-positioned OVERLAY (`md:absolute md:z-40`) that paints over the
 * content — zero layout shift, like a hamburger. Below md the full-label stacked
 * sidebar is preserved (touch has no hover). Escape closes and the rail stays
 * closed until the pointer/focus leaves it (no re-open storm while focus is
 * still inside).
 *
 * Client logic is presentation-only: `usePathname` for `aria-current` and the
 * open/close state. NO fetch, NO mutation, NO role/admin knowledge — the items
 * arrive already server-filtered (the shell drops non-admin rows before render,
 * spec: "Role verdict lives server-side only").
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type FocusEvent } from "react";

export type SidebarItemDef = {
  readonly label: string;
  /** Real link target; when absent the row is a reserved placeholder. */
  readonly href?: string;
  /** Reserved for future modules — renders an inert non-link row. */
  readonly disabled?: boolean;
};

const ICON_STROKE = "1.8";

/** One minimal geometric icon per ratified module (24×24 viewBox, currentColor). */
function IconoModulo({ label }: { readonly label: string }) {
  const trazo = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: ICON_STROKE,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (label) {
    case "Dashboard":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" />
        </svg>
      );
    case "Venta":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <circle cx="9" cy="21" r="1.6" /><circle cx="19" cy="21" r="1.6" />
          <path d="M2 3h3l3 13h11l2-8H6" />
        </svg>
      );
    case "Cobros":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.6" />
        </svg>
      );
    case "Inventario":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <path d="M21 8l-9-5-9 5v8l9 5 9-5z" /><path d="M3 8l9 5 9-5" />
        </svg>
      );
    case "Productos":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <path d="M20.6 13.4L11 3.8a2 2 0 00-1.4-.6H4v5.6a2 2 0 00.6 1.4l9.6 9.6a2 2 0 002.8 0l4.2-4.2a2 2 0 000-2.8z" />
          <circle cx="7.5" cy="7.5" r="1.2" />
        </svg>
      );
    case "Clientes":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <circle cx="9" cy="8" r="3.4" /><path d="M2.5 21a6.5 6.5 0 0113 0" />
          <circle cx="17.5" cy="9.5" r="2.6" /><path d="M15.5 21a5.6 5.6 0 016-5" />
        </svg>
      );
    case "Proveedores":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <path d="M1.5 6h14v11h-14z" /><path d="M15.5 10h4l3 3v4h-7" />
          <circle cx="6" cy="19" r="1.8" /><circle cx="18" cy="19" r="1.8" />
        </svg>
      );
    case "Compras":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z" />
          <path d="M3 6h18" /><path d="M16 10a4 4 0 01-8 0" />
        </svg>
      );
    case "Caja":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <rect x="2" y="7" width="20" height="13" rx="2" /><path d="M2 11h20" /><path d="M6 15h4" />
        </svg>
      );
    case "Reportes":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <path d="M3 3v18h18" /><path d="M7 14l4-4 3 3 5-6" />
        </svg>
      );
    case "Administración":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <circle cx="12" cy="12" r="3.2" />
          <path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1-1.5 1.7 1.7 0 00-1.9.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1 1.7 1.7 0 00-.3-1.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.9.3h.1a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5h.1a1.7 1.7 0 001.9-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.9v.1a1.7 1.7 0 001.5 1h.1a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" />
        </svg>
      );
    case "Ajustes":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <path d="M4 6h16" /><circle cx="15" cy="6" r="2.2" />
          <path d="M4 12h16" /><circle cx="9" cy="12" r="2.2" />
          <path d="M4 18h16" /><circle cx="16" cy="18" r="2.2" />
        </svg>
      );
    case "Auditoría":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z" /><circle cx="12" cy="12" r="3" />
        </svg>
      );
    case "Suscripción":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="M2.5 10h19" /><path d="M6 15h4" />
        </svg>
      );
    default:
      // Unknown future label: a neutral marker, never an invented glyph.
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...trazo}>
          <circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2" />
        </svg>
      );
  }
}

function FilaItem({ label, href, disabled = false }: SidebarItemDef) {
  if (disabled || href === undefined) {
    return (
      <span
        aria-disabled="true"
        title="Reservado para fases futuras"
        className="flex h-11 items-center gap-3 rounded-lg px-3 text-sm text-ink-muted md:justify-center md:px-0 md:group-data-[open=true]:justify-start md:group-data-[open=true]:px-3"
      >
        <IconoModulo label={label} />
        <span className="whitespace-nowrap text-sm md:sr-only md:group-data-[open=true]:not-sr-only">{label}</span>
      </span>
    );
  }

  return <FilaEnlace label={label} href={href} />;
}

function FilaEnlace({ label, href }: { readonly label: string; readonly href: string }) {
  const pathname = usePathname();
  const activo = pathname === href || pathname.startsWith(href + "/");

  return (
    <Link
      href={href}
      aria-current={activo ? "page" : undefined}
      className={`flex h-11 items-center gap-3 overflow-hidden whitespace-nowrap rounded-lg px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:justify-center md:px-0 md:group-data-[open=true]:justify-start md:group-data-[open=true]:px-3 ${
        activo
          ? "bg-surface-muted font-semibold text-accent shadow-[inset_2px_0_0_var(--accent)]"
          : "text-ink-muted hover:bg-surface-muted hover:text-ink"
      }`}
    >
      <span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5">
        <IconoModulo label={label} />
      </span>
      {/* sr-only while collapsed (ICON-ONLY rail — clipped text must never peek
          out: the owner caught the partial-words leak in production), visible on
          hover/focus (group-data-open). The accessible name survives either way. */}
      <span className="whitespace-nowrap text-sm md:sr-only md:group-data-[open=true]:not-sr-only">
        {label}
      </span>
    </Link>
  );
}

export function SidebarNav({ items }: { readonly items: readonly SidebarItemDef[] }) {
  const [abierto, setAbierto] = useState(false);
  const [cerradoPorEscape, setCerradoPorEscape] = useState(false);
  const listaRef = useRef<HTMLUListElement>(null);

  // When the overlay opens, the ACTIVE page must be visible without hunting:
  // on short viewports (display scaling / zoom) the 12-item list scrolls, and a
  // tail item (Administración is #11) would otherwise stay out of sight — the
  // owner navigated to it and could not see the highlight. jsdom has no
  // scrollIntoView; the optional call keeps unit tests honest.
  useEffect(() => {
    if (!abierto) return;
    const activa = listaRef.current?.querySelector('[aria-current="page"]');
    activa?.scrollIntoView?.({ block: "nearest" });
  }, [abierto]);

  const abrir = (): void => {
    if (!cerradoPorEscape) setAbierto(true);
  };
  const cerrar = (): void => {
    setAbierto(false);
    setCerradoPorEscape(false);
  };
  const alEntrar = (): void => abrir();
  const alSalir = (): void => cerrar();
  // React onFocus/onBlur bubble (focusin/focusout semantics): a focus move WITHIN
  // the rail never closes it; only focus leaving the whole nav does.
  const alEnfocar = (): void => abrir();
  const alDesenfocar = (e: FocusEvent): void => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) cerrar();
  };
  const alTeclar = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      setAbierto(false);
      // Stay closed while focus remains inside the rail (no re-open storm).
      setCerradoPorEscape(true);
    }
  };

  // Overlay handlers are purely PRESENTATIONAL (expand/collapse the visual
  // overlay): they add no click semantics, and every real interactive element
  // inside the nav (the links) stays native. jsx-a11y's
  // no-noninteractive-element-interactions concern does not apply — the keyboard
  // path is covered by focus/Escape, never by turning the nav into a control.
  const interaccionOverlay = {
    onMouseEnter: alEntrar,
    onMouseLeave: alSalir,
    onFocus: alEnfocar,
    onBlur: alDesenfocar,
    onKeyDown: alTeclar,
  } as const;

  return (
    <div className="shrink-0 md:relative md:w-16">
      <nav
        aria-label="Navegación principal"
        data-open={abierto}
        {...interaccionOverlay}
        className="zone-sidebar-band group flex flex-col gap-2 border-b border-line bg-surface-muted p-3 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden md:sticky md:top-[60px] md:z-40 md:h-[calc(100vh-60px)] md:w-16 md:overflow-hidden md:data-[open=true]:overflow-y-auto md:border-b-0 md:border-r md:bg-surface md:px-0 md:transition-[width] md:data-[open=true]:w-60 md:data-[open=true]:px-3 md:motion-safe:duration-150"
      >
        <ul ref={listaRef} className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.label}>
              <FilaItem label={item.label} href={item.href} disabled={item.disabled} />
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
