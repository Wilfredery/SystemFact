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

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { consultarSaldoCxcAction } from "@/modules/cobros/http/actions";
import { CONEXION_FALLIDA, mensajeTransporte } from "@/modules/cobros/http/transport-errors";
import type { SaldoCxCVistaPagina } from "@/modules/cobros/application/consultar-saldo-cxc";
import { ETIQUETA_VISTA, clasificarTableroCxc, paginar, type VistaTableroCxc } from "./board";
import { ModalRegistrarPago } from "./ModalRegistrarPago";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResumenTablero } from "./cxc-board/ResumenTablero";
import { ProximasAVencer } from "./cxc-board/ProximasAVencer";
import { FiltroVistas } from "./cxc-board/FiltroVistas";
import { SeccionCobros } from "./cxc-board/SeccionCobros";
import { ReimpresorRecibo } from "./cxc-board/ReimpresorRecibo";
import { ESTILO_TINTA_SELLO, type CobroAbierto, TONO_VISTA } from "./cxc-board/constantes";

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
      {/* Header "tipografía pura" (owner 2026-12-17, artboard
          design/cobros-header/02-tipografia-pura.html): ONE row — serif title
          left, the three figures inline right with dotted separators and NO
          cards; the search/reprint row rides under a hairline border. The
          1093px density pin survives: flex-wrap lets the figures drop under
          the title instead of shrinking the table's start height. */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="font-serif text-3xl font-normal text-ink">Cuentas por cobrar</h1>
          <p className="mt-1 max-w-[34ch] text-sm text-ink-muted">
            Pendientes, parciales y en mora — saldo derivado de la consulta canónica única.
          </p>
        </div>
        <ResumenTablero resumen={servida.resumen} />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-t border-line pt-[18px]">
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

