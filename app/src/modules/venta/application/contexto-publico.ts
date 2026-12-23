/**
 * Public (login-less) tenant context for the signed invoice link
 * (factura-pdf-qr S5/S13e).
 *
 * The ids come from a MAC-verified URL segment, never from a session. The context
 * impersonates nobody: `usuarioId` is a sentinel that matches no USUARIO row, and
 * `esAdmin` is false with no roles (deny-by-default in every derived gate).
 *
 * Sentinel evidence (T4): the only RLS policy keyed on `app.current_usuario_id` is
 * PREFERENCIA_USUARIO, which reads `COALESCE(NULLIF(current_setting(...), ''), '0')::int
 * = "usuarioId"`. Ids are autoincrement (>= 1), so 0 matches no row — exactly the
 * policies' own "unset" default. The public read performs no write, so no FK or audit
 * row needs a real user.
 */

import type { TenantCtx } from "@/modules/tenant/domain/tenant";

export const USUARIO_PUBLICO_SENTINELA = 0;

export function crearContextoPublico(empresaId: number, sucursalId: number): TenantCtx {
  return {
    empresaId,
    sucursalId,
    usuarioId: USUARIO_PUBLICO_SENTINELA,
    esAdmin: false,
  };
}
