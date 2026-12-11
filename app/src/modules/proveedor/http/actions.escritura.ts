"use server";

import { createClient } from "@/lib/supabase/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { crearProveedor } from "../application/crear-proveedor";
import { actualizarProveedor } from "../application/actualizar-proveedor";
import { desactivarProveedor } from "../application/desactivar-proveedor";
import { tieneRolPermitidoEnTx } from "../infrastructure/proveedor-repository";
import {
  zCrearProveedorInput,
  zActualizarProveedorInput,
  zDesactivarProveedorInput,
} from "./validations";
import {
  NO_AUTORIZADO,
  SESION_INVALIDA,
  VALIDATION_ERROR,
  messageFor,
} from "../domain/errors";
import {
  type ActionResult,
  ok,
  error,
  ROLES_GESTION_PROVEEDORES,
  ROLES_ADMIN_ONLY,
} from "./shared";

// The tenant context must be resolved from the Supabase session (an auth read,
// not tenant-DB access) BEFORE withTenantTransaction can receive it, so the
// wrapper cannot be the literal first statement. All authorization and every
// Prisma call still run inside the wrapper below (Producto convention).

export async function crearProveedorAction(
  input: unknown,
): Promise<ActionResult<{ id: number; nombre: string; version: number }>> {
  const parseResult = zCrearProveedorInput.safeParse(input);
  if (!parseResult.success) {
    return error(VALIDATION_ERROR, messageFor(VALIDATION_ERROR));
  }

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    return error(SESION_INVALIDA, "Sesión no válida");
  }

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_PROVEEDORES,
    );
    if (!permitido) {
      return error(NO_AUTORIZADO, "No tiene permisos para crear proveedores");
    }

    const result = await crearProveedor(tx, ctx, parseResult.data);

    if (!result.ok) {
      return error(result.code, result.message);
    }

    return ok({
      id: result.data.id,
      nombre: result.data.nombre,
      version: result.data.version,
    });
  }, { suscripcion: "verificar" });
}

// Same session-before-wrapper convention: zod + tenant ctx + role check gate
// the call; RNC normalization, duplicate probing and optimistic locking live
// in the use case.
export async function actualizarProveedorAction(
  input: unknown,
): Promise<ActionResult<{ id: number; version: number }>> {
  const parseResult = zActualizarProveedorInput.safeParse(input);
  if (!parseResult.success) {
    return error(VALIDATION_ERROR, messageFor(VALIDATION_ERROR));
  }

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    return error(SESION_INVALIDA, "Sesión no válida");
  }

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_PROVEEDORES,
    );
    if (!permitido) {
      return error(NO_AUTORIZADO, "No tiene permisos para editar proveedores");
    }

    const result = await actualizarProveedor(tx, ctx, parseResult.data);

    if (!result.ok) {
      return error(result.code, result.message);
    }

    return ok({ id: result.data.id, version: result.data.version });
  }, { suscripcion: "verificar" });
}

// Thin deactivation adapter: Admin-only, then the non-cancelled-purchase
// guard and soft-delete orchestration belong to the use case.
export async function desactivarProveedorAction(
  input: unknown,
): Promise<ActionResult<{ id: number }>> {
  const parseResult = zDesactivarProveedorInput.safeParse(input);
  if (!parseResult.success) {
    return error(VALIDATION_ERROR, messageFor(VALIDATION_ERROR));
  }

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    return error(SESION_INVALIDA, "Sesión no válida");
  }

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
        "Solo un administrador puede desactivar proveedores",
      );
    }

    const result = await desactivarProveedor(tx, ctx, parseResult.data);

    if (!result.ok) {
      return error(result.code, result.message);
    }

    return ok({ id: result.data.id });
  }, { suscripcion: "verificar" });
}
