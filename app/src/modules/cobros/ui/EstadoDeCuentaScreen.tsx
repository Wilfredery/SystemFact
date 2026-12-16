"use client";

/**
 * Customer estado de cuenta (fase-6 PR-4, spec R-C7 / R-B1).
 *
 * One customer's statement: their VIGENTE receivables with total, applied cobros,
 * pending balance and the DERIVED payment state. Every number is read from the
 * SAME canonical view — via `consultarEstadoDeCuentaAction` (R-C9: the board
 * page is the OUTSTANDING-filtered slice; the statement needs the WHOLE account,
 * settled rows included, so it rides the dedicated full read) — and narrowed to
 * the given customer client-side: there is no per-customer balance query and
 * nothing is cached (ADR-017: a re-open always shows the latest committed
 * payment). The only thing this view adds over the board is the inclusion of
 * fully settled (`PAGADA`) invoices, because a statement lists the whole
 * account, not just what is collectable.
 *
 * Client island for the fetch + the S15 collection modal only; it computes NO
 * money.
 *
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4, T4 PR #3): the sub-screen
 * aligns with the board — a serif document h1 with the client as a structural
 * sibling, state chips that pair a color dot with their text label, and
 * structural separations instead of middle-dot joins.
 */

import { buttonVariants } from "@/components/ui/button";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Decimal } from "decimal.js";
import { consultarEstadoDeCuentaAction } from "@/modules/cobros/http/actions";
import type { SaldoCxCVista } from "@/modules/cobros/application/consultar-saldo-cxc";
import type { EstadoPagoDerivado } from "@/modules/cobros/domain/pago";
import { formatearFechaSD, formatearMonto } from "@/shared/ui/format";
import { ModalRegistrarPago } from "./ModalRegistrarPago";

const ETIQUETA_ESTADO: Record<EstadoPagoDerivado, string> = {
  PENDIENTE: "Pendiente",
  PARCIAL: "Parcial",
  PAGADA: "Pagada",
};

/**
 * The state chip's dot tone, one token per derived state. The previous pill
 * mapped PAGADA to `bg-success-bg text-ink`, breaking the ratified status pair
 * (design/system.md: `text-success-fg` on `bg-success-bg`); every state now
 * pairs a color dot with its text label, exactly like the board's chip.
 */
const CLASE_PUNTO_ESTADO: Record<EstadoPagoDerivado, string> = {
  PENDIENTE: "bg-ink-muted",
  PARCIAL: "bg-link",
  PAGADA: "bg-success-fg",
};

/** Outlined ink chip pairing a color dot with its readable label (board pattern). */
function ChipEstado({
  facturaId,
  enMora,
  estadoPago,
}: {
  readonly facturaId: number;
  readonly enMora: boolean;
  readonly estadoPago: EstadoPagoDerivado;
}) {
  return (
    <span
      data-testid={`estado-cuenta-estado-${facturaId}`}
      className="inline-flex items-center gap-1.5 rounded-md border border-ink/55 bg-surface px-2 py-0.5 text-xs font-medium text-ink"
    >
      <span
        aria-hidden="true"
        className={`h-[7px] w-[7px] shrink-0 rounded-full ${
          enMora ? "bg-danger" : CLASE_PUNTO_ESTADO[estadoPago]
        }`}
      />
      {enMora ? "En mora" : ETIQUETA_ESTADO[estadoPago]}
    </span>
  );
}

export function EstadoDeCuentaScreen({ clienteId }: { readonly clienteId: number }) {
  const [filas, setFilas] = useState<readonly SaldoCxCVista[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // S15: the shared confirmation modal, opened for ONE invoice at a time. The
  // pending balance is a snapshot of the canonical read, never a computed value.
  const [cobro, setCobro] = useState<{
    facturaId: number;
    saldoPendiente: string;
  } | null>(null);

  function aplicar(r: Awaited<ReturnType<typeof consultarEstadoDeCuentaAction>>): void {
    if (r.ok) {
      setFilas(r.data);
      setError(null);
    } else {
      setError(`[${r.error.code}] ${r.error.message}`);
    }
    setCargando(false);
  }

  // Reload after a committed collection (a normal handler call, not in an effect).
  async function recargar(): Promise<void> {
    aplicar(await consultarEstadoDeCuentaAction({}));
  }

  // The mount fetch settles state from the action's resolution callback (an
  // external-system boundary), never synchronously in the effect body.
  useEffect(() => {
    void consultarEstadoDeCuentaAction({}).then(aplicar);
  }, []);

  // Narrow the canonical set to this customer; the aggregate is the only data
  // source, so a foreign clienteId simply yields an empty statement (never a leak —
  // the read is already tenant-scoped by the action's RLS GUCs).
  const cuentas = filas.filter((f) => f.clienteId === clienteId);
  // Sum the derived pending balances with `decimal.js` (never a float — AGENTS.md
  // "Money = Decimal"); a display aggregate of already-derived facts.
  const totalPend = cuentas
    .reduce((acc, c) => acc.plus(new Decimal(c.saldoPendiente)), new Decimal(0))
    .toFixed(2);

  if (cargando) {
    return <p className="text-sm text-ink-muted">Cargando estado de cuenta…</p>;
  }
  if (error !== null) {
    return (
      <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
        {error}
      </p>
    );
  }

  return (
    <div className="estado-print-doc flex flex-col gap-4">
      {/* Print isolation: only the statement prints, never the app shell or the
          row actions (same pattern as FacturaPrintScreen / ReciboReprintScreen). */}
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .estado-print-doc, .estado-print-doc * { visibility: visible; }
          .estado-print-doc { position: absolute; inset: 0; margin: 0; background: #ffffff !important; color: #18181b !important; }
          .estado-print-doc * { color: #18181b !important; border-color: #d4d4d8 !important; background-color: transparent !important; }
          .no-print { display: none !important; }
        }
        @page { margin: 12mm; }
      `}</style>
      <header className="flex items-center justify-between">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="font-serif text-2xl font-normal text-ink">
            Estado de cuenta
          </h1>
          <span
            data-testid="estado-cuenta-cliente"
            className="border-l border-line pl-2 text-sm text-ink-muted"
          >
            Cliente #{clienteId}
          </span>
        </div>
        <div className="no-print flex items-center gap-2">
          {cuentas.length > 0 && (
            <button
              type="button"
              onClick={() => {
                // `print` is absent in a non-browser test host; never throw the UI.
                if (typeof window !== "undefined") window.print();
              }}
              aria-label="Imprimir estado de cuenta"
              data-testid="estado-cuenta-imprimir"
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              Imprimir
            </button>
          )}
          <Link
            href="/cobros/cxc-board"
            className="rounded border border-line px-2 py-1 text-xs font-medium text-ink"
          >
            Volver al tablero
          </Link>
        </div>
      </header>

      {cuentas.length === 0 ? (
        <p className="text-sm text-ink-muted">
          Sin facturas vigentes para este cliente.
        </p>
      ) : (
        <>
          <p
            data-testid="estado-cuenta-pendiente-total"
            className="text-sm text-ink"
          >
            Saldo total pendiente:{" "}
            <span className="font-semibold tabular-nums">{formatearMonto(totalPend)}</span>
          </p>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {cuentas.map((f) => {
              const pagada = f.estadoPago === "PAGADA";
              return (
                <li
                  key={f.facturaId}
                  data-testid={`estado-cuenta-fila-${f.facturaId}`}
                  className="px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <p className="text-sm font-medium text-ink">
                          Factura #{f.facturaId}
                        </p>
                        <span className="border-l border-line pl-2 text-sm tabular-nums text-ink">
                          Total {formatearMonto(f.total)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                        <span className="tabular-nums">
                          Cobros aplicados {formatearMonto(f.cobrosAplicados)}
                        </span>
                        <span className="border-l border-line pl-2 tabular-nums">
                          Pendiente {formatearMonto(f.saldoPendiente)}
                        </span>
                        <ChipEstado
                          facturaId={f.facturaId}
                          enMora={f.enMora}
                          estadoPago={f.estadoPago}
                        />
                        <span className="border-l border-line pl-2 tabular-nums">
                          Vence {formatearFechaSD(f.vencimiento)}
                        </span>
                      </div>
                    </div>
                    {!pagada && (
                      <button
                        type="button"
                        onClick={() =>
                          setCobro({
                            facturaId: f.facturaId,
                            saldoPendiente: f.saldoPendiente,
                          })
                        }
                        aria-label={`Cobrar factura ${f.facturaId}`}
                        aria-haspopup="dialog"
                        className={`no-print ${buttonVariants({ variant: "outline", size: "sm" })}`}
                      >
                        Cobrar
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <ModalRegistrarPago
        abierto={cobro !== null}
        facturaId={cobro?.facturaId ?? 0}
        saldoPendiente={cobro?.saldoPendiente ?? "0.00"}
        onCerrar={() => setCobro(null)}
        onCobrado={recargar}
      />
    </div>
  );
}
