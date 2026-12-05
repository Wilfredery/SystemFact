"use client";

/**
 * The acceptance form (data-lifecycle S4/S9): one "Acepto" button, disabled from the first click
 * (local flag, set synchronously on submit) so a double click cannot send twice; the server
 * revalidates and is idempotent anyway.
 */

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import type { AceptarTerminosState } from "../http/actions.aceptacion";

export interface AceptarTerminosFormProps {
  readonly destino: string;
  readonly action: (
    estado: AceptarTerminosState,
    formData: FormData,
  ) => Promise<AceptarTerminosState>;
}

const ESTADO_INICIAL: AceptarTerminosState = { error: null };

export function AceptarTerminosForm({ destino, action }: AceptarTerminosFormProps) {
  const [estado, formAction, pendiente] = useActionState(action, ESTADO_INICIAL);
  const [enviado, setEnviado] = useState(false);
  // After a refusal the user may try again: re-enable once the action answered with an error.
  const bloqueado = pendiente || (enviado && estado.error === null);

  return (
    <form
      action={formAction}
      onSubmit={() => setEnviado(true)}
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="next" value={destino} />
      {estado.error !== null && (
        <p role="alert" className="rounded-md bg-danger/10 px-4 py-2 text-sm text-danger">
          {estado.error}
        </p>
      )}
      <Button type="submit" disabled={bloqueado}>
        Acepto
      </Button>
    </form>
  );
}
