"use client";

/**
 * CxC board screen (fase-6 PR-4, spec R-C7 / R-B1; R-C9 server paging; board-03
 * S10/S11/S12/S16 retrofit).
 *
 * The collections board: three outstanding-receivable buckets — En Mora, Parcial
 * and Pendiente — served from the SINGLE canonical derived-balance view via
 * `consultarSaldoCxcAction` and NOTHING else: the balance, the derived
 * PENDIENTE/PARCIAL/PAGADA state, the Santo-Domingo mora flag, the client name and
 * the days outstanding all come from that one server page (ADR-017 — no
 * per-screen balance query, nothing cached).
 * THE PAGE CUT IS SERVER-SIDE (R-C9): one outstanding-filtered SQL page + typed
 * metadata per request; the screen navigates server pages by page number and
 * classifies the PAGE's rows client-side with the pure `clasificarTableroCxc`.
 *
 * Accepted behavior change (design risk #3, stated in the PR description): the
 * per-bucket counts of the SECTIONS are PAGE-SCOPED — each section renders the
 * current server page's classification, so a section's count is how many of THAT
 * page's rows fall in it (the header qualifies it as page-scoped for exactly that
 * reason). The KPI strip is NOT: `resumen` is a global FILTER aggregate over the
 * whole filtered set (board-03 S11), never the served page.
 *
 * Bucket filter (cobros-bucket-filter S1-S7): the board serves ONE bucket at a
 * time — Todas / En mora / Parciales / Pendientes — selected with a labelled
 * `aria-pressed` chip group. The narrowing happens in SQL (the `?vista=` value
 * rides `consultarSaldoCxcAction`, the repository maps it onto a fixed fragment),
 * never by hiding sections client-side; the chip counts are the TENANT-wide
 * figures the same count statement as the KPI strip returns (`contadores`), so the
 * numbers on screen are one coherent set. The selection is URL state: the route
 * shell parses `?vista=` and hands it as the MOUNT-ONLY `vistaInicial`, after which
 * the client owns it and a chip click writes the current route's querystring back.
 *
 * Board-03 surfaces:
 *   • S10 — every row shows the CLIENT NAME and Días (SD calendar days since
 *     `fechaEmision`, computed in SQL/pure helpers — never manual hour math);
 *   • S11 — a KPI strip: Total pendiente / Facturas pendientes / En mora, from
 *     the canonical aggregate globally; mora = ≥ 1 full SD day (the wireframe's
 *     "> 30 días" wording is dropped);
 *   • S12 — server-side search by client name or invoice number (normalized in
 *     the domain) plus a "Próximas a vencer" panel with Próxima / Vence hoy /
 *     Vencida badges. No Estado dropdown;
 *   • S16 — F0 primitives + token classes only (no raw palette, no `dark:`
 *     overrides) and the unchanged section order En mora → Parciales →
 *     Pendientes with the existing aria/role conventions.
 *
 * A row opens the shared S15 confirmation modal (`ModalRegistrarPago`); after a
 * committed collection the board RELOADS the same server page, so the row's new
 * state and any bucket move reflect the latest committed payment immediately. A
 * row ALSO links (S13) to the per-invoice detail route
 * `/cobros/factura/[facturaId]` — additive navigation only; both entry points
 * open the SAME modal, so the collection surface never diverges.
 *
 * Server components by default; this is a client island purely for the
 * interactivity (fetch on mount, search, pagination, payment modal). The board
 * NEVER computes money.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { consultarSaldoCxcAction } from "@/modules/cobros/http/actions";
import { CONEXION_FALLIDA, mensajeTransporte } from "@/modules/cobros/http/validations";
import type {
  ContadoresTableroCxc,
  ProximaAVencer,
  ResumenTableroCxc,
  SaldoCxCVistaPagina,
  SaldoCxCVistaTablero,
} from "@/modules/cobros/application/consultar-saldo-cxc";
import type { EstadoPagoDerivado } from "@/modules/cobros/domain/pago";
import type { ProximidadVencimiento } from "@/modules/cobros/domain/en-mora";
import {
  CONTADOR_DE_VISTA,
  ETIQUETA_VISTA,
  VISTAS_TABLERO,
  clasificarTableroCxc,
  etiquetaDiasTranscurridos,
  paginar,
  type VistaTableroCxc,
} from "./board";
import { formatearFechaSD, formatearMonto } from "@/shared/ui/format";
import { ModalRegistrarPago } from "./ModalRegistrarPago";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  CLASE_TABLA_CABECERA,
  CLASE_TABLA_CONTENEDOR,
  CLASE_TABLA_PRIMERA_CELDA,
  CLASE_TABLA_PRIMERA_CELDA_CUERPO,
  CLASE_TABLA_TD,
  CLASE_TABLA_TD_R,
  CLASE_TABLA_TH,
  CLASE_TABLA_TH_R,
  CLASE_TABLA_TR,
} from "@/components/ui/table-classes";

/** Tighter horizontal cell padding for THIS board only (0.71.4): with px-4 the
 *  8-column table + inline action buttons needs ~1007px, more than the 957px the
 *  owner's 1093px viewport leaves, so the buttons wrapped into a second line
 *  (row 114px tall). px-3 lets them stay on one line (row 62px). */
const COMPACTA = "px-3";

/**
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4, PR B; design/ui-identity/
 * 03-tinta-sello.html). Board-scoped visual layer, token-derived only:
 *   • dotted separators derived with color-mix from --ink-muted (70% row rule
 *     >=3:1 on --surface in both registries; --ink-muted header rule), never
 *     a new hex;
 *   • border-separate + per-th bottom rule so the sticky header keeps its
 *     separator (JD-A-005);
 *   • the receipt strip's die-cut perforation band (band/troquel contrast
 *     3.6:1 light / 4.8:1 dark) with tokened colors;
 *   • hover vs selected row states kept distinct (JD-B-009).
 * Kept in an inline <style> (same convention as the cobros print screens) so
 * the locked token registry in globals.css stays untouched.
 */
const ESTILO_TINTA_SELLO = `
      .cxc-board {
        --cxc-punteado: color-mix(in srgb, var(--ink-muted) 70%, var(--line));
        --cxc-punteado-fuerte: var(--ink-muted);
        --cxc-perforado: color-mix(in srgb, var(--surface-raised) 25%, var(--ink-muted));
        --cxc-borde-control: color-mix(in srgb, var(--ink-muted) 70%, var(--line));
        background-color: var(--surface);
        background-image: linear-gradient(var(--zone-body), var(--zone-body));
      }
      .cxc-board .cxc-recibo {
        position: relative;
        border: 1px solid var(--line);
        border-bottom: 0;
        border-radius: 0.375rem 0.375rem 0 0;
        background-color: var(--surface-muted);
      }
      .cxc-board .cxc-recibo::after {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        bottom: -10px;
        height: 10px;
        background-color: var(--cxc-perforado);
        background-image: radial-gradient(circle at 7px 5px, var(--surface) 0 3px, transparent 3.5px);
        background-repeat: repeat-x;
        background-size: 16px 10px;
        pointer-events: none;
      }
      .cxc-board .cxc-recibo-cifra {
        padding: 6px 12px 7px;
        min-width: 0;
      }
      .cxc-board .cxc-recibo-cifra + .cxc-recibo-cifra {
        border-left: 1px dotted var(--cxc-punteado);
      }
      .cxc-board .cxc-recibo-valor {
        display: inline-flex;
        align-items: baseline;
        gap: 6px;
        white-space: nowrap;
      }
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
type CobroAbierto = {
  readonly facturaId: number;
  readonly saldoPendiente: string;
};

const ETIQUETA_ESTADO: Record<EstadoPagoDerivado, string> = {
  PENDIENTE: "Pendiente",
  PARCIAL: "Parcial",
  PAGADA: "Pagada",
};

/** S12 badges: token classes only (F0.1 registry, no `dark:` overrides). */
const ETIQUETA_PROXIMIDAD: Record<ProximidadVencimiento, string> = {
  PROXIMA: "Próxima",
  VENCE_HOY: "Vence hoy",
  VENCIDA: "Vencida",
};

const CLASE_PUNTO_PROXIMIDAD: Record<ProximidadVencimiento, string> = {
  PROXIMA: "cxc-punto-pendiente",
  VENCE_HOY: "cxc-punto-aviso",
  VENCIDA: "cxc-punto-mora",
};

/** The board's bucket tone → its state-chip dot (a lookup, never a ternary chain). */
const CLASE_PUNTO: Record<"pendiente" | "parcial" | "mora", string> = {
  mora: "cxc-punto-mora",
  parcial: "cxc-punto-parcial",
  pendiente: "cxc-punto-pendiente",
};

/** The board's section tones, in render order (En mora → Parciales → Pendientes). */
type Tono = keyof typeof CLASE_PUNTO;

/** The tone of a bucket-only view (TODAS renders the three sections instead). */
const TONO_VISTA: Record<Exclude<VistaTableroCxc, "TODAS">, Tono> = {
  EN_MORA: "mora",
  PARCIAL: "parcial",
  PENDIENTE: "pendiente",
};

/** Props of the client island: the route shell owns the URL, the island its state. */
export interface CxcBoardScreenProps {
  /**
   * The bucket the URL asked for (S4), applied ONCE at mount. After mount the
   * client state is authoritative: there is NO prop→state sync, so a shell
   * re-render can never race a fetch or silently reset the user's chip.
   */
  readonly vistaInicial?: VistaTableroCxc;
}

export function CxcBoardScreen({ vistaInicial = "TODAS" }: CxcBoardScreenProps) {
  const [servida, setServida] = useState<SaldoCxCVistaPagina | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cobro, setCobro] = useState<CobroAbierto | null>(null);
  // The input's text (what the user types) and the search actually served by the
  // server — nothing is filtered client-side (S12: the LIKE runs in SQL).
  const [texto, setTexto] = useState("");
  const [busqueda, setBusqueda] = useState<string | null>(null);
  // The bucket being served (cobros-bucket-filter S1). Seeded from the URL once;
  // every refetch reads THIS state, so the rows and the active chip never desync.
  const [vista, setVista] = useState<VistaTableroCxc>(vistaInicial);

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Apply the canonical read's result to state. `recargar` reads a fresh
  // snapshot and pushes it in — the single source stays `consultarSaldoCxcAction`
  // (R-C9: one SQL page + typed metadata per request).
  function aplicar(r: Awaited<ReturnType<typeof consultarSaldoCxcAction>>): void {
    if (r.ok) {
      setServida(r.data);
      setError(null);
    } else {
      setError(`[${r.error.code}] ${r.error.message}`);
    }
    setCargando(false);
  }

  // Stale-response guard (same convention as ComprasScreen): only the LATEST
  // read may touch state — a slow earlier response must never overwrite a newer
  // page, and a thrown transport error must reach the error branch instead of
  // leaving the board on "Cargando…" forever (pre-commit review finding).
  const ultimaSolicitud = useRef(0);

  // One read for one server page; the payload carries the search ONLY when a
  // filter is applied (a blank search must never look like a filter on the wire)
  // and ALWAYS carries the bucket, so no refetch path can silently widen back to
  // TODAS. `vistaOverride` is the chip's explicit value: state is asynchronous, so
  // the click passes the new bucket instead of reading a stale closure (JD-A-010).
  async function consultar(
    page: number,
    termino: string | null,
    vistaOverride?: VistaTableroCxc,
  ): Promise<void> {
    const bucket = vistaOverride ?? vista;
    const llamada = ++ultimaSolicitud.current;
    try {
      const r = await consultarSaldoCxcAction(
        termino === null
          ? { page, vista: bucket }
          : { page, busqueda: termino, vista: bucket },
      );
      if (llamada !== ultimaSolicitud.current) return;
      aplicar(r);
    } catch {
      if (llamada !== ultimaSolicitud.current) return;
      setError(`[${CONEXION_FALLIDA}] ${mensajeTransporte(CONEXION_FALLIDA)}`);
      setCargando(false);
    }
  }

  // Reload for handlers (after a committed collection). A collected row almost
  // always LEAVES the active bucket, so a bucket view may lose its last page:
  // it refetches page 1. TODAS keeps today's same-page refetch (the pre-existing
  // shrink edge is out of scope for this change).
  async function recargar(): Promise<void> {
    const pagina = vista === "TODAS" ? (servida?.page ?? 1) : 1;
    await consultar(pagina, busqueda);
  }

  // The mount fetch settles state from the action's resolution callback (an
  // external-system boundary), never synchronously in the effect body — the same
  // convention as `PosScreen`/`ReturnForm`. The URL bucket rides this FIRST read
  // (S4): a deep link renders its filtered page immediately, with no extra fetch.
  useEffect(() => {
    // Same convention as PosScreen/ReturnForm: the state settles in the
    // action's resolution callback, never synchronously in the effect body
    // (react-hooks/set-state-in-effect). The guard still applies.
    const llamada = ++ultimaSolicitud.current;
    void consultarSaldoCxcAction({ page: 1, vista: vistaInicial })
      .then((r) => {
        if (llamada === ultimaSolicitud.current) aplicar(r);
      })
      .catch(() => {
        if (llamada !== ultimaSolicitud.current) return;
        setError(`[${CONEXION_FALLIDA}] ${mensajeTransporte(CONEXION_FALLIDA)}`);
        setCargando(false);
      });
    // MOUNT-ONLY on purpose (design D-4): `vistaInicial` is the URL's opening
    // position, not a controlled value. Re-running this on a prop change would be
    // the prop→state sync the design forbids (it would race/replace the user's
    // chip); after mount the client state is authoritative.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ONE path for a chip click (S4): the state, the single fetch funnel and the URL
  // move together, so the served rows, the active chip and the address bar can
  // never disagree. The URL is rebuilt on the CURRENT pathname (the same island is
  // served at `/cobros`, and a cross-route replace would remount it and drop the
  // active search) keeping every other param intact.
  function cambiarVista(nueva: VistaTableroCxc): void {
    if (nueva === vista) return;
    setVista(nueva);
    setCargando(true);
    void consultar(1, busqueda, nueva);
    const params = new URLSearchParams(searchParams.toString());
    params.set("vista", nueva);
    router.replace(`${pathname}?${params.toString()}`);
  }

  async function navegarA(page: number): Promise<void> {
    setCargando(true);
    await consultar(page, busqueda);
  }

  async function buscar(): Promise<void> {
    const termino = texto.trim();
    const aplicada = termino === "" ? null : termino;
    setBusqueda(aplicada);
    setCargando(true);
    await consultar(1, aplicada);
  }

  // Every state renders inside the SAME fluid <main> (fluid-layout T4): the
  // screen owns its shell like every other (app) screen, the heading stays
  // stable while loading, and there is no max-width cap — the content uses the
  // available width at every resolution (the dead-space fix).
  if (cargando || error !== null || servida === null) {
    return (
      <main className="w-full px-6 py-6 xl:px-10">
        <h1 className="mb-1 font-serif text-2xl font-normal text-ink">Cuentas por cobrar</h1>
        <p className="mb-4 text-sm text-ink-muted">
          Pendientes, parciales y en mora — saldo derivado de la consulta canónica única.
        </p>
        {cargando ? (
          <p className="text-sm text-ink-muted">Cargando cuentas por cobrar…</p>
        ) : (
          // No stack traces / Prisma internals — only the stable catalog surface.
          <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {error ?? "No hay datos del tablero."}
          </p>
        )}
      </main>
    );
  }

  const tablero = clasificarTableroCxc(servida.filas);
  const pendiente = paginar(tablero.pendiente, servida);
  const parcial = paginar(tablero.parcial, servida);
  const enMora = paginar(tablero.enMora, servida);

  return (
    <main className="cxc-board w-full px-6 py-4 xl:px-10">
    <style>{ESTILO_TINTA_SELLO}</style>
    <div className="flex flex-col gap-3">
      {/* Short-screen density (0.71.4, owner's effective 1093x600): title and the
          KPI line share one row, search and receipt reprint share the next, so
          the table starts high enough for its first Cobrar button to show
          without a page scroll. Nothing was dropped, only re-laid. */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h1 className="font-serif text-2xl font-normal text-ink">Cuentas por cobrar</h1>
          <p className="text-xs text-ink-muted">
            Pendientes, parciales y en mora — saldo derivado de la consulta canónica única.
          </p>
        </div>
        <ResumenTablero resumen={servida.resumen} />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <form
          role="search"
          aria-label="Buscar en cuentas por cobrar"
          onSubmit={(e) => {
            e.preventDefault();
            void buscar();
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <Label htmlFor="cxc-busqueda">Buscar cliente o factura</Label>
          <Input
            id="cxc-busqueda"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Nombre del cliente o # de factura"
            className="w-72"
          />
          <Button type="submit">Buscar</Button>
          {busqueda !== null && (
            <Button
              type="button"
              variant="ghost"
              aria-label="Limpiar búsqueda"
              onClick={() => {
                setTexto("");
                setBusqueda(null);
                setCargando(true);
                void consultar(1, null);
              }}
            >
              Limpiar
            </Button>
          )}
        </form>
        <ReimpresorRecibo />
      </div>

      {/* One board-level page navigation: the CUT is server-side, so the
          sections share the page cursor (R-C9) instead of paginating their
          buckets independently in memory. */}
      {servida.totalPages > 1 && (
        <nav
          aria-label="Paginación tablero"
          className="cxc-paginacion flex items-center justify-between gap-2 text-xs"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void navegarA(servida.page - 1)}
            disabled={servida.page <= 1}
            aria-label="Página anterior"
          >
            Anterior
          </Button>
          <span className="tabular-nums text-ink-muted">
            Página {servida.page} de {servida.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void navegarA(servida.page + 1)}
            disabled={servida.page >= servida.totalPages}
            aria-label="Página siguiente"
          >
            Siguiente
          </Button>
        </nav>
      )}

      {/* The bucket filter (S1/S7): a labelled button group of `aria-pressed`
          chips, one per VISTAS_TABLERO, with the TENANT-wide count of its bucket.
          Above the sections on purpose: it applies to the ROWS, while the
          «Próximas a vencer» panel and the KPI strip stay unfiltered. */}
      <FiltroVistas vista={vista} contadores={servida.contadores} onCambiar={cambiarVista} />

      <div className="grid gap-3 2xl:grid-cols-[2fr_1fr]">
        <div className="flex min-w-0 flex-col gap-3">
          {vista === "TODAS" ? (
            <>
              <SeccionCobros
                titulo="En mora"
                tono="mora"
                pagina={enMora}
                onAbrir={setCobro}
                conteo="pagina"
              />
              <SeccionCobros
                titulo="Parciales"
                tono="parcial"
                pagina={parcial}
                onAbrir={setCobro}
                conteo="pagina"
              />
              <SeccionCobros
                titulo="Pendientes"
                tono="pendiente"
                pagina={pendiente}
                onAbrir={setCobro}
                conteo="pagina"
              />
            </>
          ) : (
            // ONE bucket: a single section whose header count is SUPPRESSED —
            // the chip already carries the tenant-wide number, so a page-scoped
            // one next to it could only mislead.
            <SeccionCobros
              titulo={ETIQUETA_VISTA[vista]}
              tono={TONO_VISTA[vista]}
              pagina={
                vista === "EN_MORA" ? enMora : vista === "PARCIAL" ? parcial : pendiente
              }
              onAbrir={setCobro}
              conteo="suprimido"
            />
          )}
        </div>
        <ProximasAVencer proximas={servida.proximas} />
      </div>

      {/* S15: ONE shared confirmation modal for the whole module. Opening it
          confirms nothing — `registrarCobroAction` is the fiscal authority. */}
      <ModalRegistrarPago
        abierto={cobro !== null}
        facturaId={cobro?.facturaId ?? 0}
        saldoPendiente={cobro?.saldoPendiente ?? "0.00"}
        onCerrar={() => setCobro(null)}
        onCobrado={recargar}
      />
        </div>
    </main>
  );
}

/**
 * The global KPI strip (S11): Total pendiente / Facturas pendientes / En mora,
 * read straight from the server aggregate — the board never sums money here.
 */
function ResumenTablero({ resumen }: { readonly resumen: ResumenTableroCxc }) {
  return (
    <section
      aria-label="Resumen de cuentas por cobrar"
      className="cxc-recibo flex flex-wrap gap-x-0 gap-y-0 text-sm"
    >
      <TarjetaKpi
        etiqueta="Total pendiente"
        valor={formatearMonto(resumen.totalPendiente)}
        testId="cxc-kpi-total-pendiente"
      />
      <TarjetaKpi
        etiqueta="Facturas pendientes"
        valor={String(resumen.facturasPendientes)}
        testId="cxc-kpi-facturas-pendientes"
      />
      <TarjetaKpi
        etiqueta="En mora"
        valor={
          <>
            <span>{resumen.enMora}</span>
            <span>{formatearMonto(resumen.saldoEnMora)}</span>
          </>
        }
        testId="cxc-kpi-en-mora"
        peligro
      />
    </section>
  );
}

function TarjetaKpi({
  etiqueta,
  valor,
  testId,
  peligro = false,
}: {
  readonly etiqueta: string;
  readonly valor: ReactNode;
  readonly testId: string;
  readonly peligro?: boolean;
}) {
  return (
    <div className="cxc-recibo-cifra flex flex-col">
      <span className="text-xs font-semibold text-ink-muted">{etiqueta}</span>
      <span
        data-testid={testId}
        className={`cxc-recibo-valor text-base font-bold tabular-nums ${
          peligro ? "text-danger" : "text-ink"
        }`}
      >
        {valor}
      </span>
    </div>
  );
}

/**
 * "Próximas a vencer" (S12): the invoices nearest their due date, NOT
 * page-scoped, with Próxima / Vence hoy / Vencida badges. Rejecting the Estado
 * dropdown kept this list instead of a filter.
 */
function ProximasAVencer({
  proximas,
}: {
  readonly proximas: readonly ProximaAVencer[];
}) {
  return (
    <aside aria-label="Próximas a vencer" className="min-w-0">
      <Card>
        <CardHeader>
          <CardTitle>Próximas a vencer</CardTitle>
          <CardDescription>Facturas más cercanas a su vencimiento.</CardDescription>
        </CardHeader>
        <CardContent>
          {proximas.length === 0 && (
            <p className="text-sm text-ink-muted">Sin facturas próximas a vencer.</p>
          )}
          {proximas.length > 0 && (
            <ul className="flex flex-col divide-y divide-line">
              {proximas.map((p) => (
                <li
                  key={p.facturaId}
                  data-testid={`cxc-proxima-${p.facturaId}`}
                  className="flex items-center justify-between gap-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {p.clienteNombre}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                      <span>Factura #{p.facturaId}</span>
                      <span className="border-l border-line pl-2">
                        Vence {formatearFechaSD(p.vencimiento)}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm tabular-nums text-ink">
                      {formatearMonto(p.saldoPendiente)}
                    </span>
                    <span className="cxc-chip">
                      <span
                        aria-hidden="true"
                        className={`cxc-punto ${CLASE_PUNTO_PROXIMIDAD[p.proximidad]}`}
                      />
                      {ETIQUETA_PROXIMIDAD[p.proximidad]}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </aside>
  );
}

/**
 * The bucket chips (S1/S7): a LABELLED button group (not `role=tab`), one chip per
 * `VISTAS_TABLERO`, each `aria-pressed` when it is the served bucket and carrying
 * the TENANT-wide count of its bucket from the server's `contadores`.
 *
 * The accessible name is `Ver solo <etiqueta>`, deliberately distinct from the
 * sections' `aria-label`s ("En mora" / "Parciales" / "Pendientes") so screen
 * readers announce which control filters and which region lists, and existing
 * section queries keep a unique match.
 */
function FiltroVistas({
  vista,
  contadores,
  onCambiar,
}: {
  readonly vista: VistaTableroCxc;
  readonly contadores: ContadoresTableroCxc;
  readonly onCambiar: (vista: VistaTableroCxc) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Filtrar por estado de cobro"
      className="flex flex-wrap items-center gap-2"
    >
      <span className="text-xs text-ink-muted">Ver</span>
      {VISTAS_TABLERO.map((bucket) => (
        <Button
          key={bucket}
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={bucket === vista}
          aria-label={`Ver solo ${ETIQUETA_VISTA[bucket]}`}
          data-testid={`cxc-chip-${bucket}`}
          className="cxc-chip-filtro"
          onClick={() => onCambiar(bucket)}
        >
          {ETIQUETA_VISTA[bucket]}
          <span
            className="ml-1 tabular-nums text-ink-muted"
            data-testid={`cxc-chip-contador-${bucket}`}
          >
            {contadores[CONTADOR_DE_VISTA[bucket]]}
          </span>
        </Button>
      ))}
    </div>
  );
}

function SeccionCobros({
  titulo,
  tono,
  pagina,
  onAbrir,
  conteo,
}: {
  readonly titulo: string;
  readonly tono: Tono;
  readonly pagina: ReturnType<typeof paginar<SaldoCxCVistaTablero>>;
  readonly onAbrir: (fila: CobroAbierto) => void;
  /**
   * `pagina` renders the page-scoped count QUALIFIED as such (TODAS, where three
   * sections share one page cut); `suprimido` renders no count at all (a bucket
   * view, where the chip already carries the tenant-wide number).
   */
  readonly conteo: "pagina" | "suprimido";
}) {
  if (pagina.total === 0) {
    // An empty bucket is ONE slim line (title + count + message).
    return (
      <Card aria-label={titulo} size="sm" className="py-2">
        <div className="flex flex-wrap items-baseline gap-x-2 px-3">
          <span className="text-sm font-semibold text-ink">{titulo}</span>
          {conteo === "pagina" && (
            <span className="text-xs text-ink-muted">({pagina.total})</span>
          )}
          <span className="text-sm text-ink-muted">Sin cuentas en esta categoría.</span>
        </div>
      </Card>
    );
  }

  return (
    <Card aria-label={titulo} size="sm">
      <CardHeader>
        <CardTitle className="text-sm font-semibold">
          {titulo}{" "}
          {/* PAGE-SCOPED bucket count, QUALIFIED as such (S3/A-013): the tenant-wide
              figure lives in the chip group above, and the two must never read as
              one number. A bucket view suppresses it entirely. */}
          {conteo === "pagina" && (
            <span className="text-xs font-normal text-ink-muted">
              ({pagina.total} en esta página)
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {pagina.total > 0 && (
          <Table
            containerClassName={CLASE_TABLA_CONTENEDOR}
            className="cxc-tabla border-separate border-spacing-0"
          >
            <TableHeader className={`${CLASE_TABLA_CABECERA} cxc-tabla-cabecera`}>
              <TableRow>
                {/* The client is the row identity, so it stays pinned (T2 step B). */}
                <TableHead className={`${CLASE_TABLA_TH} ${COMPACTA} ${CLASE_TABLA_PRIMERA_CELDA} cxc-tabla-th`}>Cliente</TableHead>
                <TableHead className={`${CLASE_TABLA_TH_R} ${COMPACTA} cxc-tabla-th`}>Días</TableHead>
                <TableHead className={`${CLASE_TABLA_TH} ${COMPACTA} cxc-tabla-th`}>Vence</TableHead>
                <TableHead className={`${CLASE_TABLA_TH_R} ${COMPACTA} cxc-tabla-th`}>Total</TableHead>
                <TableHead className={`${CLASE_TABLA_TH_R} ${COMPACTA} cxc-tabla-th`}>Cobrado</TableHead>
                <TableHead className={`${CLASE_TABLA_TH_R} ${COMPACTA} cxc-tabla-th`}>Saldo</TableHead>
                <TableHead className={`${CLASE_TABLA_TH} ${COMPACTA} cxc-tabla-th`}>Estado</TableHead>
                <TableHead className={`${CLASE_TABLA_TH} ${COMPACTA} text-right cxc-tabla-th`}>
                  <span className="sr-only">Acciones</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagina.items.map((f) => (
                <FilaCobro
                  key={f.facturaId}
                  fila={f}
                  tono={tono}
                  onAbrir={onAbrir}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function FilaCobro({
  fila,
  tono,
  onAbrir,
}: {
  readonly fila: SaldoCxCVistaTablero;
  readonly tono: Tono;
  readonly onAbrir: (fila: CobroAbierto) => void;
}) {
  return (
    <TableRow data-testid={`cxc-fila-${fila.facturaId}`} className={CLASE_TABLA_TR}>
        <TableCell className={`${CLASE_TABLA_TD} ${COMPACTA} ${CLASE_TABLA_PRIMERA_CELDA_CUERPO}`}>
          <p className="font-medium text-ink">
            {fila.clienteNombre}
          </p>
          <p
            data-testid={`cxc-correlativo-${fila.facturaId}`}
            className="font-serif text-sm tabular-nums text-ink"
          >
            Factura #{fila.facturaId}
          </p>
        </TableCell>
        <TableCell className={`${CLASE_TABLA_TD_R} ${COMPACTA}`}>
          {etiquetaDiasTranscurridos(fila.dias)}
        </TableCell>
        <TableCell className={`${CLASE_TABLA_TD} ${COMPACTA} tabular-nums`}>
          {formatearFechaSD(fila.vencimiento)}
        </TableCell>
        <TableCell className={`${CLASE_TABLA_TD_R} ${COMPACTA}`}>
          {formatearMonto(fila.total)}
        </TableCell>
        <TableCell className={`${CLASE_TABLA_TD_R} ${COMPACTA}`}>
          {formatearMonto(fila.cobrosAplicados)}
        </TableCell>
        <TableCell className={`${CLASE_TABLA_TD_R} ${COMPACTA} font-medium`}>
          {formatearMonto(fila.saldoPendiente)}
        </TableCell>
        <TableCell className={`${CLASE_TABLA_TD} ${COMPACTA}`}>
          <span data-testid={`cxc-estado-${fila.facturaId}`} className="cxc-chip">
            <span aria-hidden="true" className={`cxc-punto ${CLASE_PUNTO[tono]}`} />
            {fila.enMora ? "En mora" : ETIQUETA_ESTADO[fila.estadoPago]}
          </span>
        </TableCell>
        <TableCell className={`${CLASE_TABLA_TD} ${COMPACTA} text-right`}>
          <div className="flex flex-wrap justify-end gap-2">
            <Link
              href={`/cobros/estado-cuenta/${fila.clienteId}`}
              aria-label={`Estado de cuenta cliente ${fila.clienteId}`}
              className={buttonVariants({ variant: "info-outline", size: "sm" })}
            >
              Estado de cuenta
            </Link>
            {/* S13 additive navigation: the per-invoice detail (header + payment
                history) next to the S15 Cobrar affordance. */}
            <Link
              href={`/cobros/factura/${fila.facturaId}`}
              aria-label={`Ver detalle factura ${fila.facturaId}`}
              className={buttonVariants({ variant: "info-outline", size: "sm" })}
            >
              Detalle
            </Link>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                onAbrir({
                  facturaId: fila.facturaId,
                  saldoPendiente: fila.saldoPendiente,
                })
              }
              aria-label={`Cobrar factura ${fila.facturaId}`}
              aria-haspopup="dialog"
            >
              Cobrar
            </Button>
          </div>
        </TableCell>
      </TableRow>
  );
}

/**
 * Reprint-by-number entry (R-C4). A persisted receipt is addressed by its company
 * `correlativoRecibo`, so the board exposes a small form to jump straight to the
 * non-fiscal reprint page for any number — the reprint route itself validates and
 * gates the read (a foreign/missing number surfaces `PAGO_NO_ENCONTRADO`).
 */
function ReimpresorRecibo() {
  const router = useRouter();
  const [correlativo, setCorrelativo] = useState("");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number.parseInt(correlativo.trim(), 10);
        if (Number.isInteger(n) && n > 0) {
          router.push(`/cobros/recibo/${n}`);
        }
      }}
      className="flex items-center gap-2"
      aria-label="Reimprimir recibo"
    >
      <Label htmlFor="recibo-correlativo">Reimprimir recibo #</Label>
      <Input
        id="recibo-correlativo"
        value={correlativo}
        inputMode="numeric"
        aria-label="Número de recibo a reimprimir"
        onChange={(e) => setCorrelativo(e.target.value)}
        className="w-28"
      />
      <Button type="submit" variant="outline" aria-label="Abrir recibo">
        Abrir
      </Button>
    </form>
  );
}
