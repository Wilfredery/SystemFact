/**
 * Server component the (app) shell layout mounts (billing PR2): performs the read pass in
 * the tenant transaction and renders the derived banner. A read failure shows the typed
 * code message (never breaks the shell); a dormant platform renders nothing.
 */

import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { leerAvisoSuscripcionEnTx } from "@/modules/suscripciones/application/leer-aviso-suscripcion";
import { AvisoSuscripcion } from "./AvisoSuscripcion";

export default async function AvisoSuscripcionMontado({ ctx }: { readonly ctx: TenantCtx }) {
  const resultado = await withTenantTransaction(ctx, (tx) =>
    leerAvisoSuscripcionEnTx(tx, ctx),
  );

  if (!resultado.ok) {
    return (
      <p role="alert" data-code={resultado.code} className="m-4 rounded-md bg-danger/10 px-4 py-3 text-sm text-danger">
        {resultado.message}
      </p>
    );
  }
  return <AvisoSuscripcion estado={resultado.estado} />;
}
