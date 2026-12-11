"use server";

/**
 * Server Actions for the suscripciones module (billing PR2) — thin adapters: resolve the
 * session, open the tenant transaction, delegate to the application/domain layer. PR2 has
 * ONE read action: the state + the Paddle checkout URLs. The write paths arrive with the
 * webhook route (PR2) and the enforcement gate (PR3).
 */

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { tieneRolPermitidoEnTx } from "@/modules/tenant/infrastructure/usuario-repository";
import { ROLES_LEER_SUSCRIPCION } from "./shared";
import { ROLES_ADMIN_ONLY } from "@/modules/tenant/http/shared";
import { solicitarCancelacionEnTx } from "@/modules/suscripciones/application/solicitar-cancelacion";
import { retirarCancelacionEnTx } from "@/modules/suscripciones/application/retirar-cancelacion";
import {
  SESION_INVALIDA,
  SUSCRIPCION_NO_AUTORIZADO,
  mensajeTransporte,
} from "./validations";
import { error, ok, resolverCtx, type ActionResult } from "./shared";
import { leerAvisoSuscripcionEnTx } from "@/modules/suscripciones/application/leer-aviso-suscripcion";
import { leerParametroPlataformaEnTx } from "@/shared/infrastructure/configuracion-plataforma";

export interface EstadoSuscripcionDto {
  readonly aviso: Awaited<ReturnType<typeof leerAvisoSuscripcionEnTx>> extends infer R
    ? R extends { ok: true; estado: infer E }
      ? E
      : null
    : never;
  readonly checkouts: {
    readonly mensual: string | null;
    readonly anual: string | null;
  };
  readonly esAdmin: boolean;
}

/**
 * Cancellation request (billing PR4, D5): Administrador-only, ALWAYS allowed even for
 * a locked tenant (D4) — so the gate is OMITIR on purpose. The ledger semantics and the
 * efectivoDesde derivation live in the use case; this adapter only checks the role and
 * opens the transaction.
 */
export async function solicitarCancelacionAction(): Promise<
  ActionResult<{ readonly efectivoDesde: string }>
> {
  const ctx = await resolverCtx();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(
    ctx,
    async (tx) => {
      const permitido = await tieneRolPermitidoEnTx(
        tx,
        ctx.usuarioId,
        ctx.empresaId,
        ROLES_ADMIN_ONLY,
      );
      if (!permitido) {
        return error(SUSCRIPCION_NO_AUTORIZADO, mensajeTransporte(SUSCRIPCION_NO_AUTORIZADO));
      }

      const resultado = await solicitarCancelacionEnTx(tx, ctx);
      return resultado.ok
        ? ok({ efectivoDesde: resultado.efectivoDesde })
        : error(resultado.code, resultado.message);
    },
    { suscripcion: "omitir" },
  );
}

/** Withdrawal of a pending cancellation (D5: new typed RETIRO ledger row, until efectivoDesde). */
export async function retirarCancelacionAction(): Promise<ActionResult<null>> {
  const ctx = await resolverCtx();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(
    ctx,
    async (tx) => {
      const permitido = await tieneRolPermitidoEnTx(
        tx,
        ctx.usuarioId,
        ctx.empresaId,
        ROLES_ADMIN_ONLY,
      );
      if (!permitido) {
        return error(SUSCRIPCION_NO_AUTORIZADO, mensajeTransporte(SUSCRIPCION_NO_AUTORIZADO));
      }

      const resultado = await retirarCancelacionEnTx(tx, ctx);
      return resultado.ok ? ok(null) : error(resultado.code, resultado.message);
    },
    { suscripcion: "omitir" },
  );
}

/** The company's own subscription state + its configured Paddle checkouts. */
export async function leerSuscripcionAction(): Promise<ActionResult<EstadoSuscripcionDto>> {
  const ctx = await resolverCtx();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_LEER_SUSCRIPCION,
    );
    if (!permitido) {
      return error(
        SUSCRIPCION_NO_AUTORIZADO,
        mensajeTransporte(SUSCRIPCION_NO_AUTORIZADO),
      );
    }

    const aviso = await leerAvisoSuscripcionEnTx(tx, ctx);
    const mensual = await leerParametroPlataformaEnTx(tx, "URL_CHECKOUT_MENSUAL");
    const anual = await leerParametroPlataformaEnTx(tx, "URL_CHECKOUT_ANUAL");

    return ok({
      aviso: aviso.ok ? aviso.estado : null,
      checkouts: { mensual, anual },
      esAdmin: ctx.esAdmin,
    });
  }, { suscripcion: "omitir" });
}
