"use client";

/**
 * "Mis borradores" list (spec R-V14, fase-5c slice): the acting user's own
 * BORRADOR drafts AND CONFIRMADA rows with their emitted NCF. Draft rows keep
 * load/edit, cancel and the fase-5c CONFIRM control (single-shot: disabled while
 * a confirm is in flight so a double-click never consumes twice, R-V15).
 * CONFIRMADA rows render their NCF, the return control and — for admin
 * sessions only — an `Anular venta` control that opens the mandatory-reason
 * Dialog (R-V24, D5); the Dialog submit routes to `cancelarVentaAction` and the
 * row leaves the list. CONFIRMADA rows lose ALL draft affordances (no edit, no
 * confirm, no draft-cancel — a confirmed sale is no longer a draft). In-place
 * edit is offered only for zero-discount drafts (see `PosScreen.cargarBorrador`
 * — a persisted `PORCENTAJE` discount is not recoverable, ADR-018).
 *
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4): the status is an outlined
 * chip pairing a color dot with its text label (same pattern as the cobros
 * board), and row facts separate structurally instead of dot-joined strings.
 */

import { useState } from "react";
import { ESTADO_VENTA, type EstadoVenta } from "../domain/venta";
import { DevolverButton } from "@/modules/devolucion/ui/DevolverButton";
import { formatearFechaSD, formatearMonto } from "@/shared/ui/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** `Decimal(12,2)` canonical zero-discount money (the persisted `descuento`). */
const DESCUENTO_CERO_MONEY = "0.00";

export interface BorradorFila {
  readonly id: number;
  readonly fecha: string;
  readonly estado: EstadoVenta;
  readonly total: string;
  readonly descuento: string;
  readonly clienteNombre: string;
  /** venta-cambio D5: the draft's credit shape — the confirm capture shows only for CONTADO. */
  readonly clienteCredito: { readonly esConsumidorFinal: boolean; readonly tipoCliente: string };
  readonly usuarioNombre: string;
  /** NCF of the emitted invoice — CONFIRMADA rows only. */
  readonly ncf: string | null;
  /** Id of the emitted invoice — the print view resolves by it; null on drafts. */
  readonly facturaId: number | null;
}

export function DraftList({
  items,
  cargando,
  editandoId,
  confirmandoId,
  puedeAnular,
  puedeDevolver,
  onLoad,
  onCancel,
  onConfirm,
  onAnular,
}: {
  readonly items: readonly BorradorFila[];
  readonly cargando: boolean;
  readonly editandoId: number | null;
  /** Sale id whose confirm is in flight; its button is disabled (single-shot). */
  readonly confirmandoId: number | null;
  /** UI gate only (D5): non-admin sessions never see the Void control; the
   * server action's role path stays the real authorization (R-V16). */
  readonly puedeAnular: boolean;
  /** Board 02 remediation (JD-A): hide the return affordance for roles that
   * ROLES_DEVOLUCION denies (e.g. Despachador) instead of showing a button
   * that always fails NO_AUTORIZADO. Server-side gate unchanged. */
  readonly puedeDevolver?: boolean;
  readonly onLoad: (id: number) => void;
  readonly onCancel: (id: number) => void;
  readonly onConfirm: (id: number) => void;
  /** Opens the mandatory-reason void Dialog (R-V24); never cancels directly. */
  readonly onAnular: (id: number) => void;
}) {
  // Board 02 (S6): collapsed by default so the POS screen matches the
  // wireframe's clean state; the header toggles the row list.
  const [abierto, setAbierto] = useState(false);
  return (
    <Card aria-label="Mis borradores">
      <CardHeader>
        <button
          type="button"
          onClick={() => setAbierto((v) => !v)}
          aria-expanded={abierto}
          aria-controls="my-drafts-list"
          className="flex w-full items-center justify-between rounded-md text-left text-ink outline-none hover:bg-surface-muted focus-visible:ring-3 focus-visible:ring-link/50"
        >
          <CardTitle className="text-sm font-semibold">Mis borradores</CardTitle>
          <span className="text-xs text-ink-muted">
            {items.length > 0 && !abierto
              ? `${items.length} ${items.length === 1 ? "fila" : "filas"} — toca para expandir`
              : abierto
                ? "▾"
                : "▸"}
          </span>
        </button>
      </CardHeader>
      <CardContent id="my-drafts-list">
        {cargando && <p className="text-sm text-ink-muted">Cargando…</p>}
        {!cargando && items.length === 0 && (
          <p className="text-sm text-ink-muted">Aún no hay borradores guardados.</p>
        )}
        {!cargando && items.length > 0 && abierto && (
          <ul className="divide-y divide-line">
            {items.map((d) => {
              // A discounted draft is view/cancel only (see `cargarBorrador`).
              const editable = d.descuento === DESCUENTO_CERO_MONEY;
              const esBorrador = d.estado === ESTADO_VENTA.BORRADOR;
              return (
                <li
                  key={d.id}
                  data-testid={`venta-fila-${d.id}`}
                  className="flex items-center justify-between gap-4 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                      <span>#{d.id}</span>
                      {esBorrador ? (
                        <>
                          <span className="border-l border-line pl-2">{d.clienteNombre}</span>
                          <span className="border-l border-line pl-2 tabular-nums">
                            {formatearMonto(d.total)}
                          </span>
                        </>
                      ) : (
                        <>
                          <span
                            data-testid={`venta-estado-${d.id}`}
                            className="inline-flex items-center gap-1.5 rounded-md border border-ink/55 bg-surface px-2 py-0.5 text-xs font-medium text-ink"
                          >
                            <span
                              aria-hidden="true"
                              className="h-[7px] w-[7px] shrink-0 rounded-full bg-success-fg"
                            />
                            Confirmada
                          </span>
                          {d.ncf !== null && (
                            <span className="font-mono text-xs text-ink-muted">NCF {d.ncf}</span>
                          )}
                          {d.facturaId !== null && (
                            <a
                              href={`/venta/factura/${d.facturaId}`}
                              aria-label={`Ver factura ${d.ncf ?? ""}`.trim()}
                              className="text-xs text-link hover:underline"
                            >
                              Ver factura
                            </a>
                          )}
                          <span className="border-l border-line pl-2 tabular-nums">
                            {formatearMonto(d.total)}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <span className="tabular-nums">{formatearFechaSD(d.fecha)}</span>
                      <span className="border-l border-line pl-2">{d.usuarioNombre}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {esBorrador ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="pos"
                          onClick={() => onLoad(d.id)}
                          disabled={!editable || editandoId === d.id}
                          aria-label={`Editar borrador ${d.id}`}
                          title={
                            editable
                              ? undefined
                              : "Los borradores con descuento no se pueden reeditar aquí"
                          }
                        >
                          {editandoId === d.id ? "Editando" : "Editar"}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive-outline"
                          size="pos"
                          onClick={() => onCancel(d.id)}
                          aria-label={`Cancelar borrador ${d.id}`}
                        >
                          Cancelar
                        </Button>
                        <Button
                          type="button"
                          size="pos"
                          onClick={() => onConfirm(d.id)}
                          disabled={confirmandoId === d.id}
                          aria-label={`Confirmar borrador ${d.id}`}
                        >
                          {confirmandoId === d.id ? "Confirmando…" : "Confirmar"}
                        </Button>
                      </>
                    ) : (
                      <>
                        {puedeDevolver && <DevolverButton ventaId={d.id} />}
                        {puedeAnular && (
                          <Button
                            type="button"
                            variant="destructive-outline"
                            size="pos"
                            onClick={() => onAnular(d.id)}
                            aria-label={`Anular venta ${d.id}`}
                            title="Anula la venta y su factura fiscal (Formato 608)"
                          >
                            Anular venta
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
