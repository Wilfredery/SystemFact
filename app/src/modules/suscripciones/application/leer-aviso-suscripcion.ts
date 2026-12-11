/**
 * Application read for the tenant-facing subscription banner (odd/tasks/billing-feature.md
 * v4 D4, PR2). One read pass: the platform FECHA_INICIO_FACTURACION parameter, the open
 * ledger row and the open cancellation request; the DERIVATION is pure domain
 * (derivarEstadoSuscripcion). Read-only: nothing here writes or enforces — the write gate
 * is PR3.
 *
 * The caller (the app shell layout) renders only; a read failure is surfaced as
 * { ok: false } with a stable code so the shell never breaks because of the banner.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  buscarSolicitudCancelacionAbiertaEnTx,
  buscarSuscripcionAbiertaEnTx,
} from "@/modules/suscripciones/infrastructure/suscripcion-repository";
import { leerParametroPlataformaEnTx } from "@/shared/infrastructure/configuracion-plataforma";
import {
  derivarEstadoSuscripcion,
  type EstadoSuscripcion,
} from "@/modules/suscripciones/domain/estado-suscripcion";

export type ResultadoAviso =
  | { readonly ok: true; readonly estado: EstadoSuscripcion }
  | { readonly ok: false; readonly code: string; readonly message: string };

export async function leerAvisoSuscripcionEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  ahora: Date = new Date(),
): Promise<ResultadoAviso> {
  try {
    const fechaInicio = await leerParametroPlataformaEnTx(tx, "FECHA_INICIO_FACTURACION");
    const abierta = await buscarSuscripcionAbiertaEnTx(tx, ctx.empresaId);
    const solicitud = await buscarSolicitudCancelacionAbiertaEnTx(tx, ctx.empresaId);

    const estado = derivarEstadoSuscripcion({
      fechaInicioFacturacion: fechaInicio,
      abierta:
        abierta === null
          ? null
          : {
              estado: abierta.estado,
              plan: abierta.plan,
              trialFin: abierta.trialFin === null ? null : abierta.trialFin.toISOString(),
              fin: abierta.fin === null ? null : abierta.fin.toISOString(),
              efectivoDesde:
                solicitud === null ? null : solicitud.efectivoDesde.toISOString(),
            },
      ahora,
    });
    return { ok: true, estado };
  } catch {
    // Fail visible-but-harmless: the shell keeps working without the banner.
    return {
      ok: false,
      code: "SUSCRIPCION_AVISO_NO_DISPONIBLE",
      message: "No se pudo leer el estado de la suscripción.",
    };
  }
}
