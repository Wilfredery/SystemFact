/**
 * Ajustes use cases — S2 (per-user theme) and S3 (per-empresa brand color).
 *
 * Pure business rules (the WCAG arithmetic lives in domain/personalizacion.ts)
 * composed with the infrastructure reads/writes, all inside the caller's
 * withTenantTransaction. No Next.js/React imports; typed results, never a
 * thrown business outcome.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  ERROR_CONTRASTE_INSUFICIENTE,
  ERROR_HEX_INVALIDO,
  derivarAcentoOscuro,
  derivarZonaOscura,
  validarParAcento,
  validarZonaClara,
  type ErrorPersonalizacion,
  type Zona,
} from "../domain/personalizacion";
import {
  AJUSTES_CONFLICTO_VERSION,
  AJUSTES_CONTRASTE_INSUFICIENTE,
  AJUSTES_HEX_INVALIDO,
  AJUSTES_SESION_INVALIDA,
  messageFor,
  type ResultadoAjustes,
} from "../domain/errores";
import type { Tema } from "../domain/tema";
import {
  guardarPersonalizacionEmpresaEnTx,
  guardarTemaUsuarioEnTx,
  leerPersonalizacionEmpresaEnTx,
  leerPerfilUsuarioEnTx,
  leerTemaUsuarioEnTx,
  restaurarPersonalizacionEmpresaEnTx,
  type DatosPersonalizacionEmpresa,
  type PersonalizacionEmpresaFila,
} from "../infrastructure/preferencias";

export interface PersonalizacionEmpresaDto extends DatosPersonalizacionEmpresa {
  readonly version: number;
}

export interface GuardarColorEmpresaEntrada {
  readonly accentHex: string;
  readonly zonaHeaderHex: string | null;
  readonly zonaBodyHex: string | null;
  readonly zonaSidebarHex: string | null;
  readonly version: number | null;
}

export interface ResultadoColorEmpresa {
  readonly personalizacion: PersonalizacionEmpresaDto;
  /** True when the pure domain minimally shifted the accent out of a dead band. */
  readonly ajustado: boolean;
}

export interface UsuarioAjustesDto {
  readonly nombreUsuario: string;
  readonly rol: string;
  readonly esAdmin: boolean;
}

export interface AjustesLectura {
  readonly usuario: UsuarioAjustesDto;
  readonly tema: Tema;
  readonly personalizacion: PersonalizacionEmpresaDto | null;
}

function errorDominio(error: ErrorPersonalizacion): ResultadoAjustes<never> {
  const codigo =
    error.codigo === ERROR_HEX_INVALIDO
      ? AJUSTES_HEX_INVALIDO
      : error.codigo === ERROR_CONTRASTE_INSUFICIENTE
        ? AJUSTES_CONTRASTE_INSUFICIENTE
        : AJUSTES_HEX_INVALIDO;
  return { ok: false, codigo, mensaje: error.mensaje };
}

function normalizarZona(valor: string | null): string | null {
  if (valor === null) return null;
  const limpio = valor.trim();
  return limpio === "" ? null : limpio;
}

function validarZonaConDerivado(
  valor: string | null,
  zona: Zona,
): ResultadoAjustes<{ hex: string | null; hexOscuro: string | null }> {
  const normalizado = normalizarZona(valor);
  if (normalizado === null) return { ok: true, valor: { hex: null, hexOscuro: null } };

  const clara = validarZonaClara(normalizado, zona);
  if (!clara.ok) return errorDominio(clara.error);

  const oscura = derivarZonaOscura(clara.valor.hex, zona);
  if (!oscura.ok) return errorDominio(oscura.error);

  return { ok: true, valor: { hex: clara.valor.hex, hexOscuro: oscura.valor.hex } };
}

function aDto(fila: PersonalizacionEmpresaFila): PersonalizacionEmpresaDto {
  return {
    accentHex: fila.accentHex,
    accentFgHex: fila.accentFgHex,
    accentOscuroHex: fila.accentOscuroHex,
    zonaHeaderHex: fila.zonaHeaderHex,
    zonaBodyHex: fila.zonaBodyHex,
    zonaSidebarHex: fila.zonaSidebarHex,
    zonaHeaderHexOscuro: fila.zonaHeaderHexOscuro,
    zonaBodyHexOscuro: fila.zonaBodyHexOscuro,
    zonaSidebarHexOscuro: fila.zonaSidebarHexOscuro,
    version: fila.version,
  };
}

function rolPrincipal(roles: readonly string[], esAdmin: boolean): string {
  if (esAdmin && roles.includes("Administrador")) return "Administrador";
  if (roles.includes("Operador")) return "Operador";
  if (roles.includes("Despachador")) return "Despachador";
  return roles.join(", ");
}

export async function guardarTemaUsuario(
  tx: PrismaTx,
  ctx: TenantCtx,
  tema: Tema,
): Promise<ResultadoAjustes<{ tema: Tema }>> {
  await guardarTemaUsuarioEnTx(tx, ctx.usuarioId, tema);
  return { ok: true, valor: { tema } };
}

export async function guardarColorEmpresa(
  tx: PrismaTx,
  ctx: TenantCtx,
  entrada: GuardarColorEmpresaEntrada,
): Promise<ResultadoAjustes<ResultadoColorEmpresa>> {
  const par = validarParAcento(entrada.accentHex, "CLARO");
  if (!par.ok) return errorDominio(par.error);

  const oscuro = derivarAcentoOscuro(par.valor.accentHex);
  if (!oscuro.ok) return errorDominio(oscuro.error);

  const cabecera = validarZonaConDerivado(entrada.zonaHeaderHex, "cabecera");
  if (!cabecera.ok) return cabecera;
  const cuerpo = validarZonaConDerivado(entrada.zonaBodyHex, "cuerpo");
  if (!cuerpo.ok) return cuerpo;
  const sidebar = validarZonaConDerivado(entrada.zonaSidebarHex, "sidebar");
  if (!sidebar.ok) return sidebar;

  const datos: DatosPersonalizacionEmpresa = {
    accentHex: par.valor.accentHex,
    accentFgHex: par.valor.accentFgHex,
    accentOscuroHex: oscuro.valor.hex,
    zonaHeaderHex: cabecera.valor.hex,
    zonaBodyHex: cuerpo.valor.hex,
    zonaSidebarHex: sidebar.valor.hex,
    zonaHeaderHexOscuro: cabecera.valor.hexOscuro,
    zonaBodyHexOscuro: cuerpo.valor.hexOscuro,
    zonaSidebarHexOscuro: sidebar.valor.hexOscuro,
  };

  const guardado = await guardarPersonalizacionEmpresaEnTx(
    tx,
    ctx.empresaId,
    datos,
    entrada.version,
  );
  if (!guardado.ok) {
    return {
      ok: false,
      codigo: AJUSTES_CONFLICTO_VERSION,
      mensaje: messageFor(AJUSTES_CONFLICTO_VERSION),
    };
  }

  return {
    ok: true,
    valor: {
      personalizacion: { ...datos, version: guardado.version },
      ajustado: par.valor.ajustado,
    },
  };
}

export async function restaurarColorEmpresa(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<ResultadoAjustes<{ restaurado: true; version: number | null }>> {
  const restaurado = await restaurarPersonalizacionEmpresaEnTx(tx, ctx.empresaId);
  if (!restaurado.ok) {
    return {
      ok: false,
      codigo: AJUSTES_CONFLICTO_VERSION,
      mensaje: messageFor(AJUSTES_CONFLICTO_VERSION),
    };
  }
  return {
    ok: true,
    valor: { restaurado: true, version: restaurado.version },
  };
}

export async function leerAjustes(
  tx: PrismaTx,
  ctx: TenantCtx,
): Promise<ResultadoAjustes<AjustesLectura>> {
  const perfil = await leerPerfilUsuarioEnTx(tx, ctx.usuarioId, ctx.empresaId);
  if (perfil === null) {
    return {
      ok: false,
      codigo: AJUSTES_SESION_INVALIDA,
      mensaje: messageFor(AJUSTES_SESION_INVALIDA),
    };
  }
  const tema = await leerTemaUsuarioEnTx(tx, ctx.usuarioId);
  // Non-admins never receive the company personalization (server branch).
  const fila = ctx.esAdmin
    ? await leerPersonalizacionEmpresaEnTx(tx, ctx.empresaId)
    : null;

  return {
    ok: true,
    valor: {
      usuario: {
        nombreUsuario: perfil.nombreUsuario,
        rol: rolPrincipal(perfil.roles, ctx.esAdmin),
        esAdmin: ctx.esAdmin,
      },
      tema,
      personalizacion: fila === null ? null : aDto(fila),
    },
  };
}

/** Layout/service read for the server-injected brand-color CSS (no role gate: tenant read). */
export async function leerPersonalizacionParaLayout(
  tx: PrismaTx,
  empresaId: number,
): Promise<PersonalizacionEmpresaFila | null> {
  return leerPersonalizacionEmpresaEnTx(tx, empresaId);
}
