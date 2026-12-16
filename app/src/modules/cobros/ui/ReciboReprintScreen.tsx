"use client";

/**
 * Receipt reprint screen (fase-6 PR-4, spec R-C4).
 *
 * Shows a persisted, PRINTABLE receipt identified by its company-serialized
 * `correlativoRecibo`. A receipt is a NON-FISCAL document — it is a copy of a
 * payment already reflected on its VIGENTE invoice; the invoice's own NCF appears
 * for cross-reference only and the screen says so explicitly (R-C4: "Receipts MUST be
 * reprintable and MUST NOT be fiscal documents"). Reprinting NEVER emits a new tax
 * document or a new receipt number.
 *
 * Client island for the fetch + `window.print()` only; the payment facts come from
 * `consultarReciboAction` (the module's thin read adapter), which enforces the
 * tenant/role scope and maps a missing/foreign number to `PAGO_NO_ENCONTRADO`.
 *
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4, T4 PR #3): the screen was
 * already near the identity — the non-fiscal notice drops its uppercase eyebrow
 * (sentence case), the header rule uses the family's derived dotted tone and the
 * concept facts separate structurally instead of a middle-dot join. The print
 * block (and its intentional hex values) is never restyled.
 */

import { buttonVariants } from "@/components/ui/button";
import { useEffect, useState } from "react";
import Link from "next/link";
import { consultarReciboAction } from "@/modules/cobros/http/actions";
import type { ReciboVista } from "@/modules/cobros/application/consultar-recibo";
import { formatearFechaSD, formatearMonto } from "@/shared/ui/format";

/**
 * The receiver header's dotted separator, derived from the registry exactly like
 * the cobros board (70% ink-muted + 30% line: 3.4:1 light / 4.7:1 dark), never
 * a new hex. Scoped inline; the print block below stays untouched.
 */
const ESTILO_REGLA_RECIBO = `
      .recibo-regla-cabecera {
        border-bottom: 1px dotted color-mix(in srgb, var(--ink-muted) 70%, var(--line));
      }
    `;

export function ReciboReprintScreen({ correlativo }: { readonly correlativo: number }) {
  const [recibo, setRecibo] = useState<ReciboVista | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function aplicar(r: Awaited<ReturnType<typeof consultarReciboAction>>): void {
    if (r.ok) {
      setRecibo(r.data);
      setError(null);
    } else {
      setError(`[${r.error.code}] ${r.error.message}`);
    }
    setCargando(false);
  }

  // The mount fetch settles state from the action's resolution callback (an
  // external-system boundary), never synchronously in the effect body.
  useEffect(() => {
    void consultarReciboAction({ correlativoRecibo: correlativo }).then(aplicar);
  }, [correlativo]);

  if (cargando) {
    return <p className="text-sm text-ink-muted">Cargando recibo…</p>;
  }
  if (error !== null || recibo === null) {
    return (
      <div className="flex flex-col gap-3">
        <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {error ?? "Recibo no encontrado."}
        </p>
        <Link
          href="/cobros/cxc-board"
          className="text-xs text-link hover:underline"
        >
          Volver al tablero
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4">
      {/* Print isolation: only the receipt prints, never the app shell
          (mirrors FacturaPrintScreen; print-audit defect #1). */}
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .recibo-print-doc, .recibo-print-doc * { visibility: visible; }
          .recibo-print-doc { position: absolute; inset: 0; margin: 0; border: 0 !important; background: #ffffff !important; color: #18181b !important; }
          .recibo-print-doc * { color: #18181b !important; border-color: #d4d4d8 !important; }
          .no-print { display: none !important; }
        }
        @page { margin: 12mm; }
      `}</style>
      <style>{ESTILO_REGLA_RECIBO}</style>
      <div className="no-print flex items-center justify-between">
        <Link
          href="/cobros/cxc-board"
          className="rounded border border-line px-2 py-1 text-xs font-medium text-ink"
        >
          Volver al tablero
        </Link>
        <button
          type="button"
          onClick={() => {
            // `print` is absent in a non-browser test host; never throw the UI.
            if (typeof window !== "undefined") window.print();
          }}
          aria-label="Imprimir recibo"
          className={buttonVariants({ variant: "default" })}
        >
          Imprimir
        </button>
      </div>

      <article
        data-testid="recibo-reprint"
        className="recibo-print-doc rounded-lg border border-line bg-surface p-6"
      >
        <header className="recibo-regla-cabecera border-b border-dotted pb-3">
          <h1 className="text-base font-bold text-ink">
            {recibo.empresaNombre}
          </h1>
          <p className="text-xs text-ink-muted">Recibo de cobro</p>
        </header>

        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-ink-muted">Recibo #</dt>
          <dd data-testid="recibo-correlativo" className="font-mono text-ink">
            {recibo.correlativoRecibo}
          </dd>
          <dt className="text-ink-muted">Fecha</dt>
          <dd className="text-ink">
            {formatearFechaSD(recibo.fecha)}
          </dd>
          <dt className="text-ink-muted">Cliente</dt>
          <dd className="text-ink">{recibo.clienteNombre}</dd>
          <dt className="text-ink-muted">Factura (NCF)</dt>
          <dd className="font-mono text-xs text-ink">
            {recibo.facturaNcf}
          </dd>
          <dt className="text-ink-muted">Concepto</dt>
          <dd className="text-ink">
            <span className="flex flex-wrap items-center gap-2">
              <span>{recibo.tipo === "REEMBOLSO" ? "Reembolso" : "Cobro"}</span>
              <span className="border-l border-line pl-2">{recibo.metodoPago}</span>
            </span>
          </dd>
          <dt className="text-ink-muted">Atendió</dt>
          <dd className="text-ink">{recibo.usuarioNombre}</dd>
          <dt className="mt-2 text-base font-semibold text-ink">
            Monto
          </dt>
          <dd
            data-testid="recibo-monto"
            className="mt-2 text-right text-base font-bold text-ink"
          >
            {formatearMonto(recibo.monto)}
          </dd>
        </dl>

        {/* R-C4: this is explicitly NOT a fiscal document. */}
        <p className="mt-4 rounded bg-surface-raised px-3 py-2 text-center text-[11px] text-ink-muted">
          Documento no fiscal — copia de recibo de cobro
        </p>
      </article>
    </div>
  );
}
