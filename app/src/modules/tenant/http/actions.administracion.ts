/**
 * Tenant Server Actions — the ADMINISTRACIÓN screen's read-only backend
 * (screens plan Step 7, S3/S4). Thin adapters only (AGENTS.md): parse the
 * payload, resolve the tenant context from the Supabase session, and inside the
 * ONE `withTenantTransaction` check the named role group on the SERVER, then
 * delegate. Zero business logic, zero Prisma here.
 *
 * Everything here is READ-ONLY: the role/estado writes live in
 * `actions.usuarios.ts` (Step 7b). The Usuarios read also carries each row's
 * `version`/role ids and the active ROL catalog, which the write dialogs need.
 *
 * Authorization is the server-side role-group check, never the UI: hiding a
 * button is not security, so each action re-checks even though the screen will
 * also probe `obtenerPermisosAdministracionAction`.
 */

"use server";

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { listarUsuarios } from "../application/listar-usuarios";
import { consultarRolesCatalogo } from "../application/consultar-roles-catalogo";
import { consultarConfiguracion } from "../application/consultar-configuracion";
import { listarSucursalesDeEmpresa } from "../application/listarSucursalesDeEmpresa";
import { listarSucursalesAdministracion } from "../application/listarSucursalesAdministracion";
import { tieneRolPermitidoEnTx } from "../infrastructure/usuario-repository";
import { TEN_OPS_NO_AUTORIZADO, messageFor } from "../domain/errors";
import {
  SESION_INVALIDA,
  VALIDATION_ERROR,
  mensajeTransporte,
  zListarUsuariosQuery,
} from "./validations";
import {
  ROLES_GESTION_SUCURSALES,
  ROLES_VER_ADMINISTRACION,
  error,
  ok,
  resolverCtx,
  resolverCtxHeader,
  type ActionResult,
  type ConfiguracionAdministracionDto,
  type ListarUsuariosAdministracion,
  type RolCatalogoDto,
  type SucursalAdministracionDto,
  type SucursalGestionDto,
} from "./shared";

const NO_AUTORIZADO_MESSAGE = messageFor(TEN_OPS_NO_AUTORIZADO);

/**
 * One page of the session branch's users (S4). The branch scope is the existing
 * `usuario_select` RLS policy's job (S5) — nothing here widens it. Each row
 * carries the session empresa's display name from the header seam, because the
 * screen shows "Empresa/Sucursal" and the user row only stores ids.
 */
export async function listarUsuariosAction(
  query: unknown,
): Promise<ActionResult<ListarUsuariosAdministracion>> {
  const parsed = zListarUsuariosQuery.safeParse(query ?? {});
  if (!parsed.success) {
    return error(VALIDATION_ERROR, mensajeTransporte(VALIDATION_ERROR));
  }

  const ctx = await resolverCtxHeader();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_VER_ADMINISTRACION,
    );
    if (!permitido) return error(TEN_OPS_NO_AUTORIZADO, NO_AUTORIZADO_MESSAGE);

    const [result, catalogo] = await Promise.all([
      listarUsuarios(tx, ctx, parsed.data),
      consultarRolesCatalogo(tx),
    ]);
    return ok({
      items: result.data.items.map((usuario) => ({
        id: usuario.id,
        nombreUsuario: usuario.nombreUsuario,
        nombre: usuario.nombre,
        activo: usuario.activo,
        version: usuario.version,
        sucursalNombre: usuario.sucursalNombre,
        sucursalId: usuario.sucursalId,
        esDeOtraSucursal: usuario.sucursalId !== ctx.sucursalId,
        empresaNombre: ctx.empresaNombre,
        roles: usuario.roles,
        rolIds: usuario.rolIds,
      })),
      total: result.data.total,
      page: result.data.page,
      pageSize: result.data.pageSize,
      rolesCatalogo: catalogo.data,
    });
  }, { suscripcion: "omitir" });
}

/**
 * The caller-empresa's active branches, from the EXISTING tenant use case
 * (`listarSucursalesDeEmpresa`, admin-only gate inside): this action adds no
 * second authorization authority, it just exposes the same contract over HTTP.
 * The contract returns active branches only, so there is no per-branch "estado"
 * field to expose — the screen renders them as active.
 */
export async function listarSucursalesDeEmpresaAction(): Promise<
  ActionResult<readonly SucursalAdministracionDto[]>
> {
  const ctx = await resolverCtx();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_SUCURSALES,
    );
    if (!permitido) return error(TEN_OPS_NO_AUTORIZADO, NO_AUTORIZADO_MESSAGE);

    const result = await listarSucursalesDeEmpresa(ctx, tx);
    if (!result.ok) return error(result.code, result.message);
    return ok(
      result.sucursales.map((sucursal) => ({
        id: sucursal.id,
        nombre: sucursal.nombre,
        direccion: sucursal.direccion,
        telefono: sucursal.telefono,
        version: sucursal.version,
      })),
    );
  }, { suscripcion: "omitir" });
}

/**
 * ALL the caller-empresa's branches, active AND inactive, for the Sucursales tab
 * (activate/deactivate slice S7). A sibling of `listarSucursalesDeEmpresaAction`,
 * which stays ACTIVE-ONLY (the move dialog's source): admin-only gate inside the
 * use case, scope from the session only.
 */
export async function listarSucursalesAdministracionAction(): Promise<
  ActionResult<readonly SucursalGestionDto[]>
> {
  const ctx = await resolverCtx();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_GESTION_SUCURSALES,
    );
    if (!permitido) return error(TEN_OPS_NO_AUTORIZADO, NO_AUTORIZADO_MESSAGE);

    const result = await listarSucursalesAdministracion(ctx, tx);
    if (!result.ok) return error(result.code, result.message);
    return ok(
      result.sucursales.map((sucursal) => ({
        id: sucursal.id,
        nombre: sucursal.nombre,
        direccion: sucursal.direccion,
        telefono: sucursal.telefono,
        activa: sucursal.activa,
        version: sucursal.version,
      })),
    );
  }, { suscripcion: "omitir" });
}

/**
 * The active role catalog for the read-only Roles tab (board 08, S3). Same gate
 * as every other Administración read: the named group is checked on the SERVER
 * inside the one tenant transaction and nothing is read on denial.
 */
export async function listarRolesAdministracionAction(): Promise<
  ActionResult<readonly RolCatalogoDto[]>
> {
  const ctx = await resolverCtx();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_VER_ADMINISTRACION,
    );
    if (!permitido) return error(TEN_OPS_NO_AUTORIZADO, NO_AUTORIZADO_MESSAGE);

    const catalogo = await consultarRolesCatalogo(tx);
    return ok(catalogo.data.map((rol) => ({ id: rol.id, nombre: rol.nombre })));
  }, { suscripcion: "omitir" });
}

/**
 * Whether the caller may see the Administración directory, answered from the
 * named view group so the screen never names a role. It is only a UI question
 * (show the tabs or the access message); every read action re-checks on the
 * server. Deny-by-default: any failure to prove the role answers `false`, and a
 * missing session is a transport error (the page redirects to /login).
 */
export async function obtenerPermisosAdministracionAction(): Promise<
  ActionResult<{ puedeVer: boolean }>
> {
  const ctx = await resolverCtx();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const puedeVer = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_VER_ADMINISTRACION,
    );
    return ok({ puedeVer });
  }, { suscripcion: "omitir" });
}

/** The read-only Configuración parameters (S2c), from the existing readers. */
export async function consultarConfiguracionAction(): Promise<
  ActionResult<ConfiguracionAdministracionDto>
> {
  const ctx = await resolverCtx();
  if (ctx === null) {
    return error(SESION_INVALIDA, mensajeTransporte(SESION_INVALIDA));
  }

  return withTenantTransaction(ctx, async (tx) => {
    const permitido = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_VER_ADMINISTRACION,
    );
    if (!permitido) return error(TEN_OPS_NO_AUTORIZADO, NO_AUTORIZADO_MESSAGE);

    const result = await consultarConfiguracion(tx, ctx.empresaId);
    return ok(result.data);
  }, { suscripcion: "omitir" });
}
