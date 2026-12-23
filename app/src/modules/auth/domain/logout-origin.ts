/**
 * D15 (S14, hardening slice C4) — pure origin gate for the logout action.
 *
 * The logout Server Action closed the session without ever checking WHERE the
 * request came from (2026-12-13 audit, S14). This helper is the single decision
 * the action applies BEFORE touching anything: compare the host of the request's
 * `Origin` header (fallback `Referer`) against the request host.
 *
 * The rules deliberately mirror Next's own built-in Server Action cross-origin
 * check (`next/dist/server/app-render/action-handler.js`, the `isCrossOrigin`
 * branch):
 *   - BOTH headers absent → ALLOWED. Next treats `!originHost` as same-origin
 *     (a header-less POST cannot be a browser-driven CSRF: no modern browser
 *     omits `Origin` on a same-site form POST to a cross origin).
 *   - Literal `Origin: null` → REJECTED. Next compares the string "null" to the
 *     host and aborts; an opaque-origin client (sandboxed iframe, some custom
 *     clients) must not reach the state-changing path either.
 *   - Any other present value must carry the SAME host as the request, else it
 *     is a cross-origin guess and is rejected.
 *   - Unparseable origin or a missing request host cannot be proven same-origin:
 *     fail closed (AGENTS.md "no guessing"; the rejection costs nothing — the
 *     honest same-origin POST always carries both).
 *
 * Pure module: no Next, no headers API — the http layer reads them.
 */

export type CabecerasOrigenLogout = {
  readonly origin: string | null;
  readonly referer: string | null;
  readonly host: string | null;
};

/** Host (hostname + non-default port, lowercased) of an Origin/Referer value. */
function hostDe(cabecera: string): string | null {
  try {
    return new URL(cabecera).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * `true` = the logout may proceed; `false` = cross-origin (or unverifiable):
 * the caller must perform NO state change.
 */
export function origenPermiteLogout(input: CabecerasOrigenLogout): boolean {
  const origen = input.origin?.trim() ?? "";
  const referer = input.referer?.trim() ?? "";
  const cabecera = origen !== "" ? origen : referer;

  // Both absent (or blank) → allowed, exactly like Next's `!originHost` branch.
  if (cabecera === "") return true;

  // Literal opaque origin → rejected.
  if (cabecera.toLowerCase() === "null") return false;

  const originHost = hostDe(cabecera);
  if (originHost === null) return false;

  const host = input.host?.trim().toLowerCase() ?? "";
  if (host === "") return false;

  return originHost === host;
}
