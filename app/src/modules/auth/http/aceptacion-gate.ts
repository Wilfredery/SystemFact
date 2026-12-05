import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { aceptacionLegalPendiente } from "../application/aceptacion-legal";
import {
  DESTINO_POR_DEFECTO,
  decidirGateAceptacion,
  type DocumentoAceptable,
} from "../domain/aceptacion-legal";
import { AUTH_ACEPTACION_NO_DISPONIBLE, messageFor, type AuthErrorCode } from "../domain/errors";

// NOT a Server Action file on purpose: this takes a TenantCtx from trusted server code (the
// layout); exposing it as an action would let a client send a forged context.

/**
 * Reads the pending documents for the signed-in user. Adapter for the authenticated layout:
 * a failure (table missing, database down) is LOGGED and returned as a typed error so the
 * layout can show it; it is never swallowed into "nothing pending".
 */
export async function leerAceptacionPendiente(
  ctx: TenantCtx,
): Promise<
  | { readonly ok: true; readonly pendientes: readonly DocumentoAceptable[] }
  | { readonly ok: false; readonly code: AuthErrorCode; readonly message: string }
> {
  try {
    const resultado = await withTenantTransaction(ctx, (tx) => aceptacionLegalPendiente(tx, ctx));
    if (!resultado.ok) return { ok: false, code: resultado.code, message: resultado.message };
    return { ok: true, pendientes: resultado.data.pendientes };
  } catch (error) {
    console.error(
      "[aceptacion-legal] could not read pending acceptances",
      error instanceof Error ? error.name : "unknown",
    );
    return {
      ok: false,
      code: AUTH_ACEPTACION_NO_DISPONIBLE,
      message: messageFor(AUTH_ACEPTACION_NO_DISPONIBLE),
    };
  }
}

/**
 * Server-side gate decision for the `(app)` layout: the URL to redirect to, or `null` to render.
 * `rutaHeader` is the proxy-set request header (it strips any client value). A missing or
 * malformed value is not trusted and yields `null`; the client `AceptacionGate` still covers
 * soft navigations, where Next does not re-render the layout.
 */
export function decidirRedireccionServidor(
  rutaHeader: string | null,
  pendientes: readonly DocumentoAceptable[],
): string | null {
  if (rutaHeader === null || !rutaHeader.startsWith("/") || rutaHeader.startsWith("//")) {
    return null;
  }
  const corte = rutaHeader.indexOf("?");
  const pathname = corte === -1 ? rutaHeader : rutaHeader.slice(0, corte);
  // The `(app)` layout never renders for the login page itself; it only sees /login as the RESPONSE
  // of the login Server Action. Letting that through would send the first protected page to a user
  // who owes documents (only the client gate would catch them afterwards). The real destination is
  // unknown there, so gate on the default one.
  if (pathname === "/login" || pathname.startsWith("/login/")) {
    return decidirGateAceptacion({ pathname: DESTINO_POR_DEFECTO, pendientes });
  }
  return decidirGateAceptacion({
    pathname,
    search: corte === -1 ? "" : rutaHeader.slice(corte),
    pendientes,
  });
}
