"use client";

/**
 * Clientes anonymization confirmation (Ley 172-13, data-lifecycle S2/S9).
 *
 * Irreversible, so the dialog states exactly what is erased and what is kept
 * for each case. The server decides which case applies (fiscal documents) and
 * re-checks the role (Administrador only); a refusal keeps the dialog open with
 * the catalog message. The confirm button is disabled while sending and until
 * the admin types the client name (UX safeguard only: the server stays the
 * authority). The dialog is mounted only while open, so the typed text starts
 * empty every time.
 */

import { useId, useState } from "react";
import { coincideConfirmacionNombre } from "@/modules/cliente/domain/anonimizacion";
import type { ClienteDto } from "@/modules/cliente/http/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const CLASE_CONTROL =
  "min-h-11 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink";
const CLASE_ALERTA =
  "rounded-md bg-danger/10 px-4 py-2 text-sm text-danger";

export interface ConfirmarAnonimizacionClienteProps {
  readonly cliente: ClienteDto;
  readonly enviando: boolean;
  readonly error: string | null;
  readonly onConfirmar: () => void;
  readonly onCancelar: () => void;
}

export function ConfirmarAnonimizacionCliente({
  cliente,
  enviando,
  error,
  onConfirmar,
  onCancelar,
}: ConfirmarAnonimizacionClienteProps) {
  const [escrito, setEscrito] = useState("");
  const idCampo = useId();
  const coincide = coincideConfirmacionNombre(escrito, cliente.nombre);

  function confirmar() {
    if (coincide && !enviando) onConfirmar();
  }

  return (
    <Dialog
      open
      onOpenChange={(abierto) => {
        if (!abierto && !enviando) onCancelar();
      }}
    >
      <DialogContent
        aria-label="Anonimizar cliente"
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>Anonimizar cliente</DialogTitle>
          <DialogDescription>{cliente.nombre}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm text-ink">
          <p>
            Esta acción es <strong>irreversible</strong> y deja el cliente inactivo.
          </p>
          <p>
            <strong>Si el cliente no tiene documentos fiscales</strong> (ventas, facturas, notas
            de crédito o de débito, en cualquier estado) se borran su nombre, teléfono, dirección
            y RNC/cédula, y se libera ese RNC/cédula.
          </p>
          <p>
            <strong>Si el cliente tiene documentos fiscales</strong> se borran solo su teléfono y
            su dirección. Se conservan su nombre y su RNC/cédula, porque las facturas, las notas
            y los reportes 607/608 ya emitidos los leen y no pueden alterarse.
          </p>
          <p>
            <strong>La anonimización se rechaza mientras el cliente tenga saldo pendiente</strong>:
            primero debe cobrarse o saldarse.
          </p>
          <div className="space-y-1">
            <label htmlFor={idCampo} className="block font-medium">
              Escriba el nombre del cliente para confirmar
            </label>
            <input
              id={idCampo}
              type="text"
              value={escrito}
              onChange={(e) => setEscrito(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirmar();
                }
              }}
              autoComplete="off"
              disabled={enviando}
              placeholder={cliente.nombre}
              className={CLASE_CONTROL}
            />
          </div>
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
          <Button type="button" variant="destructive" onClick={confirmar} disabled={enviando || !coincide}>
            Anonimizar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
