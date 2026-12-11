"use client";

/**
 * Cancellation controls for the /suscripcion screen (billing PR4, D5). Admin-only (the
 * server page gates on esAdmin; the action re-checks the role). Two modes off the
 * derived state: schedule a cancellation (notice + paid period are stated verbatim)
 * or withdraw a pending one (a new RETIRO ledger row, until efectivoDesde). The server
 * decides everything; a refusal keeps the dialog open with the catalog message.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  retirarCancelacionAction,
  solicitarCancelacionAction,
} from "../http/actions";
import { formatearFechaSd } from "./formato-suscripcion";

const CLASE_ERROR = "rounded-md bg-danger/10 px-3 py-2 text-sm text-danger";

export interface CancelarSuscripcionBotonProps {
  /** ISO instant of the pending request's efectivoDesde, or null when none is pending. */
  readonly cancelacionEfectiva: string | null;
}

export function CancelarSuscripcionBoton({
  cancelacionEfectiva,
}: CancelarSuscripcionBotonProps) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState(false);

  const retirar = cancelacionEfectiva !== null;

  async function confirmar() {
    setEnviando(true);
    setError(null);
    const resultado = retirar
      ? await retirarCancelacionAction()
      : await solicitarCancelacionAction();
    setEnviando(false);
    if (!resultado.ok) {
      setError(resultado.error.message);
      return;
    }
    setHecho(true);
    setAbierto(false);
    router.refresh();
  }

  return (
    <div className="mt-2">
      <Button
        type="button"
        variant={retirar ? "outline" : "default"}
        data-testid={retirar ? "suscripcion-retirar" : "suscripcion-cancelar"}
        onClick={() => {
          setError(null);
          setHecho(false);
          setAbierto(true);
        }}
      >
        {retirar ? "Retirar la cancelación" : "Cancelar suscripción"}
      </Button>

      <Dialog
        open={abierto}
        onOpenChange={(v) => {
          if (!v && !enviando) setAbierto(false);
        }}
      >
        <DialogContent aria-label={retirar ? "Retirar cancelación" : "Cancelar suscripción"}>
          <DialogHeader>
            <DialogTitle>
              {retirar ? "Retirar la cancelación" : "Cancelar suscripción"}
            </DialogTitle>
            <DialogDescription>
              {retirar
                ? "Tu cancelación programada queda sin efecto y el plan sigue activo."
                : "Se programa la cancelación de tu suscripción."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm text-ink">
            {retirar ? (
              <p>
                El acceso programado para terminar el{" "}
                <strong>{formatearFechaSd(cancelacionEfectiva)}</strong> se mantiene.
              </p>
            ) : (
              <p>
                El acceso queda activo hasta el fin del período pagado o hasta cumplirse
                el aviso, lo que sea posterior. Los días de aviso no vendidos no se
                cobran; los períodos ya pagados no se reembolsan.
              </p>
            )}
            {error !== null && (
              <p role="alert" className={CLASE_ERROR}>
                {error}
              </p>
            )}
            {hecho && (
              <p role="status" className="text-sm text-ink-muted">
                Listo. El estado se actualizó.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={enviando}
              onClick={() => setAbierto(false)}
            >
              Volver
            </Button>
            <Button type="button" disabled={enviando} onClick={confirmar}>
              {enviando
                ? "Enviando…"
                : retirar
                  ? "Retirar cancelación"
                  : "Programar cancelación"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
