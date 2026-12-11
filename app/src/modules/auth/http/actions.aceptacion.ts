"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { aceptarDocumentosPendientes } from "../application/aceptacion-legal";
import { sanearDestino } from "../domain/aceptacion-legal";
import { AUTH_ACEPTACION_NO_DISPONIBLE, messageFor } from "../domain/errors";

export interface AceptarTerminosState {
  readonly error: string | null;
}

/**
 * The single "Acepto" button. Thin adapter: sanitize the destination, resolve the tenant, run
 * the use case inside `withTenantTransaction`, map the result, redirect (outside any try).
 */
export async function aceptarTerminosAction(
  _estado: AceptarTerminosState,
  formData: FormData,
): Promise<AceptarTerminosState> {
  const destino = sanearDestino(String(formData.get("next") ?? ""));

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) redirect("/login");

  let mensaje: string | null = null;
  try {
    const resultado = await withTenantTransaction(
      ctx,
      (tx) => aceptarDocumentosPendientes(tx, ctx),
      // { suscripcion: "omitir" } by design (v4 D4): accepting the legal terms is a
      // compliance write that MUST work even when the subscription is expired — blocking
      // it would lock the tenant out of the acceptance flow itself. Verified deliberate,
      // billing PR3a.
      { suscripcion: "omitir" },
    );
    mensaje = resultado.ok ? null : resultado.message;
  } catch (error) {
    console.error(
      "[aceptacion-legal] could not record acceptance",
      error instanceof Error ? error.name : "unknown",
    );
    mensaje = messageFor(AUTH_ACEPTACION_NO_DISPONIBLE);
  }
  if (mensaje !== null) return { error: mensaje };
  // The (app) layout computed the pending list and is shared with the destination: without this
  // it would keep the stale list and bounce the user back to the acceptance page.
  revalidatePath("/", "layout");
  redirect(destino);
}
