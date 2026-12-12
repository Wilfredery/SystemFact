"use client";

/**
 * Clientes reactivation confirmation (PR4 D1). Plain confirm, no typing: the
 * action is reversible (the client can be deactivated again). The server
 * re-checks the role (Administrador only), anonymization, duplicate RNC and the
 * optimistic version; a refusal keeps the dialog open with the catalog message.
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

export interface ConfirmarReactivacionClienteProps {
  readonly cliente: ClienteDto;
  readonly enviando: boolean;
  readonly error: string | null;
  readonly onConfirmar: () => void;
  readonly onCancelar: () => void;
}

export function ConfirmarReactivacionCliente({
  cliente,
  enviando,
  error,
  onConfirmar,
  onCancelar,
}: ConfirmarReactivacionClienteProps) {
  return (
    <Dialog
      open
      onOpenChange={(abierto) => {
        if (!abierto && !enviando) onCancelar();
      }}
    >
      <DialogContent aria-label="Reactivar cliente">
        <DialogHeader>
          <DialogTitle>Reactivar cliente</DialogTitle>
          <DialogDescription>
            {cliente.nombre}
            {cliente.identificacionFiscal === null
              ? ""
              : ` — ${cliente.identificacionFiscal}`}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-ink">
          El cliente vuelve a estar activo: aparece en las listas y en la búsqueda de venta, se
          le puede vender y se puede editar de nuevo. Su configuración de crédito se mantiene
          como estaba.
        </p>
        {error !== null && (
          <p role="alert" className={CLASE_ALERTA}>
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancelar} disabled={enviando}>
            Cancelar
          </Button>
          <Button type="button" variant="default" onClick={onConfirmar} disabled={enviando}>
            Reactivar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
