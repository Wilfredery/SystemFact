"use client";

/**
 * Clientes anonymization confirmation (Ley 172-13, data-lifecycle S2/S9).
 *
 * Irreversible, so the dialog states exactly what is erased and what is kept
 * for each case. The server decides which case applies (fiscal documents) and
 * re-checks the role (Administrador only); a refusal keeps the dialog open with
 * the catalog message. The confirm button is disabled while sending.
 */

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
  return (
    <Dialog
      open
      onOpenChange={(abierto) => {
        if (!abierto && !enviando) onCancelar();
      }}
    >
      <DialogContent aria-label="Anonimizar cliente">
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
            <strong>Si el cliente tiene saldo pendiente de crédito</strong>, la anonimización no lo
            cancela: el saldo sigue vigente y se podrá cobrar, porque el nombre y el RNC/cédula se
            conservan. Revise el saldo antes de continuar.
          </p>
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
          <Button type="button" variant="destructive" onClick={onConfirmar} disabled={enviando}>
            Anonimizar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
