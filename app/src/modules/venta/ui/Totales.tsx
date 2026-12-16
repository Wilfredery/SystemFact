"use client";

/**
 * Running totals with the gravado/exento ITBIS breakdown (spec R-V14).
 * Purely presentational over the preview produced by the domain calculators;
 * `subtotalGravado`/`subtotalExento` are returned-only figures (R-V6) and are
 * shown here but never persisted by 5b.
 */

import type { TotalesVenta } from "../domain/venta";
import { formatearMonto } from "@/shared/ui/format";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { calcularVuelto } from "./credito";

/**
 * Quick-amounts row (board 02 decision S2): exact payment = 1 tap. Rendered
 * only inside the money-received slot (vueltoSlot) — Totales keeps today's
 * shape when the slot props are absent.
 *
 * EXPORTED for board 03 (S15): the cobros payment-confirmation modal reuses the
 * SAME row and wording, with `total` bound to the invoice's derived pending
 * balance, so "Exacto" means "pay the whole receivable" on both surfaces and the
 * amount shape stays one definition.
 */
const MONTOS_RAPIDOS = [100, 200, 500, 1000, 2000, 5000] as const;

export function MontosRapidos({
  onSeleccion,
  total,
}: {
  readonly onSeleccion: (v: string) => void;
  readonly total: string;
}) {
  return (
    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Montos rápidos">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label="Monto rápido exacto"
        onClick={() => onSeleccion(total)}
      >
        Exacto
      </Button>
      {MONTOS_RAPIDOS.map((monto) => (
        <Button
          key={monto}
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Monto rápido ${monto}`}
          onClick={() => onSeleccion(String(monto))}
        >
          RD${monto.toLocaleString("en-US")}
        </Button>
      ))}
    </div>
  );
}

function Fila({ etiqueta, valor, fuerte = false }: { readonly etiqueta: string; readonly valor: string; readonly fuerte?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-6 py-2 ${fuerte ? "text-base font-semibold text-ink" : "text-sm text-ink"}`}>
      <span>{etiqueta}</span>
      <span className="tabular-nums">{formatearMonto(valor)}</span>
    </div>
  );
}

export function Totales({
  totales,
  dineroRecibido,
  onDineroRecibidoChange,
  onFocusDineroRecibido,
}: {
  readonly totales: TotalesVenta;
  /** F2 (D3/R-V22) optional vuelto slot: absent props = today's Totales shape. */
  readonly dineroRecibido?: string;
  readonly onDineroRecibidoChange?: (v: string) => void;
  /** D4/R-V23: focusing the money input retargets the shared keypad. */
  readonly onFocusDineroRecibido?: () => void;
}) {
  const vueltoSlot = onDineroRecibidoChange !== undefined && dineroRecibido !== undefined;
  const vuelto = calcularVuelto(totales.total, dineroRecibido ?? "");
  const estado = vuelto.estado;
  return (
    <Card aria-label="Totales">
      <CardHeader>
        <CardTitle className="text-sm font-semibold">Totales</CardTitle>
      </CardHeader>
      <CardContent>
        <Fila etiqueta="Subtotal" valor={totales.subtotal} />
        <Fila etiqueta="Descuento" valor={totales.descuento} />
        <Fila etiqueta="Gravado" valor={totales.subtotalGravado} />
        <Fila etiqueta="Exento" valor={totales.subtotalExento} />
        <Fila etiqueta="ITBIS" valor={totales.itbis} />
        <Fila etiqueta="Total" valor={totales.total} fuerte />
        {vueltoSlot && (
          <div className="mt-2 border-t border-line pt-2">
            <Input
              type="text"
              inputMode="decimal"
              value={dineroRecibido}
              onChange={(e) => onDineroRecibidoChange(e.target.value)}
              onFocus={() => onFocusDineroRecibido?.()}
              aria-label="Monto recibido"
              placeholder="0.00"
              className="min-h-12 w-full text-right"
            />
            <MontosRapidos onSeleccion={onDineroRecibidoChange} total={totales.total} />
            {estado === "VUELTO" && (
              <div className="mt-2 flex items-center gap-2">
                <span className="text-sm font-semibold text-ink tabular-nums">
                  Vuelto {formatearMonto(vuelto.monto)}
                </span>
                <Badge variant="outline">Solo referencia</Badge>
              </div>
            )}
            {estado === "FALTA" && (
              <div className="mt-2 flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-ink tabular-nums">
                    Falta {formatearMonto(vuelto.monto)}
                  </span>
                  <Badge variant="outline">Solo referencia</Badge>
                </div>
              </div>
            )}
            {(estado === "SIN_DATOS") && null}
            <p className="mt-1 text-xs text-ink-muted">
              La venta registra el total completo de la factura. No es un pago.
            </p>
            {estado === "FALTA" && (
              <p className="text-xs text-ink-muted">
                El faltante se muestra como referencia; la venta confirmada siempre registra el total completo.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
