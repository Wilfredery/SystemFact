"use client";

/**
 * Edit card for the empresa's ONE global margin percentage (feature
 * pricing-margin T3, S3). Administrador-only by server enforcement. Saving a
 * value sets it; "Quitar margen" clears it (the action receives `null`).
 *
 * Self-contained state: after a save or a conflict it re-reads
 * `consultarConfiguracionAction`. A conflict re-reads but NEVER retries (the
 * user decides). Client-side validation uses the SAME shared parser the server
 * uses (`parsearMargenPorcentaje`); the server re-checks and owns the typed
 * refusal. Nothing is priced from this value yet.
 */

import { useRef, useState } from "react";
import { consultarConfiguracionAction } from "@/modules/tenant/http/actions.administracion";
import { editarMargenGlobalAction } from "@/modules/tenant/http/actions.configuracion";
import { parsearMargenPorcentaje } from "@/shared/domain/margen-porcentaje";
import {
  TEN_MARGEN_GLOBAL_CONFLICTO,
  TEN_MARGEN_GLOBAL_INVALIDO,
  messageFor,
} from "@/modules/tenant/domain/errors";
import type { ConfiguracionAdministracion } from "@/modules/tenant/application/consultar-configuracion";
import { mensajeErrorGestion } from "./administracion-tabs";

const CLASE_ALERTA =
  "rounded-md border border-danger bg-danger/10 px-4 py-3 text-sm text-danger";
const CLASE_BOTON =
  "min-h-11 rounded-md border border-line px-4 text-sm font-medium text-ink disabled:opacity-40";
const CLASE_CONTROL =
  "min-h-11 rounded-md border border-line bg-surface px-3 text-sm text-ink";

export type MargenGlobalVista = ConfiguracionAdministracion["margenGlobal"];

const MENSAJE_INVALIDO = messageFor(TEN_MARGEN_GLOBAL_INVALIDO);
const MENSAJE_GUARDADO = "Margen global actualizado.";
const MENSAJE_QUITADO = "Margen global quitado.";
const MENSAJE_SIN_CAMBIOS = "No había cambios que guardar.";
const MENSAJE_FALLO = "No se pudo guardar el margen global. Intente de nuevo.";

export function EditarMargenGlobalCard({
  inicial,
}: {
  readonly inicial: MargenGlobalVista;
}) {
  const [fila, setFila] = useState<MargenGlobalVista>(inicial);
  const [valor, setValor] = useState(inicial.valor ?? "");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [valorInvalido, setValorInvalido] = useState(false);
  const enviandoRef = useRef(false);
  const [enviando, setEnviando] = useState(false);

  async function recargar(): Promise<void> {
    const r = await consultarConfiguracionAction();
    if (r.ok) {
      setFila(r.data.margenGlobal);
      setValor(r.data.margenGlobal.valor ?? "");
    }
  }

  async function enviar(nuevo: string | null): Promise<void> {
    if (enviandoRef.current) return;
    if (nuevo !== null && !parsearMargenPorcentaje(nuevo).ok) {
      setError(MENSAJE_INVALIDO);
      setValorInvalido(true);
      setMensaje(null);
      return;
    }
    enviandoRef.current = true;
    setEnviando(true);
    setError(null);
    setValorInvalido(false);
    setMensaje(null);
    try {
      const r = await editarMargenGlobalAction({
        valor: nuevo,
        versionEsperada: fila.version,
      });
      if (!r.ok) {
        setError(mensajeErrorGestion(r.error.code, r.error.message));
        if (r.error.code === TEN_MARGEN_GLOBAL_CONFLICTO) {
          // A conflict re-reads but NEVER retries (the user decides).
          try {
            await recargar();
          } catch {
            // Keep the conflict message; the user can reload the page.
          }
        }
        return;
      }
      const exito = !r.data.cambioAplicado
        ? MENSAJE_SIN_CAMBIOS
        : nuevo === null
          ? MENSAJE_QUITADO
          : MENSAJE_GUARDADO;
      setMensaje(exito);
      // The save already succeeded: a failed re-read must NOT overwrite the
      // success message with the save-failure copy.
      try {
        await recargar();
      } catch {
        setMensaje(exito + " (No se pudo refrescar la vista.)");
      }
    } catch {
      setError(MENSAJE_FALLO);
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold text-ink">Margen global</h2>
      <p className="text-sm text-ink-muted" data-testid="margen-global-vigente">
        {fila.valor === null
          ? "No hay margen global definido."
          : `Margen global vigente: ${fila.valor}%.`}
      </p>
      <div className="flex max-w-xl flex-col gap-2">
        <label htmlFor="margen-global-valor" className="text-sm font-medium text-ink">
          Margen global (%)
        </label>
        <input
          id="margen-global-valor"
          className={CLASE_CONTROL}
          inputMode="decimal"
          value={valor}
          onChange={(e) => {
            setValor(e.target.value);
            setValorInvalido(false);
          }}
          aria-invalid={valorInvalido ? true : undefined}
          aria-describedby={
            error !== null ? "margen-global-ayuda margen-global-error" : "margen-global-ayuda"
          }
          disabled={enviando}
        />
        <p id="margen-global-ayuda" className="text-xs text-ink-muted">
          Se usará para los productos que no tengan un margen propio. Por ahora no
          modifica ningún precio.
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className={CLASE_BOTON}
            onClick={() => void enviar(valor)}
            disabled={enviando}
          >
            {enviando ? "Guardando…" : "Guardar"}
          </button>
          <button
            type="button"
            className={CLASE_BOTON}
            onClick={() => void enviar(null)}
            disabled={enviando || fila.version === null}
          >
            Quitar margen
          </button>
        </div>
        {error !== null && (
          <p
            id="margen-global-error"
            className={CLASE_ALERTA}
            role="alert"
            data-testid="margen-global-error"
          >
            {error}
          </p>
        )}
        {mensaje !== null && (
          <p className="text-sm text-success-fg" role="status" data-testid="margen-global-mensaje">
            {mensaje}
          </p>
        )}
      </div>
    </section>
  );
}
