"use client";

/**
 * Ephemeral cart table (spec R-V14): add/remove plus quantity and unit-price
 * editing, each row showing the live per-line ITBIS at its rate. Editing a
 * field keeps the raw string in state (the preview skips not-yet-valid lines);
 * money never round-trips through a float.
 *
 * Tinta y sello (odd/tasks/ui-identity-arc.md S4): inherits the shared table
 * recipe (sentence-case headers, dotted row separators derived from the token
 * registry) and keeps money in tabular figures.
 */

import { formatearMonto } from "@/shared/ui/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  CLASE_TABLA,
  CLASE_TABLA_CABECERA,
  CLASE_TABLA_REGION,
  CLASE_TABLA_TD,
  CLASE_TABLA_TD_R,
  CLASE_TABLA_TH,
  CLASE_TABLA_TH_R,
  CLASE_TABLA_TR,
} from "@/components/ui/table-classes";
import { DESCUENTO_TIPO, type Descuento } from "../domain/venta";
import type { LineaPreview } from "./carro";

export function CartTable({
  lineas,
  puedeDescontar,
  keypadObjetivo,
  onSetKeypadTarget,
  onCantidadChange,
  onPrecioChange,
  onRemove,
  onDescuentoLineaChange,
  onDescuentoLineaClear,
}: {
  readonly lineas: readonly LineaPreview[];
  /** Admin gate (D2/R-V21): only admins get per-line discount inputs — the
   * server's role-gated (_, patch) path remains the real authorization. */
  readonly puedeDescontar: boolean;
  /** F2 4.6 (D4/R-V23): keypad target display affordance — read-only here. */
  readonly keypadObjetivo:
    | { campo: "vuelto" }
    | { campo: "cantidad" | "precioUnitario"; productoId: number }
    | null;
  readonly onSetKeypadTarget: (
    t: { campo: "cantidad" | "precioUnitario"; productoId: number } | null,
  ) => void;
  readonly onCantidadChange: (productoId: number, valor: string) => void;
  readonly onPrecioChange: (productoId: number, valor: string) => void;
  readonly onRemove: (productoId: number) => void;
  readonly onDescuentoLineaChange: (
    productoId: number,
    parcial: Partial<Descuento>,
  ) => void;
  readonly onDescuentoLineaClear: (productoId: number) => void;
}) {
  return (
    <Card aria-label="Carrito">
      <CardHeader>
        <CardTitle className="text-sm font-semibold">Carrito</CardTitle>
      </CardHeader>
      <CardContent>
        {lineas.length === 0 ? (
          <p className="text-sm text-ink-muted">Aún no hay productos. Busca y agrega uno.</p>
        ) : (
          <Table containerClassName={CLASE_TABLA_REGION} className={CLASE_TABLA}>
            <TableHeader className={CLASE_TABLA_CABECERA}>
              <TableRow>
                <TableHead className={CLASE_TABLA_TH}>Producto</TableHead>
                <TableHead className={CLASE_TABLA_TH_R}>Cantidad</TableHead>
                <TableHead className={CLASE_TABLA_TH_R}>Precio unitario</TableHead>
                {puedeDescontar && (
                  <TableHead className={CLASE_TABLA_TH}>Descuento de línea</TableHead>
                )}
                <TableHead className={CLASE_TABLA_TH_R}>ITBIS</TableHead>
                <TableHead className={CLASE_TABLA_TH_R}>Subtotal</TableHead>
                <TableHead className={`${CLASE_TABLA_TH} text-right`}>
                  <span className="sr-only">Acciones</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lineas.map(({ linea, calculo, computable }) => (
                <TableRow key={linea.productoId} className={CLASE_TABLA_TR}>
                  <TableCell className={CLASE_TABLA_TD}>
                    <p className="font-medium text-ink">{linea.nombre}</p>
                    <p className="text-xs text-ink-muted">{linea.codigo}</p>
                  </TableCell>
                  <TableCell className={CLASE_TABLA_TD}>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={linea.cantidad}
                      onChange={(e) => onCantidadChange(linea.productoId, e.target.value)}
                      onFocus={() =>
                        onSetKeypadTarget({ campo: "cantidad", productoId: linea.productoId })
                      }
                      aria-label={`Cantidad de ${linea.nombre}`}
                      className="h-12 w-16 px-2 text-right tabular-nums"
                    />
                    {keypadObjetivo !== null &&
                      keypadObjetivo.campo === "cantidad" &&
                      keypadObjetivo.productoId === linea.productoId && (
                        <span className="text-xs text-link">⌨</span>
                      )}
                  </TableCell>
                  <TableCell className={CLASE_TABLA_TD}>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={linea.precioUnitario}
                      onChange={(e) => onPrecioChange(linea.productoId, e.target.value)}
                      onFocus={() =>
                        onSetKeypadTarget({ campo: "precioUnitario", productoId: linea.productoId })
                      }
                      aria-label={`Precio unitario de ${linea.nombre}`}
                      className="h-12 w-24 px-2 text-right tabular-nums"
                    />
                    {keypadObjetivo !== null &&
                      keypadObjetivo.campo === "precioUnitario" &&
                      keypadObjetivo.productoId === linea.productoId && (
                        <span className="text-xs text-link">⌨</span>
                      )}
                  </TableCell>
                  {puedeDescontar && (
                    <TableCell className={CLASE_TABLA_TD}>
                      <div className="flex items-center gap-1">
                        <select
                          aria-label={`Tipo de descuento de ${linea.nombre}`}
                          value={linea.descuento.descuentoTipo}
                          onChange={(e) =>
                            onDescuentoLineaChange(linea.productoId, {
                              descuentoTipo: e.target.value as Descuento["descuentoTipo"],
                            })
                          }
                          className="min-h-11 w-28 rounded-lg border border-line bg-surface px-2 text-xs text-ink"
                        >
                          {Object.values(DESCUENTO_TIPO).map((t) => (
                            <option key={t} value={t}>
                              {t === DESCUENTO_TIPO.PORCENTAJE ? "Porcentaje" : "Monto"}
                            </option>
                          ))}
                        </select>
                        <Input
                          type="text"
                          inputMode="decimal"
                          value={linea.descuento.descuentoValor}
                          onChange={(e) =>
                            onDescuentoLineaChange(linea.productoId, {
                              descuentoValor: e.target.value,
                            })
                          }
                          aria-label={`Valor del descuento de ${linea.nombre}`}
                          className="h-11 w-16 px-2 text-right text-xs tabular-nums"
                        />
                        {linea.descuento.descuentoValor !== "0.00" && (
                          <Button
                            type="button"
                            variant="outline"
                            size="pos"
                            onClick={() => onDescuentoLineaClear(linea.productoId)}
                            aria-label={`Limpiar descuento de ${linea.nombre}`}
                            className="text-xs"
                          >
                            ×
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  )}
                  <TableCell className={`${CLASE_TABLA_TD_R} text-ink`}>
                    {computable && calculo !== null ? (
                      <>
                        {formatearMonto(calculo.itbisLinea)}{" "}
                        <span className="text-xs text-ink-muted">({linea.tasaItbis}%)</span>
                      </>
                    ) : (
                      <span className="text-xs text-warn">inválido</span>
                    )}
                  </TableCell>
                  <TableCell className={`${CLASE_TABLA_TD_R} text-ink`}>
                    {computable && calculo !== null ? formatearMonto(calculo.baseLinea) : "—"}
                  </TableCell>
                  <TableCell className={`${CLASE_TABLA_TD} text-right`}>
                    <Button
                      type="button"
                      variant="destructive"
                      size="pos"
                      onClick={() => onRemove(linea.productoId)}
                      aria-label={`Quitar ${linea.nombre}`}
                    >
                      Quitar
                    </Button>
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
