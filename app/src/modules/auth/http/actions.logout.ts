"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { logout } from "@/modules/auth/infrastructure/auth-service";
import { origenPermiteLogout } from "@/modules/auth/domain/logout-origin";

/**
 * Closes the current session and redirects to the login page.
 *
 * D15 (S14, hardening slice C4): the request origin is checked BEFORE any
 * state change. A present, mismatching origin (or the literal `Origin: null`)
 * performs NO logout at all — the session stays, nothing is written — and the
 * user lands on /login. Same-origin behaves exactly as before; both headers
 * absent stays allowed (see `logout-origin.ts` for the Next parity rules).
 * The action decides the landing in ONE redirect either way (AGENTS.md).
 */
export async function logoutAction(): Promise<void> {
  const cabeceras = await headers();
  if (
    !origenPermiteLogout({
      origin: cabeceras.get("origin"),
      referer: cabeceras.get("referer"),
      host: cabeceras.get("host"),
    })
  ) {
    redirect("/login");
  }

  const supabase = await createClient();
  await logout(supabase);
  redirect("/login");
}
