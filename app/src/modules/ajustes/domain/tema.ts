/**
 * Ajustes S2 — per-user theme preference (CLARO | OSCURO) and the
 * server-pre-paint contract (odd/tasks/ui-identity-arc.md S2, Log L9).
 *
 * Pure TypeScript (ADR-013): no Next.js/React/Prisma imports.
 *
 * Pre-paint design decision (brief UNIT 2): the ROOT layout owns `<html>` but
 * cannot resolve the tenant session, so the theme reaches first paint through
 * the small `sf-tema` cookie set by the theme Server Action (alongside the
 * durable PREFERENCIA_USUARIO row). The root layout reads ONLY the cookie (no
 * extra DB hop on every request); the DB row stays the durable copy. The login
 * action seeds the cookie from the persisted row (PR-C, S2 follow-up closed):
 * a saved theme applies on any device from the first login, before any save.
 * A user with no preference row yet gets no cookie — the browser's
 * prefers-color-scheme stays in charge until the first explicit save.
 *
 * TOKENS_CLAROS mirrors the ratified `:root` light registry in globals.css
 * (locked byte-equal by tema.spec.ts): an explicit CLARO choice must win over
 * the browser's `prefers-color-scheme: dark` media block, and globals.css is
 * not part of this PR's edit surface. The values are the SAME ratified tokens,
 * never a new palette.
 */

export const TEMAS = ["CLARO", "OSCURO"] as const;
export type Tema = (typeof TEMAS)[number];

export const TEMA_POR_DEFECTO: Tema = "CLARO";

/** Auth-adjacent, strictly necessary preference cookie (ADR-022): no consent banner. */
export const NOMBRE_COOKIE_TEMA = "sf-tema";

/** Canonical uppercase hex form, keyed by CSS custom property. */
export const TOKENS_CLAROS: Readonly<Record<string, string>> = {
  "--ink": "#2B2B2B",
  "--ink-muted": "#666666",
  "--surface": "#FFFFFF",
  "--surface-muted": "#F2F2F2",
  "--surface-raised": "#E8E8E8",
  "--line": "#E0E0E0",
  "--accent": "#2E7D32",
  "--accent-fg": "#FFFFFF",
  "--warn": "#856404",
  "--warn-bg": "#FFF3CD",
  "--link": "#0066CC",
  "--danger": "#8B0000",
  "--danger-fg": "#FFFFFF",
  "--success-bg": "#E8F5E9",
  "--success-fg": "#1B5E20",
};

export const TOKENS_OSCUROS: Readonly<Record<string, string>> = {
  "--ink": "#E8E8E8",
  "--ink-muted": "#A3A3A3",
  "--surface": "#1A1A1A",
  "--surface-muted": "#242424",
  "--surface-raised": "#2E2E2E",
  "--line": "#3D3D3D",
  "--accent": "#66BB6A",
  "--accent-fg": "#1A1A1A",
  "--warn": "#FFD54F",
  "--warn-bg": "#3A3020",
  "--link": "#7FB8FF",
  "--danger": "#FF6E6E",
  "--danger-fg": "#1A1A1A",
  "--success-bg": "#17331D",
  "--success-fg": "#A5D6A7",
};

/** Accepts only CLARO/OSCURO (trimmed, case-insensitive); null otherwise. */
export function normalizarTema(valor: unknown): Tema | null {
  if (typeof valor !== "string") return null;
  const normalizado = valor.trim().toUpperCase();
  return (TEMAS as readonly string[]).includes(normalizado)
    ? (normalizado as Tema)
    : null;
}

/** Reads the cookie value; an absent or tampered cookie means "no preference". */
export function temaDesdeCookie(valor: string | null | undefined): Tema | null {
  return normalizarTema(valor);
}

function declaraciones(tokens: Readonly<Record<string, string>>): string {
  return Object.entries(tokens)
    .map(([nombre, valor]) => `${nombre}: ${valor};`)
    .join(" ");
}

/**
 * CSS that makes an explicit CLARO preference authoritative over the
 * `prefers-color-scheme: dark` media block. OSCURO needs nothing (the `.dark`
 * class already owns it, and the media block matches it); no preference emits
 * nothing so the browser default stays in charge.
 */
export function construirCssTemaExplicito(tema: Tema | null): string {
  if (tema !== "CLARO") return "";
  return `:root.tema-claro { ${declaraciones(TOKENS_CLAROS)} }`;
}
