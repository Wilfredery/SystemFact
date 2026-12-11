/**
 * Read seam for the subscription ledger (odd/tasks/billing-feature.md v4 D2). The ledger
 * is APPEND-ONLY at the DB (append-only trigger), so this module is read-only: a state
 * change is a NEW row written by the bootstrap webhook/operator path, never an update.
 * The open row is the current entitlement; expiry is DERIVED from its dates (ADR-017),
 * never trusted from the stored estado.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { Suscripcion } from "@/generated/prisma/client";
import {
  ACCION_AUDITORIA,
} from "@/modules/auditoria/domain/auditoria";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/infrastructure/registrar-evento.repository";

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

/**
 * @returns the OPEN cancellation request of the company, or null. "Open" = the LATEST
 * ledger row of ANY type is a SOLICITUD (D-1: a later RETIRO withdrawal nullifies the
 * pending request; filtering by tipo alone would resurrect a withdrawn request).
 * One reader for the banner, the /suscripcion screen and the gate — they can never
 * disagree with the purge derivation, which reads the same latest-row semantics.
 */
export async function buscarSolicitudCancelacionAbiertaEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<{ id: number; efectivoDesde: Date; fechaSolicitada: Date } | null> {
  const ultima = await tx.solicitudCancelacion.findFirst({
    where: { empresaId },
    select: { id: true, tipo: true, efectivoDesde: true, fechaSolicitada: true },
    // fechaSolicitada ties (a raced request+withdrawal in the same millisecond) fall
    // back to the row id, which is monotonic.
    orderBy: [{ fechaSolicitada: "desc" }, { id: "desc" }],
  });
  if (ultima === null || ultima.tipo !== "SOLICITUD") return null;
  return { id: ultima.id, efectivoDesde: ultima.efectivoDesde, fechaSolicitada: ultima.fechaSolicitada };
}

/** @returns the company's LATEST cancellation-ledger row of any type, or null. */
export async function leerUltimaSolicitudCancelacionEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<{
  id: number;
  tipo: string;
  efectivoDesde: Date;
  fechaSolicitada: Date;
} | null> {
  return tx.solicitudCancelacion.findFirst({
    where: { empresaId },
    select: { id: true, tipo: true, efectivoDesde: true, fechaSolicitada: true },
    orderBy: [{ fechaSolicitada: "desc" }, { id: "desc" }],
  });
}

/**
 * Appends a cancellation-ledger row (billing PR4). INSERT-only at the DB: the RLS
 * INSERT policy requires the admin GUC and the append-only trigger refuses
 * UPDATE/DELETE, so this is the ONLY write seam and it only ever inserts.
 */
export async function registrarSolicitudCancelacionEnTx(
  tx: PrismaTx,
  datos: {
    empresaId: number;
    fechaSolicitada: Date;
    efectivoDesde: Date;
    tipo: "SOLICITUD" | "RETIRO";
  },
): Promise<number> {
  const fila = await tx.solicitudCancelacion.create({ data: datos, select: { id: true } });
  return fila.id;
}

/**
 * Audit seam for the cancellation ledger (billing PR4): append-only rows via the
 * auditoria module's INSERT-only writer, atomic with the ledger insert. Who locked or
 * unlocked a company is therefore recoverable (ctx.usuarioId = the acting admin).
 */
export async function registrarAuditoriaCancelacionEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  solicitudId: number,
  tipo: "SOLICITUD" | "RETIRO",
): Promise<void> {
  await registrarEventoAuditoriaEnTx(tx, ctx, {
    accion: ACCION_AUDITORIA.CREAR,
    entidad: "SolicitudCancelacion",
    idEntidad: String(solicitudId),
    valorAnterior: null,
    valorNuevo: null,
    motivo:
      tipo === "SOLICITUD"
        ? "cancelacion-suscripcion.solicitud"
        : "cancelacion-suscripcion.retiro",
  });
}
