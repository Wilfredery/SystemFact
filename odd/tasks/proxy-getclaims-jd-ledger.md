# Judgment Day ledger — proxy-getclaims design

- **Target**: `odd/tasks/proxy-getclaims.md` (design only; no code), branch `fix/proxy-getclaims`,
  base HEAD `40d4e6e7a4c48dec59543ae07b6d8558b5618b60`.
- **Initial design sha256**: `18ee266a0628614716d339800a131c9f970511af4038832f5546fec28b040e6b`.
- **Judges launched blind** (2026-12-22): jd-judge-a `mxzdgqai-3-hbdm`, jd-judge-b `mxzdgqan-4-bgij`.

## Round 1 discovery — candidate rows

### Severe (frozen for fix round 1)

- `JD-A-001` — CRITICAL — `odd/tasks/proxy-getclaims.md:112` (lens judgment-day,
  deterministic, open): revoked-but-unexpired session causes a `/login`↔`/dashboard`
  redirect loop (layout `getUser()` fails → `/login`, proxy `getClaims()` bounces back to
  `/dashboard`), stale cookie never cleared, until token expiry (up to 1h). Must break
  the cycle (e.g. keep `getUser()` on `/login`) and pin the revoked journey.
- `JD-B-001` — CRITICAL — `odd/tasks/proxy-getclaims.md:111` (same finding): revoked
  session becomes an infinite redirect loop, not "one extra hop"; today proxy `getUser()`
  clears stale cookies via `_removeSession` + ssr `setAll` on the redirect. Verify with
  an E2E/route-level revoked-session case.

**Frozen ledger SHA-256 (round 1 dispatch, rows A then B, canonical sorted-keys JSON):**
`645b19ece6bed49c45fd5ebcaf49d2592fc268e0f85aef6c4037fa609cb510ee`

### Non-severe (informational only, no fix dispatch)

- `JD-B-002` WARNING — `@supabase/auth-js@2.112.4` `getClaims` rethrows non-Auth errors
  (bad JWT JSON, unsupported alg, invalid JWK); proxy snippet without try/catch would
  500 instead of redirecting to `/login`. Fix intent: wrap in try/catch → unauthenticated.
- `JD-A-002` WARNING — same throw concern for corrupted `sb-*` cookie; add rejection pin.
- `JD-A-003` WARNING / `JD-B-003` SUGGESTION — no automated coverage of revoked-session
  journey/real auth-js boundary; mocks alone stay green. Fix intent: E2E revoked journey +
  corrected anonymous fixture shape.
- `JD-A-004` SUGGESTION — unknown `kid` makes `fetchJwk` return null and `getClaims` falls
  back to `getUser(token)` (network); wording only.
- `JD-A-005` SUGGESTION — mock must expose both spies so "getUser not called" is real.
- `JD-A-006` SUGGESTION — stale line citations (matcher :127-130, CSP-report :79-81,
  legal skip :88-90, tenant-runtime :93-100, auth-identity :57-66); proxy.test.ts is not
  the only automated gate guard (e2e/auth-gate.spec.ts + e2e/security-headers.spec.ts).

## Fix round 1 of 2

- Dispatched to `jd-fix-agent` (`mxzdst4c-5-uxyg`) for `JD-A-001`, `JD-B-001`; allowed
  surface `odd/tasks/proxy-getclaims.md`.
- Design revised: session check split by path — public `/login` keeps `getUser()` (only
  branch that redirects away from `/login`; clears revoked cookies via ssr `setAll`);
  protected paths use `getClaims()`; server render still `getUser()`. Loop becomes
  `/dashboard` → 307 `/login` → 200. Tests: path-split pins, revoked `/login` served with
  cookie removal, protected path never calls `getUser`; new E2E revoked-session case.
- Revised design sha256: `60328b075dbf20d669cc8ae0c7433f1e5576cd84ace57f536668d5dc613869aa`.

## Scoped re-judgment (round 1)

- Requested only `JD-A-001` (judge A `mxzdx68v-6-kclh`) and `JD-B-001`
  (judge B `mxzdx694-7-qk1u`) with exact frozen rows + fix diff.
- Outcomes: `JD-A-001` → **verified**; `JD-B-001` → **verified**.
- Severe rows surviving: none.

## Final verification

- Re-judged design sha256 `60328b075dbf20d669cc8ae0c7433f1e5576cd84ace57f536668d5dc613869aa`
  (body unchanged; this ledger + the design status/Log bookkeeping are post-judgment).
- Both frozen CRITICAL rows resolved `verified` by their own blind judge; no round 2
  needed. Non-severe rows (WARNING/SUGGESTION) stay informational; the throw-hardening
  (try/catch) and E2E revoked-session case are carried into implementation per the
  design's own test pins.
- **JUDGMENT: APPROVED** (2026-12-22, round 1 of max 2).
