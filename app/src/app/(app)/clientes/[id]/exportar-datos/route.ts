/**
 * `/clientes/[id]/exportar-datos` — per-client personal-data export (Ley 172-13 access
 * right, data-lifecycle S5). A thin GET adapter in the shape of `/reportes/exportar`:
 * session → `withTenantTransaction` → server-side admin check (`ROLES_ADMIN_ONLY`) →
 * `exportarDatosCliente` → a JSON file download.
 *
 * Status mapping: no session 401 (`SESION_INVALIDA`); not an Administrador 403
 * (`NO_AUTORIZADO`, checked BEFORE the id is even looked up); unknown, malformed or
 * foreign-tenant id 404 (`CLIENTE_NO_ENCONTRADO`, identical for all three). The response is
 * `Cache-Control: no-store`; the file name carries the client id only.
 */

import { createClient } from "@/lib/supabase/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { exportarDatosCliente } from "@/modules/cliente/application/exportar-datos-cliente";
import { nombreArchivoExportacion } from "@/modules/cliente/domain/exportacion-datos";
import {
  CLIENTE_NO_ENCONTRADO,
  NO_AUTORIZADO,
  SESION_INVALIDA,
  messageFor,
  type ClienteErrorCode,
} from "@/modules/cliente/domain/errors";
import { tieneRolPermitidoEnTx } from "@/modules/cliente/infrastructure/cliente-repository";
import { ROLES_ADMIN_ONLY } from "@/modules/cliente/http/shared";

function respuestaError(code: ClienteErrorCode, status: number): Response {
  return Response.json(
    { ok: false, error: { code, message: messageFor(code) } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) return respuestaError(SESION_INVALIDA, 401);

  const { id: idCrudo } = await params;

  return withTenantTransaction(ctx, async (tx) => {
    const admin = await tieneRolPermitidoEnTx(
      tx,
      ctx.usuarioId,
      ctx.empresaId,
      ROLES_ADMIN_ONLY,
    );
    if (!admin) return respuestaError(NO_AUTORIZADO, 403);

    const id = /^\d{1,9}$/.test(idCrudo) ? Number(idCrudo) : 0;
    if (id <= 0) return respuestaError(CLIENTE_NO_ENCONTRADO, 404);

    const resultado = await exportarDatosCliente(tx, ctx, { id });
    if (!resultado.ok) {
      return respuestaError(
        resultado.code,
        resultado.code === CLIENTE_NO_ENCONTRADO ? 404 : 400,
      );
    }
    return new Response(JSON.stringify(resultado.data, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${nombreArchivoExportacion(id)}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
