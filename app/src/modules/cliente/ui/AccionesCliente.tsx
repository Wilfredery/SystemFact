"use client";

/**
 * Row actions of a client (owner S3): a joined split button. The main control is
 * `Editar`; the chevron opens a menu with Exportar datos, Desactivar (only for
 * active clients), Reactivar (only for inactive, non-anonymized, non-Consumidor
 * Final clients) and, last and in red, Anonimizar (hidden once anonymized). The menu never acts on its
 * own: Desactivar and Anonimizar only call the callbacks that open the existing
 * confirmation dialogs, and the server re-checks the role on every action.
 */

import { ChevronDownIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function AccionesCliente({
  nombre,
  activo,
  anonimizado,
  esConsumidorFinal,
  clienteId,
  onEditar,
  onDesactivar,
  onReactivar,
  onAnonimizar,
}: {
  readonly nombre: string;
  readonly activo: boolean;
  readonly anonimizado: boolean;
  readonly esConsumidorFinal: boolean;
  readonly clienteId: number;
  readonly onEditar: () => void;
  readonly onDesactivar: () => void;
  readonly onReactivar: () => void;
  readonly onAnonimizar: () => void;
}) {
  return (
    <div className="inline-flex items-stretch justify-end">
      <button
        type="button"
        aria-label={`Editar ${nombre}`}
        onClick={onEditar}
        className={`${buttonVariants({ variant: "outline" })} rounded-r-none`}
      >
        Editar
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Más acciones de ${nombre}`}
          aria-haspopup="menu"
          className={`${buttonVariants({ variant: "outline", size: "icon" })} -ml-px rounded-l-none`}
        >
          <ChevronDownIcon aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLinkItem
            href={`/clientes/${clienteId}/exportar-datos`}
            download
          >
            Exportar datos
          </DropdownMenuLinkItem>
          {activo && (
            <DropdownMenuItem onClick={onDesactivar}>Desactivar</DropdownMenuItem>
          )}
          {!activo && !anonimizado && !esConsumidorFinal && (
            <DropdownMenuItem onClick={onReactivar}>Reactivar</DropdownMenuItem>
          )}
          {!anonimizado && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onAnonimizar}>
                Anonimizar
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
