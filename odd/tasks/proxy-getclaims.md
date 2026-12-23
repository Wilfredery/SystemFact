# Proxy session gate: verify JWTs locally with `getClaims()` instead of `getUser()` per request

> **Status:** SHIPPED + RELEASED (2026-12-22/23 UTC). Judgment Day round 1 APPROVED
> (JD-A-001 + JD-B-001 verified; ledger `odd/tasks/proxy-getclaims-jd-ledger.md`).
> Commits: 866b7e3 (design+ledger), 701404c (proxy.ts + proxy.test.ts + E2E revoked case),
> 25c0342 (bump 0.87.4), 7750627 (boundary pin), 41f14e0 (verify evidence) → PR #467 CI
> 12/12 → squash-merged `1416576`; master CI green. Verify 7/7 PASS; full suite 350/4395;
> tsc 0; lint 0 errors. Deployed `gszym2ztq` (alias `systemfact.vercel.app`); prod smoke
> 12/0; prod demo 5/0 (NCF B01 81→82, B02 188→189, B04 274→275). Tag + Release `v0.87.4`
> published. `Risk: item 2` (security: the auth gate in `proxy.ts`). `Risk: item 6` (the
> `proxy.test.ts` suite is the only automated guard for the gate; new pins required).
> One PR, PATCH bump 0.87.4 (touches `app/src/**` → deploy + prod smoke required).

## Specs

- **S1** (owner, 2026-12-22, verbatim): "Check, recheck, evaluate and audit before to implement, go"
- **S2** (owner, 2026-12-22, verbatim): "Go with JD"
- **S3** (owner AGENTS.md, binding): "Judgment Day any design BEFORE building code when the work is high-risk (2026-12-10): run the dual blind review (jd-judge-a + jd-judge-b, max 2 fix rounds) on the design/task file before the first code PR whenever the work involves money, auth/security, irreversible data effects (purges, migrations) or an architecture committing several PRs."
- **S4** (pending-item scope from memory, 2026-12-22): "`proxy.ts` `getUser()` on `/login` — measure first".

## Current behavior (verified in repo)

- `app/src/proxy.ts` exports `proxy(request)` with matcher
  `/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).)*`
  (`app/src/proxy.ts:143-147`), so every page, RSC/prefetch request, `/login`, and
  `/api/**` request runs the proxy (only static assets are excluded).
- Order of checks in `proxy.ts`:
  1. Fresh CSP nonce + `Content-Security-Policy` request/response headers +
     `x-sf-path` request header (`proxy.ts:36-64`).
  2. Early return for `CSP_REPORT_PATH` (`proxy.ts:71-73`).
  3. Early return for `isLegalPath(pathname)` (`/privacidad`, `/terminos`) — reads no
     session (`proxy.ts:78-85`).
  4. `createProxyClient(request, response)` (`app/src/lib/supabase/proxy.ts:13-45`,
     `@supabase/ssr` `createServerClient` + cookie `setAll` writing auth cookies and
     cache headers onto the outgoing response).
  5. `const { data: { user } } = await supabase.auth.getUser();` (`proxy.ts:94-98`).
  6. Redirects using only `user` truthiness: authenticated on `/login` →
     `/dashboard`; unauthenticated on non-public path → `/login`. Redirects copy CSP
     and refreshed session cookies/cache headers via `copiarCabecerasDeSesion`
     (`proxy.ts:26-34, 100-126`).
- `proxy.test.ts` pins every branch above (legal skip with zero auth call, protected →
  `/login`, `/login` served/redirect, `x-sf-path` forwarding + forgery overwrite,
  redirect session-header carrying). Auth is mocked in the test.

## Measurements (2026-12-22, real evidence)

- **Anonymous `/login` makes NO network call to Supabase today.** Installed
  `@supabase/auth-js@2.112.4` `GoTrueClient._getUser` returns
  `AuthSessionMissingError` locally when the cookie storage has no session (no `fetch`).
  Prod TTFB from this machine agrees: `/login` warm `0.39-0.48s` vs `/privacidad`
  (proxy auth skipped) `0.36-0.47s`; first `/login` hit `1.91s` = Vercel cold start.
- **Every request WITH a session makes a Supabase Auth round-trip.** `getUser()` awaits
  `GET {NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user`. Measured against the actual project
  endpoint (`https://tcyxwkcrmontkrtbyxfm.supabase.co/auth/v1/user`, from this machine):
  **82-97 ms warm** (172 ms cold; TCP+TLS ~50 ms), paid serially before the handler on
  every matched request (page load, RSC prefetch, `/login` with session, `/api/**`).
- Server renders/actions call `getUser()` **again** through
  `tenant-runtime.ts:79-96` → `auth-identity.ts:52-65` (`resolverAuthSubDeSesion`).
  So one authenticated navigation currently pays >=2 Auth round-trips (plus one per
  prefetch request through the proxy).
- **Project uses asymmetric JWT signing keys**: `GET .../auth/v1/.well-known/jwks.json`
  returns an ES256 (P-256) key (`kid 52762e8a-...`). `@supabase/auth-js@2.112.4` ships
  `getClaims()` which verifies signature + exp **locally** with `crypto.subtle` using a
  JWKS cached in memory (`fetchJwk`, TTL cache), falling back to `getUser()` only for
  symmetric (`HS*`) tokens, missing kid, or unavailable WebCrypto. Its D.ts documents
  it as the recommended JWT verification method; when the access token is about to
  expire it first refreshes the session via `getSession()` → `__loadSession()`
  (`_callRefreshToken`), which still writes refreshed cookies through the same
  `setAll` path.

## Proposed change (one commit + optional docs)

**Design decision (JD round 1, `JD-A-001` / `JD-B-001`): the session check is split by
path.** Only a request to a public path (`/login`) can start a redirect cycle, because
it is the only branch that sends an authenticated user AWAY from `/login`. So the
proxy keeps the strict server check (`getUser()`) exactly there, and uses the local
check (`getClaims()`) on every protected path, where a positive answer can only let
the request through (the server render then applies `getUser()` again).

**`app/src/proxy.ts`** — replace the single `getUser()` call (lines 94-98) and the two
conditions with:

```ts
const isPublic = isPublicPath(pathname);

// Public paths keep the server-side check. It is the only branch that redirects an
// authenticated user to /dashboard, so it must not trust a token that Auth has
// revoked (banned/deleted user, terminated session): a false "authenticated" there
// would bounce the user back to /dashboard, whose (app) layout redirects to /login
// again -> redirect loop until the access token expires (JD-A-001, JD-B-001).
// getUser() also clears revoked cookies: a 403 session_not_found raises
// AuthSessionMissingError, auth-js removes the session and @supabase/ssr writes the
// removal through setAll onto this response.
let autenticado: boolean;
if (isPublic) {
  const { data: { user } } = await supabase.auth.getUser();
  autenticado = user !== null;
} else {
  // Protected paths verify the JWT locally: ES256 JWKS with crypto.subtle (cached
  // TTL); symmetric projects fall back inside auth-js to the Auth server. An expiring
  // session is refreshed first with the same cookie setAll path. Server
  // components/actions still resolve identity with getUser() in
  // tenant-runtime/auth-identity, so a revoked session is rejected there.
  const { data } = await supabase.auth.getClaims();
  autenticado = data?.claims != null;
}

// Authenticated user visiting a public (login) route -> go to dashboard.
if (autenticado && isPublic) {
  /* unchanged: redirect to /dashboard + CSP + copiarCabecerasDeSesion */
}

// Unauthenticated user visiting a protected route -> go to login.
if (!autenticado && !isPublic) {
  /* unchanged: redirect to /login + CSP + copiarCabecerasDeSesion */
}
```

Nothing else changes: CSP/nonce, `x-sf-path`, legal/CSP-report early returns,
`createProxyClient`, redirect headers, matcher. `isPublicPath` moves above the session
read (it is a pure string check). Anonymous `/login` still makes no network call
(`_getUser` returns `AuthSessionMissingError` locally, `GoTrueClient.ts:3250`).

**`app/src/proxy.test.ts`** — mock BOTH `getClaims` and `getUser` (each test pins
which one the proxy used):
- mock shapes: authenticated claims `{ data: { claims: { sub: "u1" } }, error: null }`;
  authenticated user `{ data: { user: { id: "u1" } }, error: null }`; anonymous
  `{ data: null, error: new AuthSessionMissingError() }` / `{ data: { user: null },
  error: ... }` (any error object).
- keep every existing branch test (legal skip asserts NEITHER is called; redirects;
  header forwarding/forgery; redirect carries refreshed cookies/cache).
- add pins:
  1. `getClaims` is called and `getUser` is NOT called on protected routes (no
     per-request Auth round-trip); `/login` is the reverse (pin 4 below).
  2. `{ data: null, error: ... }` is treated as unauthenticated and never throws:
     protected → 307 `/login`; `/login` → served.
  3. Authenticated `/login` still redirects to `/dashboard` with CSP + carried cookies.
  4. **Path split (JD round 1):** `/login` (and `/login/*`) calls `getUser()` and never
     `getClaims()`; protected paths call `getClaims()` and never `getUser()`.
  5. **Revoked session cannot loop (JD round 1):** `/login` where `getUser()` resolves
     `{ data: { user: null }, error: new AuthSessionMissingError("...") }` and
     `getClaims` would succeed (mock both; assert `getClaims` was NOT called) →
     response is the served response (not a redirect), and the mock's `setAll` was
     called with a removal for the auth cookie (the stale session is cleared).
  6. Protected path where `getClaims` succeeds but the mock session is revoked is NOT
     decided by the proxy (served to the handler; the layout's `getUser()` rejects
     it) — pin that `getUser` is not called on that path, so the loop-breaking
     responsibility stays on `/login` only.

## Security analysis

- **Signature/exp still enforced.** `getClaims()` verifies ES256 signature with the
  cached JWKS and validates `exp`; tampered/expired/unknown-kid tokens yield
  `error`/`data: null` → treated as unauthenticated. **Fail closed** on any error/null
  (protected → 307 `/login`). For symmetric projects auth-js falls back to `getUser()`
  internally (same security as today).
- **Token refresh preserved.** Expiring sessions still refresh before validation
  (`__loadSession` → `_callRefreshToken`) and cookies/cache headers still flow through
  `createProxyClient`'s `setAll`; redirect branches still copy them.
- **Revocation delta (the one behavioral difference) and why it cannot loop:** `getClaims()`
  trusts a valid signature+exp until the access token expires (`jwt_expiry = 3600`,
  `supabase/config.toml:194`), so on a PROTECTED path a session revoked server-side
  (deleted/banned user, terminated session, sign-out-all) still passes the proxy. That
  only lets the request through: the server render resolves identity with `getUser()`
  (`tenant-runtime.ts` `getCurrentTenantContext` → `auth-identity.ts:57-65
  `resolverAuthSubDeSesion`) and the `(app)` layout redirects to `/login` when it
  returns `null` (`app/src/app/(app)/layout.tsx:31-33`). Tenant data access still
  fails closed; server actions and API routes keep their own `getUser()`.
  - **The cycle is broken at `/login`.** With `getUser()` kept on public paths, the
    `/login` request that follows is decided by Auth, not by the token: a revoked
    session fails `getUser()`, so `/login` is SERVED (the form is reachable) instead
    of bouncing to `/dashboard`. Total: `/dashboard` → 307 `/login` → 200. No loop.
  - **Stale cookies are cleared on that same response.** When Auth answers
    `session_not_found` (session terminated, user deleted, sign-out elsewhere),
    auth-js `fetch.ts:138-142` raises `AuthSessionMissingError`, `_getUser`
    (`GoTrueClient.ts:3263-3266`) calls `_removeSession()` (`GoTrueClient.ts:5244-5267`),
    which emits `SIGNED_OUT`; `@supabase/ssr` `createServerClient` applies the removal
    through `setAll` (`createServerClient.ts:189-212`), and `createProxyClient`
    writes the clearing cookies onto the `/login` response. This is exactly today's
    behavior, kept. For any other Auth rejection (a non-`session_not_found` error,
    e.g. a banned user) `getUser()` returns `user: null` without removing the session:
    `/login` is still served (no loop, same as today); the leftover cookie is dropped
    when the token expires and the refresh fails (`_callRefreshToken` → `_removeSession`,
    `GoTrueClient.ts:5111-5124`).
  - **Why nothing else can cycle.** `getClaims()` never produces a redirect from a
    protected path when it says "authenticated"; its negative answers (expired,
    bad signature, JWKS failure) go `/login` → `getUser()` → also unauthenticated →
    served. A positive `getClaims()` is only ever consumed by the server's own
    strict `getUser()`.
  - **Cost of the kept check:** only requests to `/login` carrying a session pay one
    Auth round-trip (~82-97 ms); anonymous `/login` pays none (verified above), and
    every protected page, RSC prefetch and `/api/**` request drops the round-trip.
    Measured benefit is unchanged for all the paths that repeat per navigation.
- **Availability:** cold serverless instances fetch JWKS once (edge-cached; measured
  ~1s from here); JWKS fetch failure → unauthenticated (fail closed). Today every
  session request already depends on Supabase Auth network; this reduces the dependency
  to occasional JWKS/refresh calls.
- **Runtime:** `getClaims()` uses global `crypto.subtle` (available in Node 24 runtime);
  if absent, auth-js falls back to `getUser()`.
- **Other API paths:** `/api/security/csp-report` is exempted in proxy before auth;
  `/api/caja/cierre-pdf` enforces its own session ctx + role gate (tests: 401 without
  session). `/api/webhooks/paddle` is a deferred finding (owner decision 2026-12-22,
  after sales release); NOT touched here.
- **Out of scope (kept):** `tenant-runtime`/`auth-identity` keep `getUser()` per render
  and server action (their revocation semantics stay strict); matcher unchanged; no
  change to roles/tenant isolation.

## Tests and verification

- TDD: update `proxy.test.ts` first (RED on `getClaims` mock), then `proxy.ts`.
- Focused: `cd app && pnpm exec jest src/proxy.test.ts`.
- Suite: `pnpm test` (350 suites / 4389 tests today), `pnpm lint`,
  `pnpm exec next typegen && pnpm exec tsc --noEmit`.
- **New E2E pin `app/e2e/auth-gate.spec.ts`: "a session revoked on the server still reaches
  the login form" (JD round 1, `JD-A-001`/`JD-B-001`).** Against the local Supabase
  stack, revoking through Auth itself (no DB write: `e2e/utils/db.ts` is a read-only
  probe by contract): log in with `login()` (`e2e/utils/login.ts`); obtain a second
  session for the same user with `POST {SUPABASE_URL}/auth/v1/token?grant_type=password`
  (anon key + the E2E credentials), then call `POST /auth/v1/logout?scope=global` with
  that bearer token — global sign-out terminates EVERY session of the user, which is
  exactly the sign-out-all case (the browser's token then gets `session_not_found`).
  Then `page.goto('/dashboard')`. Assert ALL of: (a) the final URL is `/login`; (b) the
  login form is rendered (the `Usuario` label + "Iniciar sesión" button visible —
  content, not just absence of errors); (c) at most 2 navigations happened
  (`page.on('framenavigated')` count ≤ 2: `/dashboard` → `/login`), never
  `ERR_TOO_MANY_REDIRECTS`; (d) the browser's auth cookie (`sb-<ref>-auth-token`) is
  gone afterwards (`context.cookies()`), and a second `page.goto('/dashboard')` goes
  straight to `/login` with one redirect; (e) no CSP violations. This is the journey
  that would loop if `/login` ever moved to `getClaims()`.
- CI on PR runs the full E2E stack (login gate spec + the new revoked-session case) and
  integration suite.
- Independent `gentle-ai-verify` (Risk item 2/6) required before merge.
- Production deploy (`app/src/**` changed) + prod smoke per AGENTS.md; no migration.

## Risks and rollback

- Risk: revocation-only-on-expiry for the proxy decision on PROTECTED paths (analyzed
  above; `/login` keeps `getUser()`, so no redirect loop; server data paths stay on
  `getUser()`). Pinned by `proxy.test.ts` (split + revoked `/login`) and the new
  E2E revoked-session case.
- Risk: JWKS cold-fetch latency/failure on a fresh instance (fails closed; edge cached).
- Rollback: revert the single fix commit (restores `getUser()` + tests) — no data,
  schema or config migration; redeploy.

## Tasks

- T1 [S1-S3] Design + JD dual blind review → fixes → APPROVED. Route: JD (jd-judge-a +
  jd-judge-b, max 2 rounds). Commit: 866b7e3
- T2 Update `proxy.test.ts` (RED: `getClaims` on protected paths, `getUser` kept on
  `/login`, revoked-session `/login` served with cookies cleared) then `proxy.ts`
  (path split `getClaims`/`getUser`), focused + full checks. Add the E2E
  revoked-session case in `app/e2e/auth-gate.spec.ts` in the same commit.
  Route: inline after JD APPROVED. Commit: 701404c
- T3 Independent `gentle-ai-verify`, PATCH bump 0.87.4 + changelog + evidence, PR
  (merge+deploy only for owner-authored PR `Wilfredery`). Route: inline; verify:
  gentle-ai-verify. Commit: 25c0342 (bump), 7750627 (boundary pin), this docs commit

## Log

- L1 (owner, 2026-12-22, verbatim): "Check, recheck, evaluate and audit before to implement, go"
- L2 (owner, 2026-12-22, verbatim): "Go with JD"
- L5 (2026-12-22): Judgment Day round 1: judges A (`mxzdgqai-3-hbdm`) and B
  (`mxzdgqan-4-bgij`) found two CRITICAL rows (revoked-session redirect loop,
  JD-A-001 / JD-B-001) + WARNING/SUGGESTION rows. `jd-fix-agent` (`mxzdst4c-5-uxyg`)
  revised the design (path split: `/login` keeps `getUser()`, protected paths use
  `getClaims()`; tests pins + revoked-session E2E case). Scoped re-judgment:
  `JD-A-001` verified, `JD-B-001` verified → **JUDGMENT: APPROVED** (round 1 of max 2).
  Ledger: `odd/tasks/proxy-getclaims-jd-ledger.md`; design+ledger commit `866b7e3`.
- L6 (2026-12-22): T2 implemented (`701404c`): `proxy.ts` path split + try/catch fail-closed
  on `getClaims` throws (JD WARNING hardening); `proxy.test.ts` mocks both spies, 20/20
  focused; `e2e/auth-gate.spec.ts` revoked-session journey (global logout, login form,
  ≤2 navigations, cookies cleaned, no CSP violations). tsc 0, lint 0 errors, GGA review
  passed (2 cosmetic observations). Full suite + independent verify pending.
- L7 (2026-12-22): Independent `gentle-ai-verify` (mxze9qpq-8-v1r4) — **7/7 PASS, no
  blockers**: implementation matches JD-approved design (only proxy.ts block changed;
  CSP/x-sf-path/legal/createProxyClient/matcher/server identity unchanged); loop designed
  out; proxy.test.ts 20/20 (verifier ran it); tsc 0; bump guard OK (0.87.3 → 0.87.4);
  commits OK; E2E revoked case static PASS (runtime first test in CI — local stack not
  running). Advisories: E2E runtime unverified locally; cookie assertion filters non-empty
  values (semantics fine). Verifier's durable probe added: look-alike `/loginx` stays
  protected (getClaims, never getUser) → proxy.test.ts 21/21. Full suite: 350 suites /
  4395 tests green.
- L8 (2026-12-22/23 UTC): RELEASED. PR #467 CI 12/12 green (revoked-session E2E passed at
  runtime) → squash-merged `1416576`; master CI run 51210794570 green.
  `pnpm check:legal-entity` 4/4. `vercel deploy --prod` READY 43s (`gszym2ztq`), alias
  `systemfact.vercel.app` confirmed. Prod smoke run 51211906414: 12 ejecutados / 0
  salteados. Prod demo run 51212309885: 5 ejecutados / 0 salteados; NCF_SECUENCIA demo
  B01 81→82, B02 188→189, B04 274→275 (+1 each, read via Supabase SQL before/after).
  Annotated tag `v0.87.4` on `1416576` pushed; GitHub Release published
  (https://github.com/Wilfredery/SystemFact/releases/tag/v0.87.4; compare v0.87.3...v0.87.4).
- L3 (2026-12-22): Pre-design audit recorded: anonymous `/login` has no Supabase network call
  (auth-js source + prod TTFB parity); signed-in requests pay `GET /auth/v1/user`
  ~82-97ms warm (172ms cold) on every matched request; JWKS returns ES256 key;
  `getClaims()` exists in installed auth-js 2.112.4 with local ES256 verification,
  cached JWKS and refresh via getSession; server render/actions keep `getUser()`.
  Design sent to JD before any code per owner rule.
- L4 (2026-12-22, JD round 1 fix, `JD-A-001` + `JD-B-001`): both judges showed the
  original design looped a revoked-but-unexpired session (`/login` → `/dashboard` →
  `/login` ...) because `getClaims()` everywhere let the proxy bounce a revoked user
  off `/login`. Fix in the design only: `/login` keeps `getUser()` (decided by Auth,
  clears revoked cookies through `setAll`); protected paths use `getClaims()`. Added
  pins 4-6 to `proxy.test.ts` plan and a revoked-session E2E case. Awaiting scoped
  re-judgment; no code written.
