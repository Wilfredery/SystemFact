/**
 * Legal documents published by the app (privacy notice and terms of service).
 *
 * Pure domain: no Next.js, React, Prisma or Supabase. Each document has ONE version and ONE
 * effective date, so a later change can ask users to accept the new version and log which
 * version they accepted (docs: odd/tasks/legal-compliance-pages.md S3).
 *
 * Bump `version` and `vigenteDesde` together with the page text whenever the wording changes
 * in substance.
 */

export const LEGAL_DOCUMENTS = {
  privacidad: {
    path: "/privacidad",
    version: "1.4",
    vigenteDesde: "2026-12-11",
  },
  terminos: {
    path: "/terminos",
    version: "1.4",
    vigenteDesde: "2026-12-11",
  },
} as const;

export type LegalDocumentKey = keyof typeof LEGAL_DOCUMENTS;

/**
 * Who publishes the app. Legal name and contact email are required: a privacy notice with no
 * controller identity and no address to send rights requests to is worse than none, and the deploy
 * guard fails while either still holds a placeholder. `rnc` and `direccion` stay optional (`null`):
 * owner decision 2026-12-10 (the boss has no RNC and declines to give the cedula), the pages show
 * them only when set. An RNC becomes mandatory again before the first charge (NCF for the service
 * needs one).
 */
export interface LegalEntity {
  readonly nombreLegal: string;
  readonly correoContacto: string;
  readonly rnc: string | null;
  readonly direccion: string | null;
}

export const LEGAL_ENTITY: LegalEntity = {
  nombreLegal: "ShineTechData",
  correoContacto: "contact@shinetechdata.com",
  rnc: null,
  direccion: null,
};

/** Known stand-ins: the legacy [PENDIENTE] marker and the values the owner chose for now. */
const PLACEHOLDER = /PENDIENTE|NAMEUSERHERE|ADDRESSUSER|RNCCEDULAHERE/i;

/**
 * Identity fields that are still empty or hold a placeholder (empty list = ready to sell).
 * `rnc` and `direccion` are only checked when they are set (both optional, owner 2026-12-10).
 */
export function camposIdentidadPendientes(entidad: LegalEntity): readonly string[] {
  const pendiente = (valor: string) => valor.trim() === "" || PLACEHOLDER.test(valor);
  const pendientes: string[] = [];
  if (pendiente(entidad.nombreLegal)) pendientes.push("nombreLegal");
  if (pendiente(entidad.correoContacto)) pendientes.push("correoContacto");
  if (entidad.rnc !== null && pendiente(entidad.rnc)) pendientes.push("rnc");
  if (entidad.direccion !== null && pendiente(entidad.direccion)) pendientes.push("direccion");
  return pendientes;
}

/** "Nombre (RNC/cédula X), con domicilio en Y": the RNC/cédula and the address only when set. */
export function describirTitular(entidad: LegalEntity): string {
  const base =
    entidad.rnc !== null
      ? `${entidad.nombreLegal} (RNC/cédula ${entidad.rnc})`
      : entidad.nombreLegal;
  return entidad.direccion !== null
    ? `${base}, con domicilio en ${entidad.direccion}`
    : base;
}

/** Paths readable by anyone, with or without a session (never redirected by the auth gate). */
export const LEGAL_PATHS: readonly string[] = Object.values(LEGAL_DOCUMENTS).map(
  (documento) => documento.path,
);

/** Exact match or a sub-path, same rule the auth gate uses for `/login`. */
export function isLegalPath(pathname: string): boolean {
  return LEGAL_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}
