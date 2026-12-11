/**
 * Tenant-facing subscription banner (odd/tasks/billing-feature.md v4 D4, PR2). Server
 * component: reads the derived state once in the (app) shell layout. Render rules:
 *   - dormant platform (FECHA_INICIO_FACTURACION unset): renders NOTHING;
 *   - read failure: renders the typed message (never breaks the shell);
 *   - trial: remaining covered days + a link to /suscripcion;
 *   - expired/blocked: a clear "renueva" message (the actual write gate is PR3).
 * Pure display — no buttons that mutate, no hidden state changes.
 */

import Link from "next/link";
import { formatearFechaSd } from "@/modules/suscripciones/ui/formato-suscripcion";
import type { EstadoSuscripcion } from "@/modules/suscripciones/domain/estado-suscripcion";

export interface AvisoSuscripcionProps {
  readonly estado: EstadoSuscripcion;
}

export function AvisoSuscripcion({ estado }: AvisoSuscripcionProps) {
  if (!estado.visible) return null;

  if (estado.bloqueada) {
    return (
      <div
        role="alert"
        data-testid="aviso-suscripcion"
        className="m-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger"
      >
        <p className="font-medium">Tu suscripción está vencida.</p>
        <p className="mt-1">
          Puedes seguir consultando y descargando tu información, pero los nuevos cambios
          están bloqueados.{" "}
          <Link href="/suscripcion" className="underline">
            Renueva tu suscripción
          </Link>
          .
        </p>
      </div>
    );
  }

  if (estado.tipo === "PRUEBA") {
    return (
      <div
        data-testid="aviso-suscripcion"
        className="m-4 rounded-md border border-line bg-surface-2 px-4 py-3 text-sm"
      >
        <p>
          Estás en tu período de prueba: te quedan{" "}
          <strong>
            {estado.diasRestantes} {estado.diasRestantes === 1 ? "día" : "días"}
          </strong>
          .{" "}
          <Link href="/suscripcion" className="text-link underline">
            Elige tu plan
          </Link>{" "}
          para seguir usando el sistema después del {estado.fin === null ? "" : formatearFechaSd(estado.fin)}.
        </p>
      </div>
    );
  }

  if (estado.cancelacionEfectiva !== null) {
    return (
      <div
        data-testid="aviso-suscripcion"
        className="m-4 rounded-md border border-line bg-surface-2 px-4 py-3 text-sm"
      >
        <p>
          Cancelación programada: tu acceso finaliza el{" "}
          <strong>{formatearFechaSd(estado.cancelacionEfectiva)}</strong>. Hasta esa fecha
          puedes descargar tu información desde{" "}
          <Link href="/suscripcion" className="text-link underline">
            Suscripción
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div data-testid="aviso-suscripcion" className="m-4 rounded-md border border-line bg-surface-2 px-4 py-3 text-sm">
      <p>
        Suscripción {estado.plan === "ANUAL" ? "anual" : "mensual"} activa.{" "}
        {estado.fin === null
          ? ""
          : `Vigente hasta el ${formatearFechaSd(estado.fin)}.`}{" "}
      </p>
    </div>
  );
}
