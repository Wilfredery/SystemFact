/**
 * Ajustes infrastructure — Prisma reads/writes for PREFERENCIA_USUARIO (S2)
 * and PERSONALIZACION_EMPRESA (S3). All functions run INSIDE the caller's
 * withTenantTransaction (RLS GUCs pinned); explicit selects everywhere.
 *
 * RLS notes (migration 20261215230000_ajustes_preferencias):
 *  - PREFERENCIA_USUARIO is self-only (app.current_usuario_id), no admin branch.
 *  - PERSONALIZACION_EMPRESA is tenant-readable and admin-only writable, and
 *    has NO DELETE policy / no DELETE grant. "Restaurar valor predeterminado"
 *    therefore resets the row to the ratified defaults with an optimistic-lock
 *    UPDATE instead of deleting it (deleting would be denied by RLS).
 */

import { Prisma } from "@/generated/prisma/client";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { TEMA_POR_DEFECTO, normalizarTema, type Tema } from "../domain/tema";
import {
  ACENTO_FG_PREDETERMINADO_HEX,
  ACENTO_PREDETERMINADO_HEX,
} from "../domain/variables-css";

export interface PersonalizacionEmpresaFila {
  readonly empresaId: number;
  readonly accentHex: string;
  readonly accentFgHex: string;
  readonly accentOscuroHex: string | null;
  readonly zonaHeaderHex: string | null;
  readonly zonaBodyHex: string | null;
  readonly zonaSidebarHex: string | null;
  readonly zonaHeaderHexOscuro: string | null;
  readonly zonaBodyHexOscuro: string | null;
  readonly zonaSidebarHexOscuro: string | null;
  readonly version: number;
}

export interface DatosPersonalizacionEmpresa {
  readonly accentHex: string;
  readonly accentFgHex: string;
  readonly accentOscuroHex: string | null;
  readonly zonaHeaderHex: string | null;
  readonly zonaBodyHex: string | null;
  readonly zonaSidebarHex: string | null;
  readonly zonaHeaderHexOscuro: string | null;
  readonly zonaBodyHexOscuro: string | null;
  readonly zonaSidebarHexOscuro: string | null;
}

export type ResultadoGuardadoPersonalizacion =
  | { readonly ok: true; readonly version: number }
  | { readonly ok: false; readonly conflicto: true };

export type ResultadoRestauradoPersonalizacion =
  | { readonly ok: true; readonly version: number | null }
  | { readonly ok: false; readonly conflicto: true };

const SELECT_PERSONALIZACION = {
  empresaId: true,
  accentHex: true,
  accentFgHex: true,
  accentOscuroHex: true,
  zonaHeaderHex: true,
  zonaBodyHex: true,
  zonaSidebarHex: true,
  zonaHeaderHexOscuro: true,
  zonaBodyHexOscuro: true,
  zonaSidebarHexOscuro: true,
  version: true,
} as const;

/** The caller's own stored theme; an absent/invalid row falls back to CLARO. */
export async function leerTemaUsuarioEnTx(
  tx: PrismaTx,
  usuarioId: number,
): Promise<Tema> {
  const fila = await tx.preferenciaUsuario.findUnique({
    where: { usuarioId },
    select: { tema: true },
  });
  return normalizarTema(fila?.tema) ?? TEMA_POR_DEFECTO;
}

/** Idempotent upsert of the caller's own theme preference (self-only RLS). */
export async function guardarTemaUsuarioEnTx(
  tx: PrismaTx,
  usuarioId: number,
  tema: Tema,
): Promise<void> {
  await tx.preferenciaUsuario.upsert({
    where: { usuarioId },
    create: { usuarioId, tema },
    update: { tema, actualizadoEn: new Date() },
    select: { usuarioId: true },
  });
}

/** Username + role names for the Ajustes screen (never the synthetic email). */
export async function leerPerfilUsuarioEnTx(
  tx: PrismaTx,
  usuarioId: number,
  empresaId: number,
): Promise<{ readonly nombreUsuario: string; readonly roles: readonly string[] } | null> {
  const fila = await tx.usuario.findUnique({
    where: { id: usuarioId, empresaId },
    select: {
      nombreUsuario: true,
      roles: { select: { rol: { select: { nombre: true } } } },
    },
  });
  if (fila === null) return null;
  return {
    nombreUsuario: fila.nombreUsuario,
    roles: fila.roles.map((r) => r.rol.nombre),
  };
}

export async function leerPersonalizacionEmpresaEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<PersonalizacionEmpresaFila | null> {
  return tx.personalizacionEmpresa.findUnique({
    where: { empresaId },
    select: SELECT_PERSONALIZACION,
  });
}

/**
 * Optimistic-lock save (repo pattern: UPDATE ... WHERE version = expected).
 * `versionEsperada` is the client-submitted version (null on first insert).
 * Zero matched rows or a P2002 insert race means a concurrent writer won:
 * typed conflict, never a silent overwrite.
 */
export async function guardarPersonalizacionEmpresaEnTx(
  tx: PrismaTx,
  empresaId: number,
  datos: DatosPersonalizacionEmpresa,
  versionEsperada: number | null,
): Promise<ResultadoGuardadoPersonalizacion> {
  const existente = await tx.personalizacionEmpresa.findUnique({
    where: { empresaId },
    select: { version: true },
  });

  if (existente === null) {
    if (versionEsperada !== null) return { ok: false, conflicto: true };
    try {
      await tx.personalizacionEmpresa.create({
        data: { empresaId, ...datos, version: 1 },
        select: { version: true },
      });
      return { ok: true, version: 1 };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return { ok: false, conflicto: true };
      }
      throw error;
    }
  }

  // A null expected version with an existing row means the client state is
  // stale (another admin created the row after the page load): conflict and
  // let the client reload + resend the version — NEVER a silent overwrite
  // (the same asymmetry the row-absent branch enforces above).
  if (versionEsperada === null || existente.version !== versionEsperada) {
    return { ok: false, conflicto: true };
  }

  const resultado = await tx.personalizacionEmpresa.updateMany({
    where: { empresaId, version: existente.version },
    data: { ...datos, version: { increment: 1 } },
  });
  if (resultado.count === 0) return { ok: false, conflicto: true };
  return { ok: true, version: existente.version + 1 };
}

/**
 * Restaura the ratified defaults (accent #2E7D32 / fg #FFFFFF, no derived dark
 * accent so the ratified dark #66BB6A applies, all zone overrides null).
 * No row -> idempotent success. A row is UPDATED, never deleted (RLS grants
 * INSERT/UPDATE only and has no DELETE policy).
 */
export async function restaurarPersonalizacionEmpresaEnTx(
  tx: PrismaTx,
  empresaId: number,
): Promise<ResultadoRestauradoPersonalizacion> {
  const existente = await tx.personalizacionEmpresa.findUnique({
    where: { empresaId },
    select: { version: true },
  });
  if (existente === null) return { ok: true, version: null };

  const resultado = await tx.personalizacionEmpresa.updateMany({
    where: { empresaId, version: existente.version },
    data: {
      accentHex: ACENTO_PREDETERMINADO_HEX,
      accentFgHex: ACENTO_FG_PREDETERMINADO_HEX,
      accentOscuroHex: null,
      zonaHeaderHex: null,
      zonaBodyHex: null,
      zonaSidebarHex: null,
      zonaHeaderHexOscuro: null,
      zonaBodyHexOscuro: null,
      zonaSidebarHexOscuro: null,
      version: { increment: 1 },
    },
  });
  if (resultado.count === 0) return { ok: false, conflicto: true };
  return { ok: true, version: existente.version + 1 };
}
