"use server";

import { z } from "@/lib/zod";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  consultarEstadoEnlaceFactura,
  revocarEnlaceFactura,
  type EstadoEnlaceFactura,
  type RevocarEnlaceData,
} from "../application/revocar-enlace-factura";
import { SESION_INVALIDA, VALIDATION_ERROR, mensajeTransporte } from "./validations";
import { type ActionResult, ok, fail, resolverCtx } from "./shared";

/**
 * Public-link revocation Server Actions (factura-pdf-qr T7, S7) — thin adapters:
 * zod → session ctx → `withTenantTransaction` → use case. The ADMIN-ONLY decision is
 * enforced inside the use case (role read from the DB in the same transaction); hiding
 * the button is never the control.
 *
 * Subscription gate: `omitir` on BOTH. Revoking a link is a privacy/safety control
 * that must keep working on a lapsed subscription; it moves no money, stock or NCF.
 */

const zEnlaceFacturaInput = z.object({ facturaId: z.number().int().positive() }).strict();

export async function revocarEnlaceFacturaAction(
  input: unknown,
): Promise<ActionResult<RevocarEnlaceData>> {
  const parsed = zEnlaceFacturaInput.safeParse(input);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  return withTenantTransaction(ctx, async (tx) => {
    const result = await revocarEnlaceFactura(tx, ctx, parsed.data);
    if (!result.ok) return fail(result.code, result.message);
    return ok(result.data);
  }, { suscripcion: "omitir" });
}

export async function consultarEstadoEnlaceFacturaAction(
  input: unknown,
): Promise<ActionResult<EstadoEnlaceFactura>> {
  const parsed = zEnlaceFacturaInput.safeParse(input);
  if (!parsed.success) return fail(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));

  const ctx = await resolverCtx();
  if (ctx === null) return fail(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));

  return withTenantTransaction(ctx, async (tx) => {
    return ok(await consultarEstadoEnlaceFactura(tx, ctx, parsed.data));
  }, { suscripcion: "omitir" });
}
