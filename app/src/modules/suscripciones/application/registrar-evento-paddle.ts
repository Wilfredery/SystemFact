/**
 * Application use case: record a VERIFIED Paddle webhook event and, when it maps,
 * apply the ledger transition (odd/tasks/billing-feature.md v4 A3, PR2).
 *
 * Runs INSIDE one transaction where the caller already set app.is_bootstrap='true'
 * (the webhook route's only authorized write context):
 *   1. Insert EVENTO_PADDLE with the unique eventoExterno — a duplicate event id is a
 *      typed idempotent no-op (the replay is recorded nowhere twice);
 *   2. Close the open SUSCRIPCION row and INSERT the new state row
 *      (ACTIVA with Paddle's period end, or CANCELADA on cancellation) — the close is the
 *      ONLY bootstrap UPDATE the append-only trigger allows (20261211010000).
 * Unmapped events are recorded with empresaId null and change nothing (the mapper's
 * contract). Idempotent: replaying the same event id never double-writes the ledger.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { EventoPaddleMapeado } from "@/modules/suscripciones/domain/mapeo-paddle";

export type ResultadoEvento =
  | { readonly ok: true; readonly accion: "registrado"; readonly empresaId: number | null }
  | { readonly ok: true; readonly accion: "duplicado" }
  | { readonly ok: false; readonly code: string; readonly message: string };

export async function registrarEventoPaddleEnTx(
  tx: PrismaTx,
  input: {
    readonly eventoExterno: string;
    readonly tipo: string;
    readonly payload: unknown;
    readonly mapeado: EventoPaddleMapeado | null;
    readonly ahora: Date;
  },
): Promise<ResultadoEvento> {
  try {
    // Resolve the empresa BEFORE recording, but an UNKNOWN empresa is recorded with
    // empresaId null and IGNORED (ok): the event came from a verified sender, retrying
    // it can never fix a wrong custom_data, and Paddle must not retry forever.
    let empresaId: number | null = null;
    let empresaDesconocida = false;
    if (input.mapeado !== null) {
      const empresa = await tx.empresa.findUnique({
        where: { codigo: input.mapeado.empresaCodigo },
        select: { id: true },
      });
      if (empresa === null) {
        empresaDesconocida = true;
      } else {
        empresaId = empresa.id;
      }
    }

    try {
      await tx.eventoPaddle.create({
        data: {
          eventoExterno: input.eventoExterno,
          tipo: input.tipo,
          payload: input.payload as object,
          empresaId,
        },
      });
    } catch (error) {
      const codigo = (error as { code?: string }).code;
      if (codigo === "P2002") {
        return { ok: true, accion: "duplicado" };
      }
      throw error;
    }

    if (input.mapeado === null || empresaId === null || empresaDesconocida) {
      return { ok: true, accion: "registrado", empresaId: null };
    }

    const abierta = await tx.suscripcion.findFirst({
      where: { empresaId, closedAt: null },
      select: { id: true },
    });
    if (abierta !== null) {
      await tx.suscripcion.update({
        where: { id: abierta.id },
        data: { closedAt: input.ahora },
      });
    }

    if (input.mapeado.tipo === "subscription_activated") {
      const fin = new Date(input.mapeado.fin as string);
      await tx.suscripcion.create({
        data: {
          empresaId,
          estado: "ACTIVA",
          plan: input.mapeado.plan,
          inicio: input.ahora,
          fin,
        },
      });
    } else {
      await tx.suscripcion.create({
        data: {
          empresaId,
          estado: "CANCELADA",
          plan: input.mapeado.plan,
          inicio: input.ahora,
          fin: new Date(input.mapeado.canceledAt as string),
        },
      });
    }

    return { ok: true, accion: "registrado", empresaId };
  } catch (error) {
    const mensaje = (error as { message?: string }).message ?? "error desconocido";
    if (mensaje.includes("SUSCRIPCION_INMUTABLE") || mensaje.includes("SUSCRIPCION_SOLO_BOOTSTRAP")) {
      return { ok: false, code: "SUSCRIPCION_LEDGER_RECHAZADO", message: mensaje };
    }
    return { ok: false, code: "SUSCRIPCION_EVENTO_ERROR", message: mensaje };
  }
}
