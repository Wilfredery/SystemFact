import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import {
  CSP_REPORT_PATH,
  buildContentSecurityPolicy,
  generateNonce,
} from "@/lib/security/csp";
import { createProxyClient } from "@/lib/supabase/proxy";
import { RUTA_SOLICITUD_HEADER } from "@/modules/auth/domain/aceptacion-legal";
import { isLegalPath } from "@/modules/legal/domain/legal-documents";

/**
 * Public routes that do NOT require authentication.
 * Everything else is protected by default.
 */
const PUBLIC_PATHS = ["/login"];

const CSP_HEADER = "Content-Security-Policy";

/** Public signed-link invoice PDF route prefix (see `app/f/[segmento]/route.ts`). */
const PREFIJO_FACTURA_PUBLICA = "/f/";

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

/** Carry the refreshed auth cookies and cache headers onto a redirect response. */
function copiarCabecerasDeSesion(origen: NextResponse, destino: NextResponse): void {
  for (const cookie of origen.headers.getSetCookie()) {
    destino.headers.append("set-cookie", cookie);
  }
  for (const nombre of ["cache-control", "expires", "pragma"]) {
    const valor = origen.headers.get(nombre);
    if (valor !== null) destino.headers.set(nombre, valor);
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Enforcing CSP (docs/22 T1 stage 2): a fresh nonce per request. Next reads
  // the nonce from the CSP header of the REQUEST and stamps its own inline
  // scripts; `x-nonce` is the guide's way to read it in Server Components. The
  // browser BLOCKS what the policy does not allow. Rollback is one word: this
  // constant back to "Content-Security-Policy-Report-Only" (Next reads the
  // nonce from either header).
  const nonce = generateNonce();
  const csp = buildContentSecurityPolicy({
    nonce,
    supabaseUrl: serverEnv.NEXT_PUBLIC_SUPABASE_URL,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set(CSP_HEADER, csp);
  // Terms gate (data-lifecycle S4): hand the request path to the `(app)` layout, which cannot
  // see it. Any client-supplied value is dropped FIRST so it cannot be forged; this is a REQUEST
  // header (never sent to the browser). Next's own `_rsc` cache-busting param is not part of it.
  requestHeaders.delete(RUTA_SOLICITUD_HEADER);
  const rutaSolicitud = new URLSearchParams(request.nextUrl.search);
  rutaSolicitud.delete("_rsc");
  const busqueda = rutaSolicitud.toString();
  requestHeaders.set(
    RUTA_SOLICITUD_HEADER,
    `${pathname}${busqueda === "" ? "" : `?${busqueda}`}`,
  );

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set(CSP_HEADER, csp);

  // The CSP reporting endpoint (S1) bypasses the auth gate in BOTH directions, and it must:
  // violations fire on `/login` (no session) AND on the authenticated pages (session present).
  // A 307 to /login drops the report without a session, and a 307 to /dashboard drops it WITH one,
  // so neither gate branch may see this path. It is safe to exempt because the handler reads no
  // tenant data and writes nothing at all — there is no authorization to enforce (S1). The route
  // itself answers POST only (405 otherwise), so nothing is exposed by letting it through.
  if (pathname === CSP_REPORT_PATH) {
    return response;
  }

  // The legal pages (privacy notice, terms) are readable by everyone: they are neither
  // protected (a visitor must read them before having an account) nor public-only like
  // `/login` (a signed-in user must not be bounced to /dashboard). They show no tenant data
  // and read no session, so they skip the session refresh. The CSP header set above still
  // applies to them.
  if (isLegalPath(pathname)) {
    return response;
  }

  // The public invoice PDF (`/f/<segmento>`, factura-pdf-qr T5) is a login-less bearer link: the
  // route verifies the signed segment itself. It must NEVER start a session refresh here (no
  // Supabase call, no auth cookies set) and must not bounce a visitor to /login or a signed-in
  // user to /dashboard. The nonce CSP set above still applies. Exact prefix `/f/`: `/fx`,
  // `/facturas` and a bare `/f` stay protected.
  if (pathname.startsWith(PREFIJO_FACTURA_PUBLICA)) {
    return response;
  }

  const supabase = createProxyClient(request, response);
  const isPublic = isPublicPath(pathname);

  // Session check split by path (JD-A-001 / JD-B-001, odd/tasks/proxy-getclaims-jd-ledger.md):
  // only a public path (/login) can start a redirect cycle, because it is the only branch
  // that sends an authenticated user AWAY from /login. Keep the server check there (Auth
  // rejects a revoked session and the ssr cookie adapter clears it); protected paths
  // verify the JWT locally with the cached ES256 JWKS, and the server render still
  // resolves identity with getUser() in tenant-runtime/auth-identity.
  let autenticado: boolean;
  if (isPublic) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    autenticado = user !== null;
  } else {
    try {
      const { data } = await supabase.auth.getClaims();
      autenticado = data?.claims != null;
    } catch {
      // getClaims rethrows non-Auth errors (malformed JWT/unsupported alg): fail closed.
      autenticado = false;
    }
  }

  // Authenticated user visiting a public (login) route -> go to dashboard.
  if (autenticado && isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    const redirect = NextResponse.redirect(url);
    redirect.headers.set(CSP_HEADER, csp);
    copiarCabecerasDeSesion(response, redirect);
    return redirect;
  }

  // Unauthenticated user visiting a protected route -> go to login.
  if (!autenticado && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    const redirect = NextResponse.redirect(url);
    redirect.headers.set(CSP_HEADER, csp);
    copiarCabecerasDeSesion(response, redirect);
    return redirect;
  }

  return response;
}

export const config = {
  // Match all paths except Next.js internals and static assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
