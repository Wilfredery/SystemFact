"use client";

/**
 * Productos create/edit dialog (plan Step 2, S1).
 *
 * Client island for the interactivity only: the page already refused to render
 * the manage controls for a view-only role, and each write action re-checks the
 * role on the server. The price is a Decimal(12,2) STRING end to end (never a
 * float); the form stops a value the server would refuse, with the same reason.
 *
 * Editing sends back the `version` the single-product read returned, so a
 * concurrent edit is refused instead of silently overwritten (S4).
 */

import { useState, type FormEvent } from "react";
import {
  crearProductoAction,
  actualizarProductoAction,
} from "@/modules/producto/http/actions";
import type { ProductoConsultaItem } from "@/modules/producto/application/producto-consulta-projection";
import type { PrecioSugeridoVista } from "@/modules/producto/application/obtener-producto";
import type { MotivoSinSugerencia } from "@/modules/producto/domain/precio-sugerido";
import { formatearMonto } from "@/shared/ui/format";
import { esTasaEnLista, etiquetaTasaItbis } from "@/shared/domain/tasas-itbis";
import {
  Button,
} from "@/components/ui/button";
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
  MENSAJE_MARGEN_INVALIDO,
  MENSAJE_PRECIO_INVALIDO,
  esMargenValido,
  esPrecioValido,
} from "./productos-filtros";

const MENSAJE_FALLO_ACCION = "No se pudo guardar el producto. Intente de nuevo.";
const CLASE_CONTROL =
  "min-h-11 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink";
const CLASE_ALERTA =
  "rounded-md bg-danger/10 px-4 py-2 text-sm text-danger";

/**
 * Options of the rate select: the company's list in config order, plus the
 * product's own stored rate when it was retired from the list, so an old
 * product never shows a blank or a wrong rate (S4).
 */
function opcionesTasa(
  tasas: readonly string[],
  actual: string | null,
): readonly { valor: string; etiqueta: string }[] {
  const opciones = tasas.map((valor) => ({ valor, etiqueta: etiquetaTasaItbis(valor) }));
  if (actual !== null && !esTasaEnLista(actual, tasas)) {
    opciones.push({ valor: actual, etiqueta: `${actual}% (retirada)` });
  }
  return opciones;
}

const MENSAJES_SIN_SUGERENCIA: Record<MotivoSinSugerencia, string> = {
  SIN_COSTO: "Sin costo registrado: reciba una compra para obtener una sugerencia",
  SIN_MARGEN:
    "Sin margen: defina el margen del producto o el margen global en Administración",
  MARGEN_INVALIDO: "No se pudo calcular la sugerencia",
};

export interface ProductoFormularioProps {
  readonly producto: ProductoConsultaItem | null;
  /**
   * Server-computed suggestion, only for callers that manage products (edit mode). Null = no
   * panel. The form never computes it and applying it only fills the price input.
   */
  readonly precioSugerido?: PrecioSugeridoVista | null;
  readonly categorias: readonly { id: number; nombre: string }[];
  /** Allowed rates from the server, in config order; the first is the default. */
  readonly tasas: readonly string[];
  readonly onGuardado: () => void;
  readonly onCancelar: () => void;
}

export function ProductoFormulario({
  producto,
  precioSugerido = null,
  categorias,
  tasas,
  onGuardado,
  onCancelar,
}: ProductoFormularioProps) {
  const editando = producto !== null;
  const [codigo, setCodigo] = useState(producto?.codigo ?? "");
  const [nombre, setNombre] = useState(producto?.nombre ?? "");
  const [categoriaId, setCategoriaId] = useState(
    producto === null ? "" : String(producto.categoriaId),
  );
  const [unidad, setUnidad] = useState(producto?.unidadMedida ?? "");
  const [precio, setPrecio] = useState(producto?.precioVenta ?? "");
  const [itbis, setItbis] = useState(producto?.tasaItbis ?? tasas[0] ?? "");
  const opciones = opcionesTasa(tasas, producto?.tasaItbis ?? null);
  const [descripcion, setDescripcion] = useState(producto?.descripcion ?? "");
  const [margen, setMargen] = useState(producto?.margenPorcentaje ?? "");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const precioInvalido = precio.trim() !== "" && !esPrecioValido(precio);
  const margenInvalido = editando && !esMargenValido(margen);
  const completo =
    !margenInvalido &&
    codigo.trim() !== "" &&
    nombre.trim() !== "" &&
    categoriaId !== "" &&
    esPrecioValido(precio) &&
    !enviando;

  async function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!completo) return;

    const detalle = descripcion.trim();
    setEnviando(true);
    setError(null);
    try {
      const r = producto === null
        ? await crearProductoAction({
            categoriaId: Number(categoriaId),
            codigo: codigo.trim(),
            nombre: nombre.trim(),
            ...(detalle === "" ? {} : { descripcion: detalle }),
            unidadMedida: unidad.trim(),
            precioVenta: precio.trim(),
            itbisTasa: itbis,
          })
        : await actualizarProductoAction({
            id: producto.id,
            version: producto.version,
            codigo: codigo.trim(),
            nombre: nombre.trim(),
            categoriaId: Number(categoriaId),
            unidadMedida: unidad.trim(),
            precioVenta: precio.trim(),
            itbisTasa: itbis,
            descripcion: detalle === "" ? null : detalle,
            margenPorcentaje: margen.trim() === "" ? null : margen.trim(),
          });
      if (r.ok) {
        onGuardado();
        return;
      }
      setError(r.error.message);
      setEnviando(false);
    } catch {
      setError(MENSAJE_FALLO_ACCION);
      setEnviando(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(abierto) => {
        if (!abierto && !enviando) onCancelar();
      }}
    >
      <DialogContent
        aria-label={editando ? "Editar producto" : "Nuevo producto"}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <form onSubmit={(e) => void guardar(e)} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{editando ? "Editar producto" : "Nuevo producto"}</DialogTitle>
            <DialogDescription>
              {editando
                ? "Los cambios se guardan sobre la versión leída; un cambio simultáneo se rechaza."
                : "Código, nombre, categoría y precio son obligatorios."}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Label htmlFor="producto-codigo">Código *</Label>
            <Input
              id="producto-codigo"
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              maxLength={255}
              autoComplete="off"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="producto-nombre">Nombre *</Label>
            <Input
              id="producto-nombre"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              maxLength={255}
              autoComplete="off"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="producto-categoria">Categoría *</Label>
            <select
              id="producto-categoria"
              value={categoriaId}
              onChange={(e) => setCategoriaId(e.target.value)}
              className={CLASE_CONTROL}
            >
              <option value="">Seleccionar categoría...</option>
              {categorias.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.nombre}
                </option>
              ))}
            </select>
            {categorias.length === 0 && (
              <p className="text-sm text-warn">
                No hay categorías activas.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="producto-unidad">Unidad</Label>
            <Input
              id="producto-unidad"
              value={unidad}
              onChange={(e) => setUnidad(e.target.value)}
              maxLength={255}
              placeholder="Libra, Unidad, Caja..."
              autoComplete="off"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="producto-itbis">ITBIS *</Label>
              <select
                id="producto-itbis"
                value={itbis}
                onChange={(e) => setItbis(e.target.value)}
                className={CLASE_CONTROL}
              >
                {opciones.map((t) => (
                  <option key={t.valor} value={t.valor}>
                    {t.etiqueta}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="producto-precio">Precio de venta *</Label>
              <Input
                id="producto-precio"
                inputMode="decimal"
                value={precio}
                onChange={(e) => setPrecio(e.target.value)}
                placeholder="0.00"
                autoComplete="off"
                aria-describedby="producto-precio-detalle"
              />
            </div>
          </div>
          <p id="producto-precio-detalle" aria-live="polite" className="min-h-5 text-sm">
            {precioInvalido && (
              <span className="text-danger">{MENSAJE_PRECIO_INVALIDO}</span>
            )}
          </p>

          {editando && precioSugerido !== null && (
            <section
              aria-labelledby="producto-sugerido-titulo"
              className="flex flex-col gap-2 rounded-md border border-line px-4 py-3 text-sm"
            >
              <h3 id="producto-sugerido-titulo" className="font-medium text-ink">
                Precio sugerido
              </h3>
              {precioSugerido.ok && (
                <>
                  <p>
                    Margen aplicado: {precioSugerido.margenAplicado}% (
                    {precioSugerido.origenMargen === "PRODUCTO"
                      ? "margen del producto"
                      : "margen global"}
                    )
                  </p>
                  <p>
                    Precio sin ITBIS: {formatearMonto(precioSugerido.precioVentaSugerido)}
                  </p>
                  <p>
                    ITBIS {formatearMonto(precioSugerido.itbisUnitario)} · con ITBIS{" "}
                    {formatearMonto(precioSugerido.precioConItbis)}
                  </p>
                </>
              )}
              <p aria-live="polite" className="min-h-5 text-ink-muted">
                {precioSugerido.ok
                  ? precioSugerido.precioVentaSugerido === precio.trim() &&
                    "El precio ya coincide con la sugerencia"
                  : MENSAJES_SIN_SUGERENCIA[precioSugerido.motivo]}
              </p>
              <p className="text-xs text-ink-muted">
                Basada en el margen guardado y el costo promedio actual; guarde el margen
                para recalcular.
              </p>
              {precioSugerido.ok && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={precioSugerido.precioVentaSugerido === precio.trim()}
                  onClick={() => setPrecio(precioSugerido.precioVentaSugerido)}
                >
                  Aplicar precio sugerido
                </Button>
              )}
            </section>
          )}

          {editando && (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="producto-margen">Margen de ganancia (%)</Label>
                <Input
                  id="producto-margen"
                  inputMode="decimal"
                  value={margen}
                  onChange={(e) => setMargen(e.target.value)}
                  placeholder="Vacío = usa el margen global"
                  autoComplete="off"
                  aria-describedby="producto-margen-detalle"
                />
              </div>
              <p id="producto-margen-detalle" aria-live="polite" className="min-h-5 text-sm">
                {margenInvalido && (
                  <span className="text-danger">{MENSAJE_MARGEN_INVALIDO}</span>
                )}
              </p>
            </>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="producto-descripcion">Descripción</Label>
            <textarea
              id="producto-descripcion"
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              maxLength={255}
              rows={3}
              className={`${CLASE_CONTROL} py-2`}
            />
          </div>

          {error !== null && (
            <p role="alert" className={CLASE_ALERTA}>
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancelar} disabled={enviando}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!completo}>
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
