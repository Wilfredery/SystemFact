"use server";

import { createClient } from "@/lib/supabase/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { crearCliente, llevaCreditoEnCreacion } from "../application/crear-cliente";
import {
  actualizarCliente,
  llevaCamposDeCredito,
} from "../application/actualizar-cliente";
import { desactivarCliente } from "../application/desactivar-cliente";
import {
  anonimizarCliente,
  type AnonimizarClienteOutput,
} from "../application/anonimizar-cliente";
import { reactivarCliente } from "../application/reactivar-cliente";
import { tieneRolPermitidoEnTx } from "../infrastructure/cliente-repository";
import {
  zCrearClienteInput,
  zActualizarClienteInput,
  zDesactivarClienteInput,
  zAnonimizarClienteInput,
  zReactivarClienteInput,
} from "./validation";
import {
  NO_AUTORIZADO,
  SESION_INVALIDA,
  VALIDATION_ERROR,
  messageFor,
} from "../domain/errors";
import {
  type ActionResult,
  type ClienteDto,
  ok,
  error,
  toDto,
  ROLES_GESTION_CLIENTES,
  ROLES_GESTION_CREDITO,
  ROLES_ADMIN_ONLY,
} from "./shared";

// The tenant context is resolved from the Supabase session (an auth read, not
// tenant-DB access) BEFORE withTenantTransaction can receive it, so the wrapper
// is not the literal first statement; all authorization and every Prisma call
// still run inside it (Producto/Proveedor convention).

export async function crearClienteAction(
  input: unknown,
): Promise<ActionResult<ClienteDto>> {
  const parsed = zCrearClienteInput.safeParse(input);
  if (!parsed.success) return error(VALIDATION_ERROR, messageFor(VALIDATION_ERROR));

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) return error(SESION_INVALIDA, "Sesión no válida");

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_CLIENTES,
    );
    if (!permitido) {
      return error(NO_AUTORIZADO, "No tiene permisos para crear clientes");
    }

    // Credit is Administrador-only even if the manage group is ever widened
    // (same seam the edit path layers over `llevaCamposDeCredito`).
    if (llevaCreditoEnCreacion(parsed.data)) {
      const admin = await tieneRolPermitidoEnTx(
        tx,
        ctx.usuarioId,
        ctx.empresaId,
        ROLES_GESTION_CREDITO,
      );
      if (!admin) {
        return error(
          NO_AUTORIZADO,
          "Solo un administrador puede habilitar crédito o clasificación",
        );
      }
    }

    const result = await crearCliente(tx, ctx, parsed.data);
    if (!result.ok) return error(result.code, result.message);
    // Projection flag for the response DTO (fail closed, JD-A-004): credit
    // TERMS are Administrador-only on every successful write, including a plain
    // creation that carries no credit field. It is deliberately NOT the credit
    // GATE above (that one only runs when the payload carries credit and can
    // refuse the write); this one only decides what the response may carry.
    const verCredito = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_CREDITO,
    );
    return ok(toDto(result.data, verCredito));
  }, { suscripcion: "verificar" });
}

/**
 * Optimistic-lock edit. Ordinary fields require Administrador
 * (ROLES_GESTION_CLIENTES); if the patch
 * carries any credit-bearing field (`creditoHabilitado`, `limiteCredito`,
 * `plazoCreditoDias`, `tipoCliente`) the SAME command additionally requires
 * Administrador, checked server-side inside the transaction (design "Credit
 * authorization"). The CF/protection, credit-rule and stale-version decisions
 * live in the use case.
 */
export async function actualizarClienteAction(
  input: unknown,
): Promise<ActionResult<ClienteDto>> {
  const parsed = zActualizarClienteInput.safeParse(input);
  if (!parsed.success) return error(VALIDATION_ERROR, messageFor(VALIDATION_ERROR));

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) return error(SESION_INVALIDA, "Sesión no válida");

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_CLIENTES,
    );
    if (!permitido) {
      return error(NO_AUTORIZADO, "No tiene permisos para editar clientes");
    }

    if (llevaCamposDeCredito(parsed.data)) {
      const admin = await tieneRolPermitidoEnTx(
        tx,
        ctx.usuarioId,
        ctx.empresaId,
        ROLES_GESTION_CREDITO,
      );
      if (!admin) {
        return error(
          NO_AUTORIZADO,
          "Solo un administrador puede editar crédito o clasificación",
        );
      }
    }

    const result = await actualizarCliente(tx, ctx, parsed.data);
    if (!result.ok) return error(result.code, result.message);
    // Projection flag for the response DTO (fail closed, JD-A-004): evaluated on
    // EVERY successful edit, including an ordinary-field edit that carries no
    // credit field and therefore never reached the credit gate above.
    const verCredito = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_CREDITO,
    );
    return ok(toDto(result.data, verCredito));
  }, { suscripcion: "verificar" });
}

/** Guarded soft deactivation. Administrador-only; CF-protection, ventas guard
 *  and idempotency are decided by the use case. */
export async function desactivarClienteAction(
  input: unknown,
): Promise<ActionResult<{ id: number }>> {
  const parsed = zDesactivarClienteInput.safeParse(input);
  if (!parsed.success) return error(VALIDATION_ERROR, messageFor(VALIDATION_ERROR));

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) return error(SESION_INVALIDA, "Sesión no válida");

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_ADMIN_ONLY,
    );
    if (!permitido) {
      return error(
        NO_AUTORIZADO,
        "Solo un administrador puede desactivar clientes",
      );
    }

    const result = await desactivarCliente(tx, ctx, parsed.data);
    if (!result.ok) return error(result.code, result.message);
    return ok({ id: result.data.id });
  }, { suscripcion: "verificar" });
}

/** Reactivation of a deactivated client. Administrador-only, enforced here
 *  inside the transaction; CF-protection, anonymized refusal, credit rules,
 *  duplicate RNC and the optimistic version are decided by the use case. Writes
 *  money-adjacent master data, so the subscription is verified like desactivar. */
export async function reactivarClienteAction(
  input: unknown,
): Promise<ActionResult<ClienteDto>> {
  const parsed = zReactivarClienteInput.safeParse(input);
  if (!parsed.success) return error(VALIDATION_ERROR, messageFor(VALIDATION_ERROR));

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) return error(SESION_INVALIDA, "Sesión no válida");

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_ADMIN_ONLY,
    );
    if (!permitido) {
      return error(
        NO_AUTORIZADO,
        "Solo un administrador puede reactivar clientes",
      );
    }

    const result = await reactivarCliente(tx, ctx, parsed.data);
    if (!result.ok) return error(result.code, result.message);
    // Projection flag for the response DTO (fail closed, JD-A-004): this action
    // is gated by ROLES_ADMIN_ONLY, a DIFFERENT group than ROLES_GESTION_CREDITO,
    // so the flag must be read — a literal `true` here would re-open the leak the
    // moment either group widens.
    const verCredito = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_CREDITO,
    );
    return ok(toDto(result.data, verCredito));
  }, { suscripcion: "verificar" });
}

/** Ley 172-13 anonymization. Administrador-only, enforced here inside the
 *  transaction; CF-protection, fiscal-document rule, idempotency and the
 *  optimistic version are decided by the use case. */
export async function anonimizarClienteAction(
  input: unknown,
): Promise<ActionResult<AnonimizarClienteOutput>> {
  const parsed = zAnonimizarClienteInput.safeParse(input);
  if (!parsed.success) return error(VALIDATION_ERROR, messageFor(VALIDATION_ERROR));

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) return error(SESION_INVALIDA, "Sesión no válida");

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_ADMIN_ONLY,
    );
    if (!permitido) {
      return error(
        NO_AUTORIZADO,
        "Solo un administrador puede anonimizar clientes",
      );
    }

    const result = await anonimizarCliente(tx, ctx, parsed.data);
    if (!result.ok) return error(result.code, result.message);
    return ok(result.data);
    // { suscripcion: "omitir" } by design (v4 D4): anonymization is a Ley 172-13 data
    // right, ALWAYS allowed even when the subscription is expired — never a
    // money/inventory/NCF write. Verified deliberate, billing PR3a.
  }, { suscripcion: "omitir" });
}
