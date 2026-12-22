"use client";

/**
 * POS screen — fase 5b draft engine + fase 5c confirm control (spec R-V14/R-V15).
 *
 * Ephemeral cart + live fiscal preview computed client-side by the SAME pure
 * domain calculators the server uses; saving delegates to the PR-2 server
 * actions, which always recompute authoritatively inside a tenant transaction.
 * Confirming a BORRADOR (R-V15) flips it to CONFIRMADA and emits its VIGENTE
 * invoice with a consumed NCF; the NCF_UMBRAL_90 threshold renders as a
 * non-blocking banner. The screen still renders NO payment control (Fase 6).
 */

import { Decimal } from "decimal.js";
import { useRouter } from "next/navigation";
import { formatearMonto } from "@/shared/ui/format";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  actualizarVentaAction,
  cancelarVentaAction,
  confirmarVentaAction,
  crearVentaAction,
  obtenerVentaAction,
  listarVentasAction,
} from "../http/actions";
import {
  CAMBIO_INVALIDO,
  EDICION_DESCUENTO_NO_DISPONIBLE,
  messageFor,
  type StockWarning,
} from "../domain/errors";
import {
  DESCUENTO_CERO,
  DESCUENTO_TIPO,
  ESTADO_VENTA,
  estadoVentaDesdeDb,
  type Descuento,
} from "../domain/venta";
import {
  CONSUMIDOR_FINAL_LABEL,
  agregarAlCarrito,
  calcularVistaPrevia,
  editarLinea,
  quitarDelCarrito,
  editarDescuentoLinea,
  limpiarDescuentoLinea,
  type CarroLinea,
  type SeleccionCliente,
} from "./carro";
import { CartTable } from "./CartTable";
import { ClienteSelector, type PerfilClienteSeleccion } from "./ClienteSelector";
import { DiscountPanel } from "./DiscountPanel";
import { DraftList, type BorradorFila } from "./DraftList";
import { ProductSearch } from "./ProductSearch";
import { Totales } from "./Totales";
import { derivarFormaVenta, superficieRechazoCredito, type SuperficieRechazoCredito } from "./credito";

type Mensaje =
  | { kind: "ok"; text: string }
  | {
      kind: "error";
      code: string;
      text: string;
      /** Matched credit-gate surface (R-V20) — replaces the raw-code-only copy. */
      superficie?: SuperficieRechazoCredito | null;
    }
  | null;

/** A stock warning enriched with the cart product name for display only. */
type AvisoStock = StockWarning & { nombre: string };

export function PosScreen({
  esAdmin,
  puedeDevolver = false,
}: {
  readonly esAdmin: boolean;
  /** Board 02 remediation (JD-A): server-derived gate for the return affordance
   * (ROLES_DEVOLUCION). Deny-by-default; the server action stays the real gate. */
  readonly puedeDevolver?: boolean;
}) {
  const [lineas, setLineas] = useState<readonly CarroLinea[]>([]);
  const [cliente, setCliente] = useState<SeleccionCliente>({
    id: null,
    nombre: CONSUMIDOR_FINAL_LABEL,
  });
  const [descuento, setDescuento] = useState<Descuento>(DESCUENTO_CERO);
  const [editandoId, setEditandoId] = useState<number | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [confirmandoId, setConfirmandoId] = useState<number | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje>(null);
  // Board 02 (S5): a confirmed sale routes to its emitted receipt — the confirm
  // result carries facturaId; no dead end in the drafts list.
  const router = useRouter();
  const [warnings, setWarnings] = useState<readonly AvisoStock[]>([]);
  const [avisoNcf, setAvisoNcf] = useState<string | null>(null);
  const [borradores, setBorradores] = useState<readonly BorradorFila[]>([]);
  const [listaCargando, setListaCargando] = useState(true);
  // F2 (D6/R-V19): the selected client's credit facts (selector-reported, owned
  // state) and the display-only verdict of the last confirm (defensive read, D7).
  const [perfil, setPerfil] = useState<PerfilClienteSeleccion | null>(null);
  // Display-only credit verdict of the last confirm (D7); read defensively so a
  // later slice-B revert cannot break the UI. The due date arrives SERVER-computed
  // (audit PR-3 S2): the client's payment term never reaches the browser.
  type VeredictoCredito =
    | { forma: "CONTADO" }
    | { forma: "CREDITO"; fechaVencimiento: string; fechaEmision: string };
  const [veredicto, setVeredicto] = useState<VeredictoCredito | null>(null);
  // D3/R-V22: money received is CLIENT STATE ONLY — never a payload field.
  const [dineroRecibido, setDineroRecibido] = useState("");
  // D5/R-V24: the anulación Dialog snapshots the row it acts on; `motivo` is the
  // mandatory UI-gated reason (server keeps `motivo` OPTIONAL — R-V16 frozen).
  const [anulacion, setAnulacion] = useState<{
    id: number;
    total: string;
    ncf: string | null;
  } | null>(null);
  // venta-cambio-monto-recibido D5 (JD-approved): the tendered capture lives at
  // the CONFIRM step, scoped to the draft being confirmed. The composer panel
  // above stays display-only (R-V22 as amended). Dialog-local state resets with
  // every open/close, so no amount can leak across drafts.
  const [confirmacion, setConfirmacion] = useState<{
    id: number;
    total: string;
    esContado: boolean;
  } | null>(null);
  const [montoRecibidoInput, setMontoRecibidoInput] = useState("");
  const [errorMonto, setErrorMonto] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  // Concurrency: the void is fiscal (608) — disable on first click like the
  // draft confirm; the server revalidates anyway (AGENTS.md idempotency rule).
  const [anulandoId, setAnulandoId] = useState<number | null>(null);
  const vista = useMemo(
    () => calcularVistaPrevia(lineas, descuento),
    [lineas, descuento],
  );
  const forma = derivarFormaVenta(perfil);

  function aplicarBorradores(
    r: Awaited<ReturnType<typeof listarVentasAction>>,
  ): void {
    if (r.ok) {
      // Map the raw DB state through the fail-loud domain mapper (never trust a
      // bare string) before the enum compare — spec R-V13. The list keeps
      // BORRADOR (draft engine) AND CONFIRMADA (5c confirm seam) rows and drops
      // CANCELADA rows: a cancelled sale has no actionable state in the POS.
      setBorradores(
        r.data.items
          .map((i) => ({
            ...i,
            estado: estadoVentaDesdeDb(i.estado),
            clienteCredito: i.clienteCredito ?? { esConsumidorFinal: true, tipoCliente: "CONTADO" },
          }))
          .filter(
            (i) =>
              i.estado === ESTADO_VENTA.BORRADOR ||
              i.estado === ESTADO_VENTA.CONFIRMADA,
          ),
      );
    }
    setListaCargando(false);
  }

  async function recargarBorradores(): Promise<void> {
    aplicarBorradores(await listarVentasAction({ page: 1, limit: 25, soloMios: true }));
  }

  // The mount fetch settles state from the action's resolution callback (an
  // external-system boundary), never synchronously in the effect body
  // (`react-hooks/set-state-in-effect`). `listaCargando` starts true.
  useEffect(() => {
    void listarVentasAction({ page: 1, limit: 25, soloMios: true }).then(aplicarBorradores);
  }, []);

  async function guardar() {
    if (lineas.length === 0) return;
    setGuardando(true);
    setMensaje(null);
    const nombres = new Map(lineas.map((l) => [l.productoId, l.nombre]));
    const fecha = new Date().toISOString();
    const cuerpo = {
      clienteId: cliente.id,
      fecha,
      lineas: lineas.map((l) => ({
        productoId: l.productoId,
        cantidad: l.cantidad,
        precioUnitario: l.precioUnitario,
        descuento: l.descuento,
      })),
      descuentoCabecera: descuento,
    };
    const r =
      editandoId === null
        ? await crearVentaAction(cuerpo)
        : await actualizarVentaAction({ ...cuerpo, id: editandoId });

    if (r.ok) {
      const avisos = r.warnings ?? [];
      setWarnings(
        avisos.map((w) => ({ ...w, nombre: nombres.get(w.productoId) ?? `#${w.productoId}` })),
      );
      setMensaje({
        kind: "ok",
        text:
          editandoId === null
            ? `Borrador #${r.data.id} guardado. Revísalo en "Mis borradores".`
            : `Borrador #${r.data.id} actualizado.`,
      });
      setLineas([]);
      setDescuento(DESCUENTO_CERO);
      setCliente({ id: null, nombre: CONSUMIDOR_FINAL_LABEL });
      setEditandoId(null);
      void recargarBorradores();
    } else {
      setMensaje({ kind: "error", code: r.error.code, text: r.error.message });
    }
    setGuardando(false);
  }

  async function cargarBorrador(id: number) {
    const r = await obtenerVentaAction({ id });
    if (!r.ok) {
      setMensaje({ kind: "error", code: r.error.code, text: r.error.message });
      return;
    }
    const d = r.data;
    // ADR-018 / R-V7: a persisted discount stores only its RESOLVED MONEY.
    // For MONTO, the resolved money equals the input amount and descuentoTipo
    // is MONTO, so it is reconstructible. For PORCENTAJE, proration makes the
    // original percentage unrecoverable, so percentage discounts remain blocked.
    const headerDescuento =
      d.descuento !== "0.00" && d.descuentoTipo === DESCUENTO_TIPO.MONTO
        ? { descuentoTipo: DESCUENTO_TIPO.MONTO, descuentoValor: d.descuento }
        : d.descuento !== "0.00"
          ? null
          : DESCUENTO_CERO;
    if (headerDescuento === null) {
      setMensaje({
        kind: "error",
        code: EDICION_DESCUENTO_NO_DISPONIBLE,
        text: messageFor(EDICION_DESCUENTO_NO_DISPONIBLE),
      });
      return;
    }
    for (const l of d.lineas) {
      if (l.descuentoLinea !== "0.00" && l.descuentoTipo !== DESCUENTO_TIPO.MONTO) {
        setMensaje({
          kind: "error",
          code: EDICION_DESCUENTO_NO_DISPONIBLE,
          text: messageFor(EDICION_DESCUENTO_NO_DISPONIBLE),
        });
        return;
      }
    }
    setLineas(
      d.lineas.map((l) => ({
        productoId: l.productoId,
        codigo: `#${l.productoId}`,
        nombre: l.productoNombre,
        cantidad: l.cantidad,
        precioUnitario: l.precioUnitario,
        tasaItbis: l.tasaItbis,
        descuento:
          l.descuentoLinea !== "0.00" && l.descuentoTipo === DESCUENTO_TIPO.MONTO
            ? { descuentoTipo: DESCUENTO_TIPO.MONTO, descuentoValor: l.descuentoLinea }
            : DESCUENTO_CERO,
      })),
    );
    setDescuento(headerDescuento);
    setCliente({ id: d.clienteId, nombre: d.clienteNombre });
    setEditandoId(d.id);
    setMensaje({ kind: "ok", text: `Editando borrador #${d.id}.` });
  }

  async function cancelarBorrador(id: number) {
    const r = await cancelarVentaAction({ id });
    if (!r.ok) {
      setMensaje({ kind: "error", code: r.error.code, text: r.error.message });
      return;
    }
    setMensaje({ kind: "ok", text: `Venta #${id} cancelada.` });
    void recargarBorradores();
  }

  /**
   * D5/R-V24: the admin "Void sale" control opens the mandatory-reason Dialog
   * with the row snapshot. Non-admin sessions never render the control.
   */
  function abrirAnulacion(id: number) {
    const fila = borradores.find((b) => b.id === id);
    if (fila === undefined) return;
    setAnulacion({ id, total: fila.total, ncf: fila.ncf });
    setMotivo("");
  }

  function cerrarAnulacion() {
    setAnulacion(null);
    setMotivo("");
  }

  /**
   * Fiscal void (R-V24/R-V16): same `cancelarVentaAction` as the draft cancel,
   * now carrying the reason. The server stays the authorization and state
   * authority; the reason is UI-mandatory only.
   */
  async function anularVenta(id: number) {
    if (anulandoId !== null) return;
    setAnulandoId(id);
    try {
    const r = await cancelarVentaAction({ id, motivo: motivo.trim() });
    if (!r.ok) {
      setMensaje({ kind: "error", code: r.error.code, text: r.error.message });
      return;
    }
    setMensaje({
      kind: "ok",
      text: `Venta #${id} anulada — factura anulada (Formato 608), inventario reintegrado.`,
    });
    cerrarAnulacion();
    } finally {
      setAnulandoId(null);
    }
    void recargarBorradores();
  }

  /**
   * venta-cambio D5: opening the confirm interaction snapshots the row. The
   * capture input renders for CONTADO drafts only (the credit verdict is
   * server-decided; the row carries the client's credit shape so the UI can
   * gate the input without guessing).
   */
  function abrirConfirmacion(id: number) {
    const fila = borradores.find((b) => b.id === id);
    if (fila === undefined) return;
    setConfirmacion({
      id,
      total: fila.total,
      esContado: derivarFormaVenta(fila.clienteCredito) === "CONTADO",
    });
    setMontoRecibidoInput("");
    setErrorMonto(null);
  }

  function cerrarConfirmacion() {
    setConfirmacion(null);
    setMontoRecibidoInput("");
    setErrorMonto(null);
  }

  async function confirmarBorrador(id: number, montoRecibido?: string) {
    // Single-flight guard: the button is also disabled, but a double event in
    // the same render cycle must never fire a second consume (R-V15).
    if (confirmandoId !== null) return;
    setConfirmandoId(id);
    setMensaje(null);
    setAvisoNcf(null);
    const r = await confirmarVentaAction(
      montoRecibido === undefined ? { id } : { id, montoRecibido },
    );
    if (!r.ok && r.error.code === CAMBIO_INVALIDO && confirmacion !== null) {
      // The server is the authority: a typed CAMBIO_INVALIDO stays IN the
      // dialog so the operator fixes the amount or confirms without it.
      // Nothing fiscal was consumed (pre-consume guard).
      setErrorMonto(r.error.message);
      setConfirmandoId(null);
      return;
    }
    if (r.ok) {
      setMensaje({
        kind: "ok",
        text: `Venta #${r.data.id} confirmada — factura ${r.data.ncf}.`,
      });
      // Board 02 (S5 remediation, JD-A): route to the receipt ONLY for a cash
      // confirm WITHOUT an NCF warning — a CREDITO confirm must stay on screen
      // so the user reads the due-date verdict, and an NCF_UMBRAL_90 confirm
      // must keep its warning banner visible. Navigation never unmounts them.
      if (
        r.data.facturaId !== null &&
        r.data.credito.forma === "CONTADO" &&
        r.data.ncfWarning === null
      ) {
        router.push(`/venta/factura/${r.data.facturaId}`);
      }
      if (r.data.ncfWarning !== null) setAvisoNcf(r.data.ncfWarning);
      // Display-only verdict (D7/R-V19): derive the due date for presentation,
      // persist nothing, send nothing. Absent/CONTADO → no due-date block.
      if (
        "credito" in r.data &&
        r.data.credito !== undefined &&
        r.data.credito.forma === "CREDITO"
      ) {
        setVeredicto(r.data.credito);
      } else {
        setVeredicto(null);
      }
      void recargarBorradores();
      cerrarConfirmacion();
    } else {
      // R-V20 (D6): the credit-gate surface check runs FIRST — a cataloged
      // credit rejection renders its dedicated Card+Badge surface; nothing
      // else changes (the sale stays BORRADOR, fixed backend semantics).
      setMensaje({
        kind: "error",
        code: r.error.code,
        text: r.error.message,
        superficie: superficieRechazoCredito(r.error.code),
      });
      cerrarConfirmacion();
    }
    setConfirmandoId(null);
  }

  // Save-button caption: flat if/else instead of the previous nested ternary
  // (S3358). Same state → same label; no behavior change.
  let etiquetaBotonGuardar: string;
  if (guardando) {
    etiquetaBotonGuardar = "Guardando…";
  } else if (editandoId === null) {
    etiquetaBotonGuardar = "Guardar borrador";
  } else {
    etiquetaBotonGuardar = `Actualizar borrador #${editandoId}`;
  }

  return (
    <main className="flex w-full flex-col gap-4 p-4 md:p-6 xl:px-8">
      <h1 className="font-serif text-2xl font-normal text-ink">
        Punto de venta
      </h1>
      <p className="text-sm text-ink-muted">
        Arma un carrito y guárdalo como borrador; luego confírmalo para emitir su
        factura fiscal (NCF). Los pagos llegan en una fase posterior.
      </p>

      {mensaje !== null && mensaje.kind === "error" && mensaje.superficie ? (
        <Card role="status" aria-live="polite" className="bg-danger/10" aria-label="Rechazo de crédito">
          <CardContent className="flex items-start gap-3 p-4">
            <Badge variant="destructive">{mensaje.superficie.titulo}</Badge>
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium">{mensaje.superficie.texto}</span>
              <span className="text-sm text-ink-muted">{mensaje.text}</span>
            </div>
          </CardContent>
        </Card>
      ) : mensaje !== null && (
        <Card
          role="status"
          aria-live="polite"
          className={mensaje.kind === "ok" ? "bg-success-bg" : "bg-danger/10"}
        >
          <CardContent className="flex items-start gap-2 p-4">
            {mensaje.kind === "error" ? (
              <Badge variant="destructive" className="font-mono text-xs">
                [{mensaje.code}]
              </Badge>
            ) : (
              <Badge variant="outline">OK</Badge>
            )}
            <span className="text-sm">{mensaje.text}</span>
          </CardContent>
        </Card>
      )}

      {avisoNcf !== null && (
        <Card
          role="alert"
          aria-label="Aviso de rango NCF"
          className="bg-warn-bg ring-warn"
        >
          <CardContent className="p-4">
            <Badge variant="outline">
              Rango NCF al 90% — {avisoNcf}
            </Badge>
            <p className="mt-2 text-sm text-ink">
              El rango de secuencias actual está por agotarse; solicita un nuevo rango
              antes de que se bloquee la confirmación.
            </p>
          </CardContent>
        </Card>
      )}

      {warnings.length > 0 && (
        <Card
          role="alert"
          aria-live="assertive"
          className="bg-warn-bg ring-warn"
        >
          <CardContent className="p-4">
            <Badge variant="destructive">
              Stock insuficiente (aviso — el borrador se guardó igualmente)
            </Badge>
            <ul className="mt-2 list-inside list-disc text-sm text-ink">
              {warnings.map((w) => (
                <li key={w.productoId} data-producto-id={w.productoId}>
                  {w.nombre}: solicitado {w.requested}, disponible {w.available}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Grid reflow (fluid-layout T5, artboard 04; keypad removed 2026-12-13
          per owner decision): two columns — forms | cart+totals. The 2xl form
          column keeps its fixed 400px cap so wide screens don't stretch it. */}
      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <ClienteSelector
            value={cliente}
            onChange={setCliente}
            onPerfilSeleccionado={setPerfil}
          />
          <ProductSearch onAdd={(p) => setLineas((prev) => agregarAlCarrito(prev, p))} />
          {esAdmin && <DiscountPanel descuento={descuento} onChange={setDescuento} />}
        </div>
        <div className="flex flex-col gap-4 lg:col-start-2 lg:row-start-1 2xl:col-start-2 2xl:row-start-1">
          <CartTable
            lineas={vista.porLinea}
            puedeDescontar={esAdmin}
            onCantidadChange={(id, v) =>
              setLineas((prev) => editarLinea(prev, id, "cantidad", v))
            }
            onPrecioChange={(id, v) =>
              setLineas((prev) => editarLinea(prev, id, "precioUnitario", v))
            }
            onRemove={(id) => setLineas((prev) => quitarDelCarrito(prev, id))}
            onDescuentoLineaChange={(id, parcial) =>
              setLineas((prev) => editarDescuentoLinea(prev, id, parcial))
            }
            onDescuentoLineaClear={(id) =>
              setLineas((prev) => limpiarDescuentoLinea(prev, id))
            }
          />
          {/* Credit context strip (D6/R-V19): derived indicator — NO toggle
              control exists anywhere. "Contado (Consumidor Final)" when no
              client is selected; "Crédito" plus its term as a separate element
              when credit is derived; "Contado" otherwise. Post-confirm CREDITO
              verdicts add the derived due date as presentation-only text
              (ADR-017: nothing is persisted). */}
          <div className="flex flex-wrap items-center gap-3">
            {forma === "CREDITO" ? (
              <>
                <Badge variant="secondary">Crédito</Badge>
                {perfil !== null && perfil.plazoCreditoDias !== null && (
                  <span className="border-l border-line pl-3 text-sm text-ink-muted">
                    {perfil.plazoCreditoDias} días
                  </span>
                )}
              </>
            ) : (
              <Badge variant="outline">
                {cliente.id === null ? "Contado (Consumidor Final)" : "Contado"}
              </Badge>
            )}
            {veredicto !== null && veredicto.forma === "CREDITO" && (
              <span className="text-sm text-ink-muted">
                Vencimiento: {veredicto.fechaVencimiento}
              </span>
            )}
          </div>
          <Totales
            totales={vista.totales}
            dineroRecibido={dineroRecibido}
            onDineroRecibidoChange={setDineroRecibido}
          />
          <div className="flex items-center gap-4">
            <Button
              type="button"
              size="pos"
              onClick={guardar}
              disabled={lineas.length === 0 || guardando}
            >
              {etiquetaBotonGuardar}
            </Button>
            {editandoId !== null && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditandoId(null);
                  setLineas([]);
                  setDescuento(DESCUENTO_CERO);
                  setCliente({ id: null, nombre: CONSUMIDOR_FINAL_LABEL });
                  setMensaje(null);
                }}
              >
                Descartar edición
              </Button>
            )}
          </div>
        </div>
      </div>

      <DraftList
        items={borradores}
        cargando={listaCargando}
        editandoId={editandoId}
        confirmandoId={confirmandoId}
        puedeAnular={esAdmin}
        puedeDevolver={puedeDevolver}
        onLoad={(id) => void cargarBorrador(id)}
        onCancel={(id) => void cancelarBorrador(id)}
        onConfirm={abrirConfirmacion}
        onAnular={abrirAnulacion}
      />

      {/* D5/R-V24: mandatory-reason void Dialog. The fiscal wording keeps the
          "Formato 608" reference; the rest of the copy is Spanish like every
          other POS surface (owner decision d). */}
      <Dialog
        open={anulacion !== null}
        onOpenChange={(open) => {
          if (!open) cerrarAnulacion();
        }}
      >
        <DialogContent aria-label="Anular venta">
          <DialogHeader>
            <DialogTitle>Anular venta #{anulacion?.id ?? ""}</DialogTitle>
            <DialogDescription>
              Esto anula la factura NCF {anulacion?.ncf ?? "—"} (estado fiscal
              Anulada - Formato 608) y reintegra el inventario de la venta. No se
              puede deshacer.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1">
            <Label htmlFor="anulacion-motivo">Motivo de la anulación</Label>
            <Input
              id="anulacion-motivo"
              aria-label="Motivo de la anulación"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cerrarAnulacion}>
              Conservar venta
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="pos"
              disabled={motivo.trim() === "" || anulandoId !== null}
              onClick={() => {
                if (anulacion === null) return;
                void anularVenta(anulacion.id);
              }}
            >
              Anular venta
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* venta-cambio D5: the tendered capture lives IN the confirm step,
          scoped to the draft being confirmed. The input renders for CONTADO
          drafts only — a CREDITO draft shows no input (the server would
          reject the amount anyway, but the UI never sends it blind). */}
      <Dialog
        open={confirmacion !== null}
        onOpenChange={(open) => {
          if (!open) cerrarConfirmacion();
        }}
      >
        <DialogContent aria-label="Confirmar venta">
          <DialogHeader>
            <DialogTitle>Confirmar venta #{confirmacion?.id ?? ""}</DialogTitle>
            <DialogDescription>
              Total a pagar: {" "}
              <span className="tabular-nums font-semibold">
                {confirmacion === null ? "" : formatearMonto(confirmacion.total)}
              </span>
              {confirmacion?.esContado
                ? ". Si el cliente pagó en efectivo, anota cuánto recibiste para calcular el cambio."
                : ". Esta venta es a crédito: no se registra efectivo recibido."}
            </DialogDescription>
          </DialogHeader>
          {confirmacion?.esContado ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="confirmar-monto-recibido">Monto recibido (opcional)</Label>
              <Input
                id="confirmar-monto-recibido"
                aria-label="Monto recibido"
                inputMode="decimal"
                value={montoRecibidoInput}
                onChange={(e) => {
                  setMontoRecibidoInput(e.target.value);
                  setErrorMonto(null);
                }}
              />
              {errorMonto !== null && (
                <p role="alert" className="text-xs text-danger">
                  {errorMonto}
                </p>
              )}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cerrarConfirmacion}>
              Volver
            </Button>
            <Button
              type="button"
              size="pos"
              disabled={confirmandoId !== null}
              onClick={() => {
                if (confirmacion === null) return;
                const entrada = montoRecibidoInput.trim();
                // Client-side pre-check (D3): only a parseable POSITIVE amount
                // covering the total is sent; anything else either omits the
                // field (empty → confirm exactly as today) or shows the inline
                // error without any call. The server re-validates.
                if (entrada === "") {
                  void confirmarBorrador(confirmacion.id);
                  return;
                }
                if (!/^\d{1,9}(\.\d{1,2})?$/.test(entrada)) {
                  setErrorMonto("Monto inválido: usa solo dígitos y punto decimal.");
                  return;
                }
                if (new Decimal(entrada).lessThanOrEqualTo(0)) {
                  setErrorMonto("El monto recibido debe ser mayor que cero.");
                  return;
                }
                if (new Decimal(entrada).lessThan(new Decimal(confirmacion.total))) {
                  setErrorMonto(
                    `El monto recibido no cubre el total (${formatearMonto(confirmacion.total)}). Corrígelo o confirma sin anotarlo.`,
                  );
                  return;
                }
                void confirmarBorrador(confirmacion.id, entrada);
              }}
            >
              Confirmar venta
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
