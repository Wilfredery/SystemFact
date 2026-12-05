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
    version: "1.0",
    vigenteDesde: "2026-11-22",
  },
  terminos: {
    path: "/terminos",
    version: "1.0",
    vigenteDesde: "2026-11-22",
  },
} as const;

export type LegalDocumentKey = keyof typeof LEGAL_DOCUMENTS;

/**
 * Who publishes the app. Legal name and contact email are required: a privacy notice with no
 * controller name and no address to send rights requests to is worse than none, and a test
 * fails while either still holds a placeholder. `rnc` and `direccion` stay `null` until the
 * business charges for the service (the checklist asks for tax id and physical address then);
 * set them as soon as they exist, and the pages show them automatically.
 */
export interface LegalEntity {
  readonly nombreLegal: string;
  readonly correoContacto: string;
  readonly rnc: string | null;
  readonly direccion: string | null;
}

export const LEGAL_ENTITY: LegalEntity = {
  nombreLegal: "NAMEUSERHERE",
  correoContacto: "ADDRESSUSER@EMAIL.COM",
  rnc: null,
  direccion: null,
};

/** "Nombre (RNC/cédula X), con domicilio en Y": only the parts that are set. */
export function describirTitular(entidad: LegalEntity): string {
  const datos: string[] = [];
  if (entidad.rnc) datos.push(`RNC/cédula ${entidad.rnc}`);
  const base = datos.length
    ? `${entidad.nombreLegal} (${datos.join(", ")})`
    : entidad.nombreLegal;
  return entidad.direccion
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
