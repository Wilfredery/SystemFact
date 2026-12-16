"use server";

import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { z } from "@/lib/zod";
import { createClient } from "@/lib/supabase/client";
import { withSecureOnHttps } from "@/lib/supabase/cookie-options";
import { NOMBRE_COOKIE_TEMA, type Tema } from "@/modules/ajustes/domain/tema";
import { loginWithCredenciales } from "@/modules/auth/infrastructure/auth-service";
import {
  AUTH_CAMPOS_REQUERIDOS,
  AUTH_INTENTOS_EXCEDIDOS,
  messageFor,
} from "@/modules/auth/domain/errors";
import { normalizarIp } from "@/modules/auth/domain/login-throttle";
import { normalizarNombreUsuarioLogin } from "@/modules/auth/domain/nombre-usuario";
import {
  descartarIntentoDeLogin,
  intentarAccesoDeLogin,
  registrarExitoDeLogin,
} from "@/modules/auth/application/verificar-throttle-login";
import { almacenIntentosPrisma } from "@/modules/auth/infrastructure/login-attempt-repository";

/**
 * Server Actions for authentication (thin adapters).
 *
 * Business logic lives in `src/modules/auth/infrastructure/auth-service.ts`.
 */

export interface LoginResult {
  error: string | null;
}

const loginInputSchema = z.object({
  nombreUsuario: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(255),
});

// Same sf-tema cookie contract as guardarTemaUsuario (ajustes/http/actions.ts):
// path /, httpOnly, sameSite lax, 1-year maxAge, Secure only on HTTPS via
// withSecureOnHttps. Duplicated here because the Ajustes constant is
// module-private; keep the two in sync.
const COOKIE_TEMA_MAX_AGE_SEGUNDOS = 60 * 60 * 24 * 365;

/**
 * PR-C — seeds the `sf-tema` cookie from the persisted PREFERENCIA_USUARIO row
 * (read inside the login transaction) so a user's saved theme applies on ANY
 * device before their first Ajustes save. No row -> no cookie (the browser's
 * prefers-color-scheme stays in charge, unchanged default behavior).
 *
 * NEVER BREAKS LOGIN: this is a pre-paint convenience over the durable row, so
 * failures are logged and the login continues to its landing redirect.
 */
async function sembrarCookieTemaLogin(
  tema: Tema | null,
  forwardedProto: string | null,
): Promise<void> {
  if (tema !== "CLARO" && tema !== "OSCURO") return;
  try {
    const cookieStore = await cookies();
    cookieStore.set(NOMBRE_COOKIE_TEMA, tema, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      maxAge: COOKIE_TEMA_MAX_AGE_SEGUNDOS,
      ...withSecureOnHttps({}, forwardedProto),
    });
  } catch (error) {
    console.error(
      "[auth.login] sf-tema cookie seed failed; login continues",
      error instanceof Error ? error.name : "unknown",
    );
  }
}

/**
 * Logs a user in using `nombreUsuario` + password (ADR-014).
 * On success the landing is decided HERE per design D2 — the proxy stays
 * byte-identical: a multi-branch ADMIN (`esAdmin && activeBranchCount > 1`)
 * goes to `/selector-empresa-sucursal`; everyone else (non-admin fast path
 * 17 §5, single-branch admin) goes to `/dashboard`, unchanged.
 * On failure returns a generic error.
 *
 * Signature follows `useActionState` (previous state, then the form data),
 * which drives the client-side pending/error state on the login form.
 */
// Auth actions operate on Supabase Auth, not tenant data; tenant wrapper not required.
// `LOGIN_INTENTO` (the throttle counter) is the documented non-tenant exception —
// ADR-020 and docs/22 T3: login runs before a TenantCtx can exist, and the row holds
// no tenant data.
export async function login(
  _prevState: LoginResult,
  formData: FormData,
): Promise<LoginResult> {
  const parsed = loginInputSchema.safeParse({
    nombreUsuario: formData.get("nombreUsuario") ?? "",
    password: formData.get("password") ?? "",
  });
  if (!parsed.success) {
    return { error: messageFor(AUTH_CAMPOS_REQUERIDOS) };
  }
  // Multi-company C4: the typed name is canonicalised (`sol-Jperez` -> `SOL-jperez`) ONCE,
  // before anything else uses it, so the throttle key, the synthetic email and the USUARIO
  // lookup all derive from the same value. Lenient on purpose: it never rejects a shape
  // (no new error at login = no enumeration oracle); a name that does not look prefixed
  // (legacy `admin`) passes through trimmed, exactly as before.
  const nombreUsuario = normalizarNombreUsuarioLogin(parsed.data.nombreUsuario);
  const { password } = parsed.data;

  // Brute-force throttle (docs/22 T3, ADR-020), checked BEFORE the provider call so a
  // delayed pair costs no Auth request at all. The counter is keyed by
  // `(ip, nombreUsuario)`, never by IP alone: Supabase's own limits key on the SERVER's
  // IP here (this is a Server Action), so a per-IP counter would let one attacker
  // throttle every user. A refusal here is NOT recorded as a failed attempt — the delay
  // has to expire, and counting refusals would make it self-sustaining.
  const cabeceras = await headers();
  // A SINGLE-VALUE platform header first: `x-forwarded-for` is a list the client can prepend
  // to, and with more than one appending proxy its last hop is another proxy's address shared
  // by everyone (review finding R4-001). `x-real-ip` is set by the platform as one value.
  const ip = normalizarIp(cabeceras.get("x-real-ip") ?? cabeceras.get("x-forwarded-for"));
  const ahora = Date.now();
  // One call, one decision: the counter checks AND records this attempt inside a single
  // locked transaction (finding R4-002). Two statements — read, then insert — left the gap
  // between them as a window in which a concurrent burst all read the same count and all
  // proceeded, which is precisely the shape of a brute-force attempt.
  const intento = await intentarAccesoDeLogin(nombreUsuario, ip, ahora, almacenIntentosPrisma);
  if (!intento.permitido) {
    return { error: messageFor(AUTH_INTENTOS_EXCEDIDOS) };
  }
  const intentoId = intento.intentoId;

  const supabase = await createClient();
  let result: Awaited<ReturnType<typeof loginWithCredenciales>>;
  try {
    result = await loginWithCredenciales(supabase, nombreUsuario, password);
  } catch (error) {
    // The attempt is already committed, so a THROW between here and the verdict would leave a
    // row counted forever as a wrong password the user never typed (R4-003). Undo it and let
    // the failure surface.
    await descartarIntentoDeLogin(intentoId, almacenIntentosPrisma);
    throw error;
  }

  if (!result.ok) {
    // The attempt row was already written BEFORE the provider call (see below), so here
    // we only decide whether it survives. It survives exactly one case: a rejected
    // PASSWORD, which is the only refusal that is a guess at the credential.
    // `AUTH_USUARIO_INACTIVO`, the identity-link failures, `AUTH_PASSWORD_POLICY` and
    // `AUTH_AUTENTICACION_NO_DISPONIBLE` are all reached with credentials Auth already
    // accepted (or not evaluated at all), so counting them would let anyone who knows a
    // valid password — or anyone at all during a provider outage — lock an account out.
    if (result.cuentaComoIntento) {
      // Keep the attempt: the provider rejected the password, which is the only refusal that is a
      // guess at the credential. The decision comes from the service, not from the code — several
      // refusals share `AUTH_CREDENCIALES_INVALIDAS` for message purposes while having nothing to
      // do with the password (review findings R3-catchall and F3).
    } else {
      await descartarIntentoDeLogin(intentoId, almacenIntentosPrisma);
    }
    return { error: result.message };
  }

  // Honest typos must not follow the user into their next session (S6).
  await registrarExitoDeLogin(nombreUsuario, ip, almacenIntentosPrisma);

  // PR-C seed: placed AFTER the auth verdict is final (never for a failed
  // login). The preference was read inside the login transaction; no row ->
  // temaPreferido null -> no cookie seeded.
  await sembrarCookieTemaLogin(
    result.temaPreferido,
    cabeceras.get("x-forwarded-proto"),
  );

  // The landing is decided HERE, in ONE redirect (design D2 + data-lifecycle S4):
  // when the account owes legal documents the destination is the acceptance page
  // with the real landing as `next`. Redirecting via the `(app)` layout instead
  // (action → /dashboard → layout gate → /aceptar-terminos) raced the Next.js
  // client router into an empty hydrated root — a black /aceptar-terminos — on the
  // post-login transition. Direct navigations (deep links, reloads) never race,
  // so the layout gate stays as defense-in-depth for those paths.
  // `pendientes: null` (the bootstrap read failed) keeps the plain landing: the
  // layout gate still enforces, exactly as before this fix.
  const destinoBase =
    result.esAdmin && result.activeBranchCount > 1
      ? "/selector-empresa-sucursal"
      : "/dashboard";
  if (result.pendientes !== null && result.pendientes.length > 0) {
    redirect(`/aceptar-terminos?next=${encodeURIComponent(destinoBase)}`);
  }
  redirect(destinoBase);
}

/**
 * Closes the current session and redirects to the login page.
 */
