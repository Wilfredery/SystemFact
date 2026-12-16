/**
 * /ajustes — the Ajustes pilot screen (odd/tasks/ui-identity-arc.md S2/S3,
 * Log L7-L9; artboard design/ajustes/01-configuracion.html).
 *
 * Server component: resolves the tenant header context (same seam every (app)
 * page uses), reads the user preference + profile through leerAjustes and
 * renders the two panels. The company-color section is a SERVER branch: for a
 * non-admin the page renders "Tu cuenta" and NOTHING else (zero markup; hiding
 * UI is not security, every write action re-checks the role too).
 *
 * The saved company color reaches first paint via the (app) layout's <style>
 * tag built from validated values; this page only shows the preview/readout.
 */

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantHeader } from "@/modules/tenant/infrastructure/tenant-runtime";
import { leerAjustes } from "@/modules/ajustes/http/actions";
import { AjustesAlertProvider } from "@/modules/ajustes/ui/AjustesAlertas";
import { TemaCuentaPanel } from "@/modules/ajustes/ui/TemaCuentaPanel";
import { ColorEmpresaPanel } from "@/modules/ajustes/ui/ColorEmpresaPanel";

export default async function AjustesPage() {
  const supabase = await createClient();
  const ctx = await getCurrentTenantHeader(supabase);
  if (ctx === null) {
    redirect("/login");
  }

  const lectura = await leerAjustes();

  return (
    <main className="w-full min-w-0 px-4 py-4 md:px-6 xl:px-10">
      <div className="mb-2.5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 font-serif text-[32px] font-normal leading-tight tracking-[0.005em] text-ink">
            Ajustes
          </h1>
          <p className="m-0 mt-1 flex flex-wrap items-center gap-2.5 text-[13px] text-ink-muted">
            <span>Preferencias de tu cuenta y de la empresa</span>
            <span className="border-l border-line pl-2.5">
              Empresa <strong className="font-bold text-ink">{ctx.empresaNombre}</strong>
            </span>
          </p>
        </div>
      </div>

      {lectura.ok ? (
        <AjustesAlertProvider>
          <TemaCuentaPanel
            nombreUsuario={lectura.data.usuario.nombreUsuario}
            rol={lectura.data.usuario.rol}
            temaInicial={lectura.data.tema}
            empresaNombre={ctx.empresaNombre}
            sucursalNombre={ctx.sucursalNombre}
          />
          {/* Server-only branch: non-admins get ZERO company-color markup. */}
          {ctx.esAdmin && (
            <ColorEmpresaPanel inicial={lectura.data.personalizacion} />
          )}
        </AjustesAlertProvider>
      ) : (
        <p
          role="alert"
          data-code={lectura.error.code}
          className="rounded-md bg-warn-bg px-4 py-3 text-sm text-warn"
        >
          {lectura.error.message}
        </p>
      )}
    </main>
  );
}
