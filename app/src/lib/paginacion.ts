/**
 * Shared pagination guards (audit PR-7 S6).
 *
 * A list page number that grows without a ceiling turns into an arbitrarily
 * deep `OFFSET` scan against Postgres. Every list transport schema of the
 * touched modules caps `page` at PAGINA_MAXIMA; the page SIZE cap stays with
 * each list's own rules (default 25, max 100).
 */
export const PAGINA_MAXIMA = 1_000;
