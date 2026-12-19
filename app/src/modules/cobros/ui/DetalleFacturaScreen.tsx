"use client";

/**
 * Per-invoice CxC detail (board-03 S13; wireframe `03-Cobros-Detalle`).
 *
 * One invoice, one screen: the header card (NCF, fecha, vence, cliente, RNC,
 * tipo, Total / Abonado / Saldo and the En Mora + "N días vencida" badge), the
 * payment history and the "Registrar Pago" panel. EVERY number and flag comes
 * from the single `obtenerDetalleCxcAction` read — the canonical derived balance
 * of that invoice plus the SD due/mora facts the board also uses (ADR-017: no
 * per-screen balance query, nothing cached, nothing summed here). A committed
 * collection RELOADS the same read, so the header and the history always show the
 * latest committed state.
 *
 * One payment path only: the modal reuses the SAME `registrarCobroAction` (no
 * second write path), the SAME `zRegistrarCobroInput` grammar, the first-click
 * disable and the server revalidation inside `withTenantTransaction`.
 *
 * S13/S14/S15: the detail header, the payment history and the "Registrar Pago"
 * panel, whose confirm opens the SHARED `ModalRegistrarPago` (editable Fecha del
 * pago + Referencia + NumericKeypad inside the modal). No second payment path.
 *
 * F0 primitives + token classes only (S16): no raw palette, no `dark:` overrides.
 *
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4, T4 PR #3): this IS a document
 * identifier screen, so its title takes the ratified display-serif role, the
 * invoice correlativo sits beside it as its own element (never dot-joined), and
 * the overdue state is the family's outlined chip with a color dot and label.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { obtenerDetalleCxcAction } from "@/modules/cobros/http/actions";
import { CONEXION_FALLIDA, mensajeTransporte } from "@/modules/cobros/http/transport-errors";
import type {
  DetalleCxcVista,
  PagoHistorialVista,
} from "@/modules/cobros/application/consultar-detalle-cxc";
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

/** The wireframe says "Tipo: Crédito"; everything else is a contado client. */
function etiquetaTipoCliente(tipoCliente: string): string {
  return tipoCliente === "CREDITO" ? "Crédito" : "Contado";
}

/** "36 días vencida" (singular for one full SD day past due). */
function etiquetaDiasVencida(dias: number): string {
  return dias === 1 ? "1 día vencida" : `${dias} días vencida`;
}

/** Wireframe payment-history labels for the two frozen payment directions. */
const ETIQUETA_TIPO_PAGO: Record<string, string> = {
  COBRO: "Cobro",
  REEMBOLSO: "Reembolso",
};

export function DetalleFacturaScreen({ facturaId }: { readonly facturaId: number }) {
  const [detalle, setDetalle] = useState<DetalleCxcVista | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Stale-response guard (same convention as CxcBoardScreen/ComprasScreen): only
  // the LATEST read may touch state — a slow mount fetch must never overwrite a
  // fresh post-payment saldo, and a thrown transport error must reach the error
  // branch instead of leaving the screen on "Cargando…" forever (pre-commit review
  // finding, same class as the board fix).
  const ultimaSolicitud = useRef(0);

  function aplicar(r: Awaited<ReturnType<typeof obtenerDetalleCxcAction>>): void {
    if (r.ok) {
      setDetalle(r.data);
      setError(null);
    } else {
      setError(`[${r.error.code}] ${r.error.message}`);
    }
    setCargando(false);
  }

  // Reload after a committed collection (a normal handler call, not in an effect).
  async function recargar(): Promise<void> {
    const llamada = ++ultimaSolicitud.current;
    try {
      const r = await obtenerDetalleCxcAction({ facturaId });
      if (llamada !== ultimaSolicitud.current) return;
      aplicar(r);
    } catch {
      if (llamada !== ultimaSolicitud.current) return;
      setError(`[${CONEXION_FALLIDA}] ${mensajeTransporte(CONEXION_FALLIDA)}`);
      setCargando(false);
    }
  }

  // The mount fetch settles state from the action's resolution callback (an
  // external-system boundary), never synchronously in the effect body
  // (react-hooks/set-state-in-effect). The guard still applies.
  useEffect(() => {
    const llamada = ++ultimaSolicitud.current;
    void obtenerDetalleCxcAction({ facturaId })
      .then((r) => {
        if (llamada === ultimaSolicitud.current) aplicar(r);
      })
      .catch(() => {
        if (llamada !== ultimaSolicitud.current) return;
        setError(`[${CONEXION_FALLIDA}] ${mensajeTransporte(CONEXION_FALLIDA)}`);
        setCargando(false);
      });
  }, [facturaId]);

  if (cargando) {
    return <p className="text-sm text-ink-muted">Cargando factura…</p>;
  }
  if (error !== null || detalle === null) {
    // Stable catalog surface only — never a stack trace or a Prisma internal.
    return (
      <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
        {error ?? "No se pudo cargar la factura."}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="font-serif text-2xl font-normal text-ink">
            Detalle de factura
          </h1>
          <span
            data-testid="detalle-factura-correlativo"
            className="font-serif text-base tabular-nums text-ink-muted"
          >
            {detalle.correlativoInterno}
          </span>
        </div>
        <Link
          href="/cobros/cxc-board"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Volver
        </Link>
      </div>

      <CabeceraFactura detalle={detalle} />

      <HistorialPagos historial={detalle.historial} />

      <RegistrarPagoPanel
        facturaId={detalle.facturaId}
        saldo={detalle.saldo}
        onCobrado={recargar}
      />
    </div>
  );
}

/** The invoice header card: fiscal identity, client facts and the derived money. */
function CabeceraFactura({ detalle }: { readonly detalle: DetalleCxcVista }) {
  return (
    <Card data-testid="detalle-factura-cabecera">
      <CardHeader>
        <CardTitle>{detalle.clienteNombre}</CardTitle>
        <CardDescription>NCF {detalle.ncf}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <Dato etiqueta="Factura" valor={detalle.correlativoInterno} />
          <Dato etiqueta="NCF" valor={detalle.ncf} />
          <Dato etiqueta="Fecha" valor={formatearFechaSD(detalle.fechaEmision)} />
          <Dato etiqueta="Vence" valor={formatearFechaSD(detalle.vencimiento)} />
          <Dato etiqueta="Cliente" valor={detalle.clienteNombre} />
          <Dato etiqueta="RNC" valor={detalle.clienteRnc ?? "—"} />
          <Dato etiqueta="Tipo" valor={etiquetaTipoCliente(detalle.tipoCliente)} />
          <Dato etiqueta="Total" valor={formatearMonto(detalle.total)} />
          <Dato etiqueta="Abonado" valor={formatearMonto(detalle.abonado)} />
          <Dato
            etiqueta="Saldo"
            valor={formatearMonto(detalle.saldo)}
            testId="detalle-saldo"
            enfasis
          />
        </dl>

        {detalle.enMora && (
          // Mora semantic (design-system gap #3): the --danger dot on the
          // family's outlined ink chip, never a raw red palette.
          <div className="flex flex-wrap items-center gap-2" data-testid="detalle-mora">
            <span
              data-testid="detalle-estado-mora"
              className="inline-flex items-center gap-1.5 rounded-md border border-ink/55 bg-surface px-2 py-0.5 text-xs font-medium text-ink"
            >
              <span
                aria-hidden="true"
                className="h-[7px] w-[7px] shrink-0 rounded-full bg-danger"
              />
              En mora
            </span>
            <span className="text-sm font-medium text-danger">
              {etiquetaDiasVencida(detalle.diasVencida)}
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Dato({
  etiqueta,
  valor,
  testId,
  enfasis = false,
}: {
  readonly etiqueta: string;
  readonly valor: string;
  readonly testId?: string;
  readonly enfasis?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-ink-muted">{etiqueta}</dt>
      <dd
        data-testid={testId}
        className={
          enfasis
            ? "text-base font-semibold tabular-nums text-ink"
            : "tabular-nums text-ink"
        }
      >
        {valor}
      </dd>
    </div>
  );
}

/** The invoice's full payment history, newest first (wireframe empty state). */
function HistorialPagos({
  historial,
}: {
  readonly historial: readonly PagoHistorialVista[];
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Historial de Pagos</CardTitle>
        <CardDescription>Pagos registrados sobre esta factura.</CardDescription>
      </CardHeader>
      <CardContent>
        {historial.length === 0 && (
          <p className="text-sm text-ink-muted">Sin pagos registrados</p>
        )}

        {historial.length > 0 && (
          <Table containerClassName={CLASE_TABLA_CONTENEDOR}>
            <TableHeader className={CLASE_TABLA_CABECERA}>
              <TableRow>
                {/* The payment date is the row identity, so it stays pinned (T2 step B). */}
                <TableHead className={`${CLASE_TABLA_TH} ${CLASE_TABLA_PRIMERA_CELDA}`}>Fecha</TableHead>
                <TableHead className={CLASE_TABLA_TH}>Tipo</TableHead>
                <TableHead className={CLASE_TABLA_TH_R}>Monto</TableHead>
                <TableHead className={CLASE_TABLA_TH}>Método</TableHead>
                <TableHead className={CLASE_TABLA_TH}>Referencia</TableHead>
                <TableHead className={CLASE_TABLA_TH}>Usuario</TableHead>
                <TableHead className={CLASE_TABLA_TH_R}>Recibo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {historial.map((p) => (
                <TableRow
                  key={p.correlativoRecibo}
                  data-testid={`detalle-pago-${p.correlativoRecibo}`}
                  className={CLASE_TABLA_TR}
                >
                  <TableCell className={`${CLASE_TABLA_TD} ${CLASE_TABLA_PRIMERA_CELDA_CUERPO} tabular-nums`}>
                    {formatearFechaSD(p.fecha)}
                  </TableCell>
                  <TableCell className={CLASE_TABLA_TD}>
                    {ETIQUETA_TIPO_PAGO[p.tipo] ?? p.tipo}
                  </TableCell>
                  <TableCell className={CLASE_TABLA_TD_R}>
                    {formatearMonto(p.monto)}
                  </TableCell>
                  <TableCell className={CLASE_TABLA_TD}>{p.metodoPago}</TableCell>
                  <TableCell className={`${CLASE_TABLA_TD} text-ink-muted`}>
                    {p.referencia ?? "—"}
                  </TableCell>
                  <TableCell className={CLASE_TABLA_TD}>{p.usuarioNombre}</TableCell>
                  <TableCell className={CLASE_TABLA_TD_R}>
                    {p.correlativoRecibo}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * "Registrar Pago" (S13/S14/S15): the derived saldo plus the entry point into the
 * SHARED confirmation modal. The modal owns the amount (keypad + quick amounts),
 * the editable Fecha del pago, the Referencia and the single-flight confirm; this
 * panel only surfaces the saldo note and opens it — one payment path for the whole
 * module, no per-screen payload assembly.
 */
function RegistrarPagoPanel({
  facturaId,
  saldo,
  onCobrado,
}: {
  readonly facturaId: number;
  /** The derived pending balance to prefill a full payment (`Decimal(12,2)`). */
  readonly saldo: string;
  /** Notified after a committed collection so the screen reloads the invoice. */
  readonly onCobrado: () => Promise<void> | void;
}) {
  const [abierto, setAbierto] = useState(false);

  return (
    <Card size="sm" aria-label="Registrar Pago">
      <CardHeader>
        <CardTitle>Registrar Pago</CardTitle>
        <CardDescription>
          El saldo se recalcula con la consulta canónica al confirmar.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p data-testid="detalle-saldo-pendiente" className="text-sm text-ink-muted">
          Saldo pendiente:{" "}
          <span className="font-medium tabular-nums text-ink">
            {formatearMonto(saldo)}
          </span>
        </p>

        <Button
          type="button"
          className="w-fit"
          aria-haspopup="dialog"
          onClick={() => setAbierto(true)}
        >
          Registrar Pago
        </Button>
      </CardContent>

      <ModalRegistrarPago
        abierto={abierto}
        facturaId={facturaId}
        saldoPendiente={saldo}
        onCerrar={() => setAbierto(false)}
        onCobrado={onCobrado}
      />
    </Card>
  );
}
