/**
 * D16 (S16, hardening slice C4) — `/sesion-invalida`: the cookie-capable GET
 * that ends the `/login` ↔ `/dashboard` loop for authenticated-but-not-active
 * sessions.
 *
 * WHY A ROUTE HANDLER AND NOT THE LAYOUT: `(app)/layout.tsx` is a Server
 * Component — `cookies()` is read-only there (and the Supabase client swallows
 * `setAll`), so `signOut()` from the layout could never clear the session
 * cookies and the proxy kept bouncing `/login` → `/dashboard` forever (design
 * D16). This handler can write the response cookies, so the layout redirects
 * BOTH authenticated-not-active states here (document navigation only).
 *
 * The path is deliberately PROTECTED (never in `PUBLIC_PATHS`, not under
 * `/login`): an authenticated session reaches it through the proxy's
 * protected-path passthrough (`proxy.ts`), and the public-path bounce can never
 * fire on it.
 *
 * Contract pins (design D16, Judgment Day round 2 fixes):
 *   - it RE-RESOLVES first and only acts on inactive/unresolvable: an ACTIVE
 *     visitor is redirected to /dashboard WITHOUT any sign-out, so this GET can
 *     never be used as a logout-CSRF endpoint;
 *   - the `sb-*` clearing cookies ride the redirect EVEN if `signOut()` throws
 *     (the redirect is the contract — a stuck session is the bug this route
 *     exists to kill);
 *   - `Cache-Control: no-store` on every response;
 *   - the LOGOUT audit row goes through the existing standalone audit path
 *     (`registrarAuditoriaSesion`, the same one `logout()` uses) and ONLY for
 *     the inactive-mapped anchor — the unresolvable case has no mapped user, so
 *     it writes nothing (`auth-service.ts:566-570` semantics);
 *   - one hop to `/login`.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/client";
import { resolverEstadoSesionTenant } from "@/modules/tenant/infrastructure/tenant-runtime";
import { registrarAuditoriaSesion } from "@/modules/auth/infrastructure/auth-service";

export async function GET(request: Request): Promise<NextResponse> {
  const supabase = await createClient();

  // Names of the session cookies as they arrive: the clearing entries below are
  // derived from the REQUEST, so they are correct independently of whatever
  // `signOut()` manages (or fails) to write.
  const store = await cookies();
  const nombresSb = store
    .getAll()
    .filter((c) => c.name.startsWith("sb-"))
    .map((c) => c.name);

  const estado = await resolverEstadoSesionTenant(supabase);

  // Active re-resolution: NO sign-out, NO audit — just back to the dashboard.
  if (estado !== null && estado.estado === "activo") {
    const destino = NextResponse.redirect(new URL("/dashboard", request.url));
    destino.headers.set("Cache-Control", "no-store");
    return destino;
  }

  const ancla =
    estado !== null && estado.estado === "inactivo_mapeado"
      ? { empresaId: estado.empresaId, usuarioId: estado.usuarioId }
      : null;

  try {
    await supabase.auth.signOut();
  } catch (error) {
    // The redirect still clears the cookies below: a failed Auth round-trip must
    // not leave the loop alive.
    console.error(
      "[sesion-invalida] signOut falló; las cookies sb-* se limpian igual",
      error instanceof Error ? error.name : "unknown",
    );
  }

  const response = NextResponse.redirect(new URL("/login", request.url));
  for (const nombre of nombresSb) {
    response.cookies.set(nombre, "", { path: "/", maxAge: 0 });
  }
  response.headers.set("Cache-Control", "no-store");

  if (ancla !== null) {
    try {
      await registrarAuditoriaSesion("LOGOUT", ancla);
    } catch (error) {
      // The session is already closed and the clearing redirect is built: an
      // audit failure here logs loudly but never strands the user in the loop.
      console.error(
        "[sesion-invalida] fila LOGOUT no pudo escribirse; el cierre de sesión queda",
        error instanceof Error ? error.name : "unknown",
      );
    }
  }

  return response;
}
