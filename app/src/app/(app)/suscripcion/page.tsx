/**
 * /suscripcion — the tenant-facing subscription screen (odd/tasks/billing-feature.md v4,
 * billing PR2). Server component (server components by default). It reads through the
 * single thin adapter `leerSuscripcionAction` — the page queries NO data itself. Shows
 * the derived state and the two published plans; the Paddle checkout deep links render
 * only when the operator configured them (CONFIGURACION_PLATAFORMA) — unconfigured means
 * an explicit "próximamente", never a broken or guessed URL. Prices are NOT rendered
 * here: they live in the versioned legal text (v4 A3, consent-safe).
 */

import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUserContext } from "@/modules/auth/http/actions";
import { leerSuscripcionAction } from "@/modules/suscripciones/http/actions";
import { formatearFechaSd } from "@/modules/suscripciones/ui/formato-suscripcion";
import { CancelarSuscripcionBoton } from "@/modules/suscripciones/ui/CancelarSuscripcionBoton";
import type { EstadoSuscripcion } from "@/modules/suscripciones/domain/estado-suscripcion";

const PLANES = [
  {
    plan: "MENSUAL",
    claveUrl: "mensual" as const,
    nombre: "Plan mensual",
    detalle: "Se factura cada mes. Cancelas con 15 días de aviso.",
  },
  {
    plan: "ANUAL",
    claveUrl: "anual" as const,
    nombre: "Plan anual",
    detalle:
      "Se factura una vez al año (equivale a 10 meses). Cancelas con 15 días de aviso.",
  },
] as const;

export default async function SuscripcionPage() {
  const user = await getCurrentUserContext();
  if (user === null) {
    redirect("/login");
  }

  const resultado = await leerSuscripcionAction();
  if (!resultado.ok) {
    return (
      <main className="flex flex-1 flex-col p-6">
        <h1 className="text-xl font-semibold text-ink">Suscripción</h1>
        <p role="alert" data-code={resultado.error.code} className="mt-4 rounded-md bg-danger/10 px-4 py-3 text-sm text-danger">
          {resultado.error.message}
        </p>
      </main>
    );
  }

  const { aviso, checkouts, esAdmin } = resultado.data;

  function lineaEstado(estado: EstadoSuscripcion | null): string {
    if (estado === null || !estado.visible) {
      return "El estado de la suscripción aún no está activo.";
    }
    if (estado.tipo === "PRUEBA" && !estado.bloqueada) {
      return `Período de prueba: te quedan ${estado.diasRestantes} ${estado.diasRestantes === 1 ? "día" : "días"}.`;
    }
    if (estado.bloqueada) {
      return "Tu acceso está vencido: renueva para volver a registrar movimientos.";
    }
    if (estado.cancelacionEfectiva !== null) {
      return `Cancelación programada. El acceso finaliza el ${formatearFechaSd(estado.cancelacionEfectiva)}.`;
    }
    return `Suscripción ${estado.plan === "ANUAL" ? "anual" : "mensual"} activa${
      estado.fin === null ? "" : ` hasta el ${formatearFechaSd(estado.fin)}`
    }.`;
  }

  return (
    <main className="flex flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-line bg-surface px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-sm font-bold text-accent-fg">
            SF
          </div>
          <div>
            <h1 className="text-lg font-semibold text-ink">Suscripción</h1>
            <p className="text-xs text-ink-muted">
              El estado del servicio de tu empresa
            </p>
          </div>
        </div>
        <Link href="/dashboard" className="text-sm text-link underline">
          Volver al panel
        </Link>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-6">
        <section className="rounded-md border border-line bg-surface px-4 py-3 text-sm">
          <h2 className="font-medium text-ink">Estado actual</h2>
          <p className="mt-1">{lineaEstado(aviso)}</p>
          {esAdmin && aviso !== null && aviso.visible ? (
            <CancelarSuscripcionBoton cancelacionEfectiva={aviso.cancelacionEfectiva} />
          ) : null}
        </section>

        <section>
          <h2 className="text-sm font-medium text-ink">Datos de tu empresa</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Descarga una copia de los datos de tu empresa (ZIP con archivos JSON).
            Disponible también con el acceso vencido o cancelado.
          </p>
          {esAdmin ? (
            <a
              href="/suscripcion/exportar-datos"
              download
              data-testid="suscripcion-exportar-datos"
              className="mt-2 inline-block rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-fg"
            >
              Descargar mis datos
            </a>
          ) : (
            <p className="mt-2 text-xs text-ink-muted">
              Solo el administrador de la empresa puede descargar los datos.
            </p>
          )}
        </section>

        <section>
          <h2 className="text-sm font-medium text-ink">Planes disponibles</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Los precios publicados están en los{" "}
            <Link href="/terminos" className="text-link underline">
              Términos
            </Link>{" "}
            (sección 6). El cobro y la factura los gestiona nuestro socio de pagos.
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {PLANES.map((plan) => {
              const url = checkouts[plan.claveUrl];
              return (
                <div
                  key={plan.plan}
                  data-testid={`suscripcion-plan-${plan.plan.toLowerCase()}`}
                  className="flex flex-col gap-2 rounded-md border border-line bg-surface px-4 py-4 text-sm"
                >
                  <h3 className="font-medium text-ink">{plan.nombre}</h3>
                  <p className="text-ink-muted">{plan.detalle}</p>
                  {url === null ? (
                    <p className="text-xs text-ink-muted">
                      Disponible próximamente. Para activarlo hoy, escríbenos a través de
                      tu contacto de soporte.
                    </p>
                  ) : esAdmin ? (
                    <a
                      href={url}
                      className="rounded-md bg-accent px-3 py-2 text-center text-sm font-medium text-accent-fg"
                    >
                      Suscribirme
                    </a>
                  ) : (
                    <p className="text-xs text-ink-muted">
                      Solo el administrador de la empresa puede cambiar el plan.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
}
