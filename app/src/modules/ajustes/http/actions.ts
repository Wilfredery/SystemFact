"use server";

/**
 * Ajustes Server Actions — thin HTTP adapters (S2/S3). Parse, resolve the
 * tenant context from the Supabase session, authorize on the SERVER (admin
 * verdict for the company color), wrap every DB access in
 * withTenantTransaction, delegate to the application use cases. Zero business
 * logic here; typed results everywhere; every withTenantTransaction states the
 * explicit subscription decision (read/settings writes are not money/NCF, so
 * "omitir").
 */

import { cookies, headers } from "next/headers";
import { z } from "@/lib/zod";
import { createClient } from "@/lib/supabase/client";
import { withSecureOnHttps } from "@/lib/supabase/cookie-options";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  AJUSTES_NO_AUTORIZADO,
  AJUSTES_SESION_INVALIDA,
  AJUSTES_VALIDACION,
  messageFor,
} from "../domain/errores";
import {
  NOMBRE_COOKIE_TEMA,
  normalizarTema,
  type Tema,
} from "../domain/tema";
import {
  guardarColorEmpresa as guardarColorEmpresaUseCase,
  guardarTemaUsuario as guardarTemaUsuarioUseCase,
  leerAjustes as leerAjustesUseCase,
  restaurarColorEmpresa as restaurarColorEmpresaUseCase,
  type AjustesLectura,
  type PersonalizacionEmpresaDto,
} from "../application/ajustes";
import { ok, error, type ActionResult } from "./shared";

const zColorEmpresa = z.object({
  accentHex: z.string().trim().min(1).max(7),
  zonaHeaderHex: z.string().trim().max(7).nullish(),
  zonaBodyHex: z.string().trim().max(7).nullish(),
  zonaSidebarHex: z.string().trim().max(7).nullish(),
  version: z.number().int().positive().nullish(),
});

const COOKIE_MAX_AGE_SEGUNDOS = 60 * 60 * 24 * 365;

/**
 * S2 — any authenticated user persists their own theme and the action ALSO
 * sets the sf-tema cookie that the root layout reads before first paint. The
 * DB row is the durable copy; the cookie is the fast pre-paint channel.
 */
export async function guardarTemaUsuario(
  tema: unknown,
): Promise<ActionResult<{ tema: Tema }>> {
  const normalizado = normalizarTema(tema);
  if (normalizado === null) {
    return error(AJUSTES_VALIDACION, messageFor(AJUSTES_VALIDACION));
  }

  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    return error(AJUSTES_SESION_INVALIDA, messageFor(AJUSTES_SESION_INVALIDA));
  }

  return withTenantTransaction(
    ctx,
    async (tx) => {
      const result = await guardarTemaUsuarioUseCase(tx, ctx, normalizado);
      if (!result.ok) return error(result.codigo, result.mensaje);

      const cookieStore = await cookies();
      const forwardedProto = (await headers()).get("x-forwarded-proto");
      cookieStore.set(NOMBRE_COOKIE_TEMA, normalizado, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        maxAge: COOKIE_MAX_AGE_SEGUNDOS,
        ...withSecureOnHttps({}, forwardedProto),
      });
      return ok(result.valor);
    },
    { suscripcion: "omitir" },
  );
}

/**
 * S3 — ADMIN-ONLY server-side (hiding UI is not security; RLS is the second
 * wall). Persists the server-computed light pair, derived dark accent and the
 * zone overrides with their derived dark counterparts + version bump.
 */
export async function guardarColorEmpresa(
  input: unknown,
): Promise<ActionResult<{ personalizacion: PersonalizacionEmpresaDto; ajustado: boolean }>> {
  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    return error(AJUSTES_SESION_INVALIDA, messageFor(AJUSTES_SESION_INVALIDA));
  }
  if (!ctx.esAdmin) {
    return error(AJUSTES_NO_AUTORIZADO, messageFor(AJUSTES_NO_AUTORIZADO));
  }

  const parsed = zColorEmpresa.safeParse(input);
  if (!parsed.success) {
    return error(AJUSTES_VALIDACION, messageFor(AJUSTES_VALIDACION));
  }

  return withTenantTransaction(
    ctx,
    async (tx) => {
      const result = await guardarColorEmpresaUseCase(tx, ctx, {
        accentHex: parsed.data.accentHex,
        zonaHeaderHex: parsed.data.zonaHeaderHex ?? null,
        zonaBodyHex: parsed.data.zonaBodyHex ?? null,
        zonaSidebarHex: parsed.data.zonaSidebarHex ?? null,
        version: parsed.data.version ?? null,
      });
      if (!result.ok) return error(result.codigo, result.mensaje);
      return ok(result.valor);
    },
    { suscripcion: "omitir" },
  );
}

/**
 * S3 — ADMIN-ONLY restore to ratified defaults. The row is reset (never
 * deleted: the table has no DELETE policy/grant); no row is an idempotent ok.
 */
export async function restaurarColorEmpresa(): Promise<
  ActionResult<{ restaurado: true; version: number | null }>
> {
  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    return error(AJUSTES_SESION_INVALIDA, messageFor(AJUSTES_SESION_INVALIDA));
  }
  if (!ctx.esAdmin) {
    return error(AJUSTES_NO_AUTORIZADO, messageFor(AJUSTES_NO_AUTORIZADO));
  }

  return withTenantTransaction(
    ctx,
    async (tx) => {
      const result = await restaurarColorEmpresaUseCase(tx, ctx);
      if (!result.ok) return error(result.codigo, result.mensaje);
      return ok(result.valor);
    },
    { suscripcion: "omitir" },
  );
}

/** Reads the user's preference + profile and (admin only) the empresa personalization. */
export async function leerAjustes(): Promise<ActionResult<AjustesLectura>> {
  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    return error(AJUSTES_SESION_INVALIDA, messageFor(AJUSTES_SESION_INVALIDA));
  }

  return withTenantTransaction(
    ctx,
    async (tx) => {
      const result = await leerAjustesUseCase(tx, ctx);
      if (!result.ok) return error(result.codigo, result.mensaje);
      return ok(result.valor);
    },
    { suscripcion: "omitir" },
  );
}
