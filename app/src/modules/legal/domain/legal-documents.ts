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
 * Who publishes the app. The owner MUST replace every value before the first deploy that
 * shows these pages: a legal notice with a placeholder identity is worse than none.
 * Kept as one constant so the replacement is one reviewed edit.
 */
export const LEGAL_ENTITY = {
  nombreLegal: "[PENDIENTE: nombre legal del titular]",
  rnc: "[PENDIENTE: RNC o cédula]",
  direccion: "[PENDIENTE: dirección física]",
  correoContacto: "[PENDIENTE: correo de contacto]",
} as const;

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
