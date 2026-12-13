/**
 * CxC board route (fase-6 PR-4, task 4.1 / R-C7; cobros-bucket-filter S4). Server
 * component shell: resolves the tenant context from the Supabase session (the same
 * `getCurrentTenantContext` the actions use) and redirects to `/login` when there is
 * none. The board itself is a client island that consumes ONLY the canonical
 * derived-balance query (`consultarSaldoCxcAction`) — this shell fetches no balance
 * data of its own, so there is exactly one source of truth (ADR-017). The read/role
 * gating lives in the action (R-C6), not in the shell.
 *
 * The bucket filter is URL state (S4): `?vista=EN_MORA|PARCIAL|PENDIENTE|TODAS` is
 * parsed HERE through the domain's `parsearVistaTablero` (one source of truth with
 * the HTTP enum) and handed to the island as its MOUNT-ONLY initial view — after
 * mount the client owns the selection, so there is no prop→state sync and no
 * double fetch. An absent or invalid value resolves to TODAS, so the CSP walker and
 * every pre-existing link keep serving the unfiltered board. `/cobros` re-exports
 * this same page, so the deep link works from both routes.
 */

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { parsearVistaTablero } from "@/modules/cobros/domain/vista-tablero";
import { CxcBoardScreen } from "@/modules/cobros/ui/CxcBoardScreen";

/** Next 16 hands `searchParams` to a server page as a Promise. */
interface CxcBoardPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function CxcBoardPage({ searchParams }: CxcBoardPageProps) {
  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    redirect("/login");
  }

  const vistaInicial = parsearVistaTablero((await searchParams).vista);

  // The screen owns its <main> (fluid-layout T4: no max-width cap — the content
  // uses the available width at every resolution; the dead-space culprit was the
  // max-w-4xl that lived here).
  return <CxcBoardScreen vistaInicial={vistaInicial} />;
}
