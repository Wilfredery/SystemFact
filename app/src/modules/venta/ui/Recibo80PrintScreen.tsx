"use client";

/**
 * 80mm thermal receipt island (factura-print-80mm.md T2, HTML renderer).
 *
 * Same client-island shape as `FacturaPrintScreen` (fetch on mount through the
 * read action; cargando/error/vista states). On a vista it builds the pure
 * `Recibo80Layout` client-side (no fiscal math here) and walks its rows into the
 * receipt DOM. The QR is NON-fiscal (L7): it only links to the app's invoice
 * view and is captioned as such. Reprinting never mints an NCF.
 *
 * Print CSS: one inline `<style>` scoped to `.recibo80-print-root` — `@media
 * print` isolates the receipt and `@page` sets the 80mm paper. The invoice
 * lane's own print CSS is neither imported nor modified.
 */

import { buttonVariants } from "@/components/ui/button";
import Link from "next/link";
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { formatInTimeZone } from "date-fns-tz";
import {
  consultarFacturaParaImpresionAction,
  type FacturaParaImpresionDto,
} from "@/modules/venta/http/actions.lectura";
import {
  construirRecibo80Layout,
  LEYENDA_QR_APP,
  LEYENDA_QR_PUBLICO,
  type Recibo80Fila,
  type Recibo80Layout,
} from "@/modules/venta/domain/recibo80";

type Estado =
  | { readonly kind: "cargando" }
  | { readonly kind: "error"; readonly mensaje: string }
  | { readonly kind: "vista"; readonly layout: Recibo80Layout };

function formatoFechaRecibo(iso: string): string {
  // America/Santo_Domingo presentation of a stored-UTC instant (AGENTS.md dates).
  return formatInTimeZone(new Date(iso), "America/Santo_Domingo", "dd/MM/yy HH:mm:ss");
}

function construirEstado(vista: FacturaParaImpresionDto): Estado {
  // factura-pdf-qr T6: the server-minted public link wins when present; otherwise the
  // authenticated link built on the client, exactly as before the feature existed.
  const enlacePublico = vista.enlaceQrPublico ?? null;
  const r = construirRecibo80Layout({
    ...vista,
    qrUrl: enlacePublico ?? `${window.location.origin}/venta/factura/${vista.facturaId}`,
    qrEnlacePublico: enlacePublico !== null,
  });
  if (!r.ok) return { kind: "error", mensaje: r.message };
  return { kind: "vista", layout: r.data };
}

export function Recibo80PrintScreen({ facturaId }: { readonly facturaId: number }) {
  const [estado, setEstado] = useState<Estado>({ kind: "cargando" });
  const [imprimiendo, setImprimiendo] = useState(false);

  useEffect(() => {
    let activo = true;
    consultarFacturaParaImpresionAction({ facturaId })
      .then((r) => {
        if (!activo) return;
        if (r.ok) setEstado(construirEstado(r.data));
        else setEstado({ kind: "error", mensaje: r.error.message });
      })
      .catch(() => {
        // Transport rejection still lands in the typed error state, no internals.
        if (activo) setEstado({ kind: "error", mensaje: "No se pudo cargar la factura" });
      });
    return () => {
      activo = false;
    };
  }, [facturaId]);

  function imprimir() {
    setImprimiendo(true);
    try {
      // `print` is absent in a non-browser test host; never throw the UI.
      if (typeof window !== "undefined" && typeof window.print === "function") window.print();
    } finally {
      setImprimiendo(false);
    }
  }

  return (
    <div className="recibo80-print-root">
      {/* Print isolation: only the receipt prints, on 80mm paper. */}
      <style>{`
        /* Paper constants, not theme colors: thermal stock is white and the
           print head is black regardless of the app's light/dark theme, so
           these live in scoped CSS (the F0 token audit S6 bans raw-palette
           Tailwind classes, and rightly so — this is not a palette choice). */
        .recibo80-doc { background-color: #ffffff; color: #000000; border-color: #000000; }
        .recibo80-doc hr { border-color: #000000; }
        .recibo80-banner-estado { border-color: #000000; }
        @media print {
          body * { visibility: hidden; }
          .recibo80-print-root .recibo80-doc, .recibo80-print-root .recibo80-doc * { visibility: visible; }
          .recibo80-print-root .recibo80-doc { position: absolute; inset: 0; margin: 0; max-width: none; width: 100%; border: 0; background: #ffffff !important; color: #000000 !important; }
          .recibo80-print-root .recibo80-doc * { color: #000000 !important; border-color: #000000 !important; }
          .recibo80-print-root .no-print { display: none !important; }
        }
        @page { size: 80mm auto; margin: 4mm; }
      `}</style>

      {estado.kind === "cargando" ? (
        <p className="text-sm text-ink-muted">Cargando recibo…</p>
      ) : null}

      {estado.kind === "error" ? (
        <div className="flex flex-col gap-3">
          <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {estado.mensaje}
          </p>
          <Link href="/venta" className="text-xs text-link hover:underline">
            Volver a Venta
          </Link>
        </div>
      ) : null}

      {estado.kind === "vista" ? (
        <div className="flex flex-col gap-4">
          <div className="no-print flex items-center justify-between">
            <Link
              href="/venta"
              className="rounded border border-line px-2 py-1 text-xs font-medium text-ink"
            >
              Volver a Venta
            </Link>
            <button
              type="button"
              onClick={imprimir}
              disabled={imprimiendo}
              aria-label="Imprimir recibo"
              data-testid="recibo80-boton-imprimir"
              className={buttonVariants({ variant: "default" })}
            >
              Imprimir
            </button>
          </div>
          <Recibo80Documento layout={estado.layout} />
        </div>
      ) : null}
    </div>
  );
}

function Recibo80Documento({ layout }: { readonly layout: Recibo80Layout }) {
  return (
    <article
      data-testid="recibo80-print"
      className="recibo80-doc mx-auto w-full max-w-[80mm] border border-line p-3 text-xs leading-snug tabular-nums"
      style={{ fontFamily: "ui-monospace, 'Cascadia Mono', Consolas, monospace" }}
    >
      {layout.filas.map((fila, i) => (
        <FilaRecibo key={i} fila={fila} />
      ))}
      <p className="mt-1 text-center">{formatoFechaRecibo(layout.fechaEmision)}</p>
      {layout.qrUrl !== null ? (
        <div className="mt-2 flex flex-col items-center gap-1">
          <QRCodeSVG
            value={layout.qrUrl}
            // Public link (~87 chars, QR v6): 176px with a 4-module quiet zone so phone
            // scanners read it from the screen. The old app link keeps its exact rendering.
            size={layout.qrEnlacePublico === true ? 176 : 96}
            {...(layout.qrEnlacePublico === true
              ? { marginSize: 4, className: "h-auto max-w-full" }
              : {})}
            fgColor="#000000"
            bgColor="#ffffff"
            level="M"
            data-testid="recibo80-qr"
            aria-label={
              layout.qrEnlacePublico === true
                ? "QR no fiscal: enlace para descargar esta factura en PDF"
                : "QR no fiscal: enlace a esta factura en la app"
            }
          />
          <p className="text-center font-bold">QR NO FISCAL</p>
          <p className="text-center">
            {layout.qrEnlacePublico === true ? LEYENDA_QR_PUBLICO : LEYENDA_QR_APP}
          </p>
          <p className="break-all text-center">{layout.qrUrl}</p>
        </div>
      ) : null}
    </article>
  );
}

function FilaRecibo({ fila }: { readonly fila: Recibo80Fila }) {
  switch (fila.kind) {
    case "texto":
      return (
        <p
          className={`${fila.alineacion === "centro" ? "text-center" : "text-left"} ${fila.fuerte ? "font-bold" : ""}`}
        >
          {fila.texto}
        </p>
      );
    case "dosColumnas":
      return (
        <div className={`flex justify-between gap-2 ${fila.fuerte ? "font-bold" : ""}`}>
          <span>{fila.izquierda}</span>
          <span className="whitespace-pre tabular-nums">{fila.derecha}</span>
        </div>
      );
    case "regla":
      return <hr className="my-1 border-0 border-t border-dashed border-line" />;
    case "tituloColumnas":
      return (
        <div className="flex justify-between gap-2 font-bold">
          <span className="flex-1">DESCRIPCION</span>
          <span className="w-14 text-right">ITBIS</span>
          <span className="w-16 text-right">VALOR</span>
        </div>
      );
    case "item":
      return (
        <div className="py-0.5">
          <p>{fila.cantidadLinea}</p>
          <div className="flex justify-between gap-2">
            <span className="flex-1 font-bold">{fila.descripcion}</span>
            <span className="w-14 text-right tabular-nums">{fila.itbis}</span>
            <span className="w-16 whitespace-pre text-right tabular-nums">
              {fila.valor} {fila.marcador}
            </span>
          </div>
          {fila.codigo !== null ? <p className="text-[10px]">{fila.codigo}</p> : null}
        </div>
      );
    case "resumenTasa":
      return (
        <div className="flex justify-between gap-2">
          <span>
            {fila.tasa === "0.00"
              ? `Items ${fila.marcador} exentos`
              : `Items ${fila.marcador} grabados con ${fila.tasa}% ITBIS`}
          </span>
          {fila.tasa === "0.00" ? null : (
            <span className="whitespace-pre text-right tabular-nums">{fila.itbis}</span>
          )}
        </div>
      );
    case "banner":
      return (
        <p
          role="alert"
          data-testid="recibo80-banner-estado"
          className="recibo80-banner-estado my-1 border-2 px-2 py-1 text-center font-bold"
        >
          {fila.texto}
        </p>
      );
  }
}
