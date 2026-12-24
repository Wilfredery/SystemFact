"use client";

/**
 * "Revocar enlace público" control of the authenticated invoice screen
 * (factura-pdf-qr T7, S7).
 *
 * The server decides who is an admin: this island asks `consultarEstadoEnlaceFacturaAction`
 * on mount and renders NOTHING unless it answers `esAdmin: true` (fail closed on any
 * refusal or transport error). Hiding it is only UX; the revoke action re-checks the role
 * on the server. Screen-only (`no-print`): never part of the printed document.
 *
 * Flow: button → confirm dialog → action → visible success notice ("Enlace público revocado. …") + button disabled.
 * An already-revoked invoice loads straight into that revoked state.
 */

import { useEffect, useRef, useState } from "react";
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
  consultarEstadoEnlaceFacturaAction,
  revocarEnlaceFacturaAction,
} from "@/modules/venta/http/actions.enlace";

type Estado =
  | { readonly kind: "cargando" }
  | { readonly kind: "oculto" }
  | { readonly kind: "activo" }
  | { readonly kind: "revocado" };

export function RevocarEnlaceButton({ facturaId }: { readonly facturaId: number }) {
  const [estado, setEstado] = useState<Estado>({ kind: "cargando" });
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Synchronous guard: two clicks in one tick both see the same stale `enviando`.
  const enVuelo = useRef(false);
  const avisoRef = useRef<HTMLParagraphElement>(null);
  // Set only by a successful revoke in this session (not by loading an already-revoked invoice).
  const enfocarAviso = useRef(false);

  useEffect(() => {
    let activo = true;
    consultarEstadoEnlaceFacturaAction({ facturaId })
      .then((r) => {
        if (!activo) return;
        if (!r.ok || !r.data.esAdmin) setEstado({ kind: "oculto" });
        else setEstado({ kind: r.data.revocado ? "revocado" : "activo" });
      })
      .catch(() => {
        if (activo) setEstado({ kind: "oculto" });
      });
    return () => {
      activo = false;
    };
  }, [facturaId]);

  // The trigger becomes disabled on success and the dialog unmounts, so focus would fall to
  // <body>: hand it to the confirmation message once the dialog is gone.
  useEffect(() => {
    if (estado.kind === "revocado" && !confirmando && enfocarAviso.current) {
      enfocarAviso.current = false;
      avisoRef.current?.focus();
    }
  }, [estado.kind, confirmando]);

  async function revocar() {
    if (enVuelo.current) return;
    enVuelo.current = true;
    setEnviando(true);
    setError(null);
    try {
      const r = await revocarEnlaceFacturaAction({ facturaId });
      if (r.ok) {
        enfocarAviso.current = true;
        setEstado({ kind: "revocado" });
        setConfirmando(false);
      } else {
        setError(r.error.message);
        setConfirmando(false);
      }
    } catch {
      // Transport-level rejection: generic copy, never provider internals.
      setError("No se pudo revocar el enlace público");
      setConfirmando(false);
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  if (estado.kind === "cargando" || estado.kind === "oculto") return null;

  const revocado = estado.kind === "revocado";

  return (
    <div className="no-print flex flex-col items-end gap-1">
      {/* Always mounted (empty until revoked) so the announcement fires reliably. */}
      <p
        ref={avisoRef}
        role="status"
        tabIndex={-1}
        className={
          revocado
            ? "rounded-md border border-success-fg/35 bg-success-bg px-3 py-2 text-sm font-semibold text-success-fg"
            : undefined
        }
      >
        {revocado
          ? "Enlace público revocado. El QR de esta factura ya no descarga el PDF."
          : null}
      </p>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={revocado}
          onClick={() => {
            setError(null);
            setConfirmando(true);
          }}
        >
          Revocar enlace público
        </Button>
      </div>
      {error !== null ? (
        <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </p>
      ) : null}

      {confirmando ? (
        <Dialog
          open
          onOpenChange={(abierto) => {
            if (!abierto && !enviando) setConfirmando(false);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Revocar enlace público</DialogTitle>
              <DialogDescription>
                El enlace del QR de esta factura dejará de funcionar para cualquier persona.
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm text-ink">
              La factura no se modifica. Un PDF que alguien ya haya descargado no se puede
              retirar. Esta acción no se puede deshacer.
            </p>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmando(false)}
                disabled={enviando}
              >
                Volver
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => void revocar()}
                disabled={enviando}
              >
                Sí, revocar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
