import Link from "next/link";
import type { SaldoCxCVistaTablero } from "@/modules/cobros/application/consultar-saldo-cxc";
import { etiquetaDiasTranscurridos, paginar } from "../board";
import { formatearFechaSD, formatearMonto } from "@/shared/ui/format";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CLASE_TABLA_CABECERA, CLASE_TABLA_CONTENEDOR, CLASE_TABLA_PRIMERA_CELDA, CLASE_TABLA_PRIMERA_CELDA_CUERPO, CLASE_TABLA_TD, CLASE_TABLA_TD_R, CLASE_TABLA_TH, CLASE_TABLA_TH_R, CLASE_TABLA_TR } from "@/components/ui/table-classes";
import { COMPACTA, type CobroAbierto, ETIQUETA_ESTADO, CLASE_PUNTO, type Tono } from "./constantes";

export function SeccionCobros({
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

