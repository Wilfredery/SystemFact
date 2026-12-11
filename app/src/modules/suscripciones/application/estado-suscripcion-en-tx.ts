/**
 * In-transaction read + derivation of the tenant's subscription state
 * (odd/tasks/billing-feature.md v4 D4).
 *
 * ONE read path for the three consumers that must never disagree: the tenant banner
 * (`leerAvisoSuscripcionEnTx`), the /suscripcion screen and the WRITE gate
 * (`verificarSuscripcionVigenteEnTx`). Expiry is DERIVED from the open ledger row's
 * dates through the pure `derivarEstadoSuscripcion` (ADR-017 derive principle), never
 * read from the stored estado.
 *
 * This function carries NO policy: it throws whatever the tx throws. The banner turns a
 * failure into "no banner" (fail visible-but-harmless); the gate treats it as fail-closed
 * (the caller's transaction aborts, so nothing is written).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  buscarSolicitudCancelacionAbiertaEnTx,
  buscarSuscripcionAbiertaEnTx,
} from "@/modules/suscripciones/infrastructure/suscripcion-repository";
import { leerParametroPlataformaEnTx } from "@/shared/infrastructure/configuracion-plataforma";
import {
  derivarEstadoSuscripcion,
  type EstadoSuscripcion,
} from "@/modules/suscripciones/domain/estado-suscripcion";

/** @returns the DERIVED state of the company's subscription at `ahora`. */
export async function leerEstadoSuscripcionEnTx(
  tx: PrismaTx,
  empresaId: number,
  ahora: Date = new Date(),
): Promise<EstadoSuscripcion> {
  const fechaInicioFacturacion = await leerParametroPlataformaEnTx(
    tx,
    "FECHA_INICIO_FACTURACION",
  );
  const abierta = await buscarSuscripcionAbiertaEnTx(tx, empresaId);
  const solicitud = await buscarSolicitudCancelacionAbiertaEnTx(tx, empresaId);
  // A request governs only within the CURRENT ledger row's lifetime: a renewal (the
  // webhook opens a fresh ACTIVA row) supersedes any request made during the previous
  // row (Judgment Day round-2 NEW-1 — a stale request must not keep a renewed tenant
  // locked/banner-programmed or purgeable).
  const solicitudVigente =
    solicitud !== null &&
    abierta !== null &&
    solicitud.fechaSolicitada.getTime() >= abierta.inicio.getTime()
      ? solicitud
      : null;

  return derivarEstadoSuscripcion({
    fechaInicioFacturacion,
    abierta:
      abierta === null
        ? null
        : {
            estado: abierta.estado,
            plan: abierta.plan,
            trialFin: abierta.trialFin === null ? null : abierta.trialFin.toISOString(),
            fin: abierta.fin === null ? null : abierta.fin.toISOString(),
            efectivoDesde:
              solicitudVigente === null ? null : solicitudVigente.efectivoDesde.toISOString(),
          },
    ahora,
  });
}
