/**
 * Role-based authorization lookup — the ONE implementation (refactor audit B5).
 *
 * Eight repositories used to carry byte-equivalent copies ("centralization
 * deferred — YAGNI"); each now re-exports this function, so every existing import
 * path keeps working. Prisma access stays in infrastructure; only the boolean
 * crosses back into `http/`. Scoped to the tenant: `id` and `empresaId` must both
 * match, and an unknown user denies (deny-by-default).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";

export async function tieneRolPermitidoEnTx(
  tx: PrismaTx,
  usuarioId: number,
  empresaId: number,
  rolesPermitidos: readonly string[],
): Promise<boolean> {
  const usuario = await tx.usuario.findUnique({
    where: { id: usuarioId, empresaId },
    select: { roles: { select: { rol: { select: { nombre: true } } } } },
  });
  if (usuario === null) return false;
  return usuario.roles.some((r) => rolesPermitidos.includes(r.rol.nombre));
}
