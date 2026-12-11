/**
 * HTTP-layer shared helpers for the suscripciones module (billing PR2), mirroring the
 * tenant/http/shared.ts shape: typed action results, the session resolver, and the
 * subscription role gates. Server Actions stay thin adapters — zero business logic.
 */

import { createClient } from "@/lib/supabase/client";
import {
  getCurrentTenantContext,
} from "@/modules/tenant/infrastructure/tenant-runtime";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";

export const ROLES_LEER_SUSCRIPCION = ["Administrador", "Operador", "Cobrador", "Despachador"];

export async function resolverCtx(): Promise<TenantCtx | null> {
  const supabase = await createClient();
  return getCurrentTenantContext(supabase);
}

export type ActionResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } };

export function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function error(code: string, message: string): ActionResult<never> {
  return { ok: false, error: { code, message } };
}
