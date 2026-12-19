/**
 * F0.4 — the `(app)` route-group layout: the ONLY entry doing auth reads
 * (design D4.1). Same seam every existing page uses — server `createClient()`
 * → tenant resolution → `redirect("/login")` on null — but reading the
 * header-enriched F0.4 variant so the shell receives names + esAdmin; the
 * pages below keep their current context behavior untouched.
 */

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantHeader } from "@/modules/tenant/infrastructure/tenant-runtime";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { leerPersonalizacionParaLayout } from "@/modules/ajustes/application/ajustes";
import { construirCssPersonalizacion } from "@/modules/ajustes/domain/variables-css";
import { AuthShell } from "@/shared/ui/app-shell/shell";
import { RUTA_SOLICITUD_HEADER } from "@/modules/auth/domain/aceptacion-legal";
import {
  decidirRedireccionServidor,
  leerAceptacionPendiente,
} from "@/modules/auth/http/aceptacion-gate";
import { AceptacionGate } from "@/modules/auth/ui/AceptacionGate";

export default async function GroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const ctx = await getCurrentTenantHeader(supabase);
  if (ctx === null) {
    redirect("/login");
  }

  // Terms gate (data-lifecycle S4). A read failure is shown, never treated as "nothing
  // pending"; the shell stays so the user can still sign out, and login is not affected.
  // The terms read and the brand-color read are independent, so they run together
  // (one fewer round trip before the shell paints; refactor audit B3, F2). Promise.all
  // observes both promises, so a rejection never goes unhandled.
  // S3 per-empresa brand color: read the empresa row inside the tenant
  // transaction and inject ONLY normalized/validated CSS variables (the pure
  // projection drops any invalid stored value; never raw CSS). The root layout
  // owns <html>, so the theme class/cookie lives there; this layout applies the
  // company accent/zones the moment the tenant is known (server-rendered).
  const [aceptacion, personalizacion] = await Promise.all([
    leerAceptacionPendiente(ctx),
    withTenantTransaction(
      ctx,
      (tx) => leerPersonalizacionParaLayout(tx, ctx.empresaId),
      { suscripcion: "omitir" },
    ),
  ]);
  const cssEmpresa = construirCssPersonalizacion(personalizacion);

  // Server-side enforcement: redirect BEFORE any child renders, so protected server-rendered
  // content is never sent. The path comes from the proxy-set request header (forgery-proof).
  if (aceptacion.ok) {
    const destino = decidirRedireccionServidor(
      (await headers()).get(RUTA_SOLICITUD_HEADER),
      aceptacion.pendientes,
    );
    if (destino !== null) redirect(destino);
  }

  return (
    <>
      {cssEmpresa !== "" && <style>{cssEmpresa}</style>}
      <AuthShell
        empresaNombre={ctx.empresaNombre}
        sucursalNombre={ctx.sucursalNombre}
        esAdmin={ctx.esAdmin}
      >
        {aceptacion.ok ? (
          <AceptacionGate pendientes={aceptacion.pendientes}>
            {/* AvisoSuscripcionMontado unmounted this version (odd/tasks/ui-identity-arc.md
                S1) — the subscription screen is fully hidden; it returns with the Paddle arc. */}
            {children}
          </AceptacionGate>
        ) : (
          <p role="alert" data-code={aceptacion.code} className="m-6 rounded-md bg-danger/10 px-4 py-3 text-sm text-danger">
            {aceptacion.message}
          </p>
        )}
      </AuthShell>
    </>
  );
}
