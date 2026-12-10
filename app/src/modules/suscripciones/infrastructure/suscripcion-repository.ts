/**
 * Read seam for the subscription ledger (odd/tasks/billing-feature.md v4 D2). The ledger
 * is APPEND-ONLY at the DB (append-only trigger), so this module is read-only: a state
 * change is a NEW row written by the bootstrap webhook/operator path, never an update.
 * The open row is the current entitlement; expiry is DERIVED from its dates (ADR-017),
 * never trusted from the stored estado.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { Suscripcion } from "@/generated/prisma/client";

export type SuscripcionAbierta = Suscripcion;

/** @returns the open (not closed) subscription row of the company, or null when absent. */
export async function buscarSuscripcionAbiertaEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<SuscripcionAbierta | null> {
  return tx.suscripcion.findFirst({
    where: { empresaId, closedAt: null },
    select: {
      id: true,
      empresaId: true,
      estado: true,
      plan: true,
      inicio: true,
      trialFin: true,
      fin: true,
      closedAt: true,
    },
  });
}

/** @returns the open cancellation request of the company, or null. */
export async function buscarSolicitudCancelacionAbiertaEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<{ id: number; efectivoDesde: Date; fechaSolicitada: Date } | null> {
  return tx.solicitudCancelacion.findFirst({
    where: { empresaId },
    select: { id: true, efectivoDesde: true, fechaSolicitada: true },
    orderBy: { fechaSolicitada: "desc" },
  });
}
