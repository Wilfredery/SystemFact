/**
 * Application read for the tenant-facing subscription banner (odd/tasks/billing-feature.md
 * v4 D4, PR2). The read + derivation lives in the shared `leerEstadoSuscripcionEnTx`, so
 * the banner and the WRITE gate (PR3) can never disagree about whether access is expired.
 * Read-only: nothing here writes or enforces.
 *
 * The caller (the app shell layout) renders only; a read failure is surfaced as
 * { ok: false } with a stable code so the shell never breaks because of the banner.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { EstadoSuscripcion } from "@/modules/suscripciones/domain/estado-suscripcion";
import { leerEstadoSuscripcionEnTx } from "./estado-suscripcion-en-tx";

export type ResultadoAviso =
  | { readonly ok: true; readonly estado: EstadoSuscripcion }
  | { readonly ok: false; readonly code: string; readonly message: string };

export async function leerAvisoSuscripcionEnTx(
  tx: PrismaTx,
  ctx: TenantCtx,
  ahora: Date = new Date(),
): Promise<ResultadoAviso> {
  try {
    return { ok: true, estado: await leerEstadoSuscripcionEnTx(tx, ctx.empresaId, ahora) };
  } catch (error) {
    // Fail visible-but-harmless: the shell keeps working without the banner. The typed
    // result carries the user message; the log makes the cause diagnosable in production.
    console.error("[suscripciones] aviso no disponible:", error);
    return {
      ok: false,
      code: "SUSCRIPCION_AVISO_NO_DISPONIBLE",
      message: "No se pudo leer el estado de la suscripción.",
    };
  }
}
