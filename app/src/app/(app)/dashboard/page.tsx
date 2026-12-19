/**
 * `/dashboard` route — the REAL KPI dashboard replacing the provisional placeholder
 * (AC docs/15 §8.9; DB-1, DB-2).
 *
 * Server component (AGENTS.md "server components by default"). The shell owns the branding
 * header, so the dashboard renders only the greeting (empresa + Sucursal tag as structural
 * spans), the single "Cerrar sesión" control and the role-aware KPI tiles, fetched through
 * `consultarDashboardAction` — the single thin adapter that owns
 * the tenant transaction and the SERVER-side role gate (DB-2). The page itself queries NO
 * data: the use case decides (from the user's real DB roles) whether to widen company-wide
 * (Admin), pin to the assignment branch (Cobrador → CxC family only), or refuse
 * (`REPORTE_NO_AUTORIZADO`). The dashboard also doubles as the nav hub into `/reportes`
 * (decision: single selector page; proposal "Dashboard doubles as nav hub").
 *
 * A denied role is NOT redirected: the action returns the stable code and we render a plain
 * access message — the server gate is authoritative, hiding the route would not be (DB-2).
 */

import { redirect } from "next/navigation";
import { getCurrentUserContext } from "@/modules/auth/http/actions";
import { logoutAction } from "@/modules/auth/http/actions";
import { REPORTE_NO_AUTORIZADO } from "@/modules/reportes/domain/errors";
import { consultarDashboardAction } from "@/modules/reportes/http/actions";
import { DashboardKpis } from "@/modules/reportes/ui/dashboard-kpis";

export default async function DashboardPage() {
  // Independent reads (the action resolves its own session), started together so the
  // KPI query is not queued behind the user lookup (refactor audit B3, F3). An
  // unauthenticated request still redirects exactly as before; the action's result is
  // discarded in that case.
  const [user, resultado] = await Promise.all([
    getCurrentUserContext(),
    consultarDashboardAction(),
  ]);

  if (user === null) {
    redirect("/login");
  }

  return (
    <div className="flex flex-1 flex-col">
      {/* Tinta y sello (odd/tasks/ui-identity-arc.md S4, PR #1): the shell owns
          the branding header (empresa + Sucursal tag), so the dashboard's
          duplicate inner header is gone. The shell has NO sign-out affordance,
          so this page keeps the single "Cerrar sesión" control. */}
      <main className="flex flex-1 flex-col items-start gap-6 px-6 py-10">
        <div className="flex w-full flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-ink">
              Hola, {user.nombre}
            </h1>
            <p className="flex flex-wrap items-center gap-x-2 text-ink-muted">
              <span>{user.empresa?.nombreComercial ?? "Empresa"}</span>
              {user.sucursal && (
                <span className="border-l-2 border-line pl-2.5 text-xs font-semibold text-ink-muted">
                  Sucursal {user.sucursal.nombre}
                </span>
              )}
            </p>
          </div>

          <form action={logoutAction}>
            <button
              type="submit"
              className="flex h-11 items-center justify-center rounded-lg border border-line px-4 text-sm font-medium text-ink outline-none transition hover:bg-surface-muted focus-visible:ring-3 focus-visible:ring-link/50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cerrar sesión
            </button>
          </form>
        </div>

        {resultado.ok ? (
          <DashboardKpis vista={resultado.data} />
        ) : resultado.error.code === REPORTE_NO_AUTORIZADO ? (
          <p
            role="alert"
            className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn"
          >
            Su rol no incluye paneles de reporte.
          </p>
        ) : (
          <p
            role="alert"
            className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger"
          >
            {resultado.error.message}
          </p>
        )}
      </main>
    </div>
  );
}
