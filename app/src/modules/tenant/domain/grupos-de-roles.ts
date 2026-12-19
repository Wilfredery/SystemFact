/**
 * Role groups shared across modules — PURE (no Next/React/Prisma/Supabase imports),
 * so any module's `http/shared.ts` can re-export from here without loading the
 * Supabase client or server env validation (refactor audit B6).
 *
 * The Administrador-only gate is written ONLY here. Server-side authorization
 * still runs inside `withTenantTransaction`; this list is just the allowed set.
 */
export const ROLES_ADMIN_ONLY = ["Administrador"];
