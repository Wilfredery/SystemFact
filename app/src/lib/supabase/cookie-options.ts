/**
 * Cookie option hardening shared by the two Supabase `setAll` paths
 * (`client.ts` and `proxy.ts`). Pure: no Next.js or Supabase imports.
 *
 * @supabase/ssr and Next never set `Secure` on their own, so the auth cookies
 * reached production without it (found by the prod smoke, docs/22 T6). It is
 * set only when the request is HTTPS: forcing it over plain http would make
 * the browser drop the cookie on localhost and in the E2E stack.
 *
 * On HTTPS the auth cookies are also marked `httpOnly: true`. @supabase/ssr
 * defaults to `httpOnly: false` because a browser-side Supabase client reads
 * the cookie; this app deliberately ships NO browser-side client (pinned by
 * `tools/config/supabase-session-model.test.ts`; only the proxy refreshes the
 * session, docs/22 T6), so page JavaScript has no legitimate use for the
 * access/refresh tokens, and an XSS could otherwise read them. Only the
 * `sb-*` auth cookies reach this helper: both `setAll` call sites (`client.ts`
 * and `proxy.ts`) pass Supabase's computed options through it and nothing
 * else does (run-5 X-193926c624).
 */
type CookieFlags = {
  path?: string;
  domain?: string;
  maxAge?: number;
  expires?: Date;
  httpOnly?: boolean;
  sameSite?: boolean | "lax" | "strict" | "none";
  secure?: boolean;
};

export function withSecureOnHttps<T extends CookieFlags>(
  options: T,
  forwardedProto: string | null | undefined,
): T & CookieFlags {
  const firstProto = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  if (firstProto === "https") {
    return { ...options, secure: true, httpOnly: true };
  }
  return { ...options };
}
