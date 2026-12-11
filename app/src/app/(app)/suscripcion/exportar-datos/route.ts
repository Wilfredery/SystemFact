/**
 * `/suscripcion/exportar-datos` — per-company data export (billing PR3b,
 * odd/tasks/billing-pr3b-export.md; shape of `/clientes/[id]/exportar-datos`). A thin
 * GET adapter: session → `withTenantTransaction` → server-side admin check
 * (`ROLES_ADMIN_ONLY`) → `exportarDatosEmpresa` → a ZIP of JSON files, built AFTER the
 * transaction closes (Judgment Day round-1: never hold the tx open while encoding).
 *
 * The export is ALWAYS allowed, even for a locked tenant (billing-feature.md D4:
 * per-company data export is in the "always allowed, even locked" list), so this route
 * passes no `suscripcion` option — reads stay open by design; the write gate does not
 * apply. Status mapping: no session 401 (`SESION_INVALIDA`); not an Administrador 403
 * (`EXPORTAR_DATOS_NO_AUTORIZADO`, checked before any read); any generation failure a
 * stable 500 (`EXPORTACION_FALLIDA`). The response is `Cache-Control: no-store`; the
 * file name carries the empresa id only.
 */

import { zipSync, type Zippable } from "fflate";
import { createClient } from "@/lib/supabase/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { tieneRolPermitidoEnTx } from "@/modules/tenant/infrastructure/usuario-repository";
import { ROLES_ADMIN_ONLY } from "@/modules/tenant/http/shared";
import { exportarDatosEmpresa } from "@/modules/suscripciones/application/exportar-datos-empresa";
import { nombreArchivoExportacionEmpresa } from "@/modules/suscripciones/domain/exportar-empresa";
import {
  EXPORTAR_DATOS_NO_AUTORIZADO,
  EXPORTACION_FALLIDA,
  SESION_INVALIDA,
  mensajeTransporte,
} from "@/modules/suscripciones/http/validations";

function respuestaError(code: string, status: number): Response {
  return Response.json(
    { ok: false, error: { code, message: mensajeTransporte(code) } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function jsonBytes(valor: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(valor, null, 2));
}

export async function GET(): Promise<Response> {
  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) return respuestaError(SESION_INVALIDA, 401);

  try {
    const resultado = await withTenantTransaction(ctx, async (tx) => {
      const admin = await tieneRolPermitidoEnTx(
        tx,
        ctx.usuarioId,
        ctx.empresaId,
        ROLES_ADMIN_ONLY,
      );
      if (!admin) return respuestaError(EXPORTAR_DATOS_NO_AUTORIZADO, 403);

      return exportarDatosEmpresa(tx, ctx);
    });
    if (resultado instanceof Response) return resultado;

    const { datasets } = resultado;

    const archivos: Zippable = {
      "manifest.json": jsonBytes(resultado.manifest),
      "empresa.json": jsonBytes({
        empresa: datasets.empresa,
        sucursales: datasets.sucursales,
        usuarios: datasets.usuarios,
      }),
      "clientes.json": jsonBytes(datasets.clientes),
      "proveedores.json": jsonBytes(datasets.proveedores),
      "productos.json": jsonBytes(datasets.productos),
      "categorias.json": jsonBytes(datasets.categorias),
      "ventas.json": jsonBytes(datasets.ventas),
      "detalles-venta.json": jsonBytes(datasets.detallesVenta),
      "facturas.json": jsonBytes(datasets.facturas),
      "notas-credito.json": jsonBytes(datasets.notasCredito),
      "notas-debito.json": jsonBytes(datasets.notasDebito),
      "inventario.json": jsonBytes(datasets.inventario),
      "cobros.json": jsonBytes(datasets.cobros),
      "compras.json": jsonBytes(datasets.compras),
      "movimientos-inventario.json": jsonBytes(datasets.movimientosInventario),
      "auditoria.json": jsonBytes(datasets.auditoria),
      "suscripcion.json": jsonBytes({
        suscripciones: datasets.suscripciones,
        eventosPaddle: datasets.eventosPaddle,
      }),
    };
    const zip = zipSync(archivos);

    return new Response(zip, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${nombreArchivoExportacionEmpresa(ctx.empresaId)}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    // Generation failure (a provisioning invariant or a DB error): stable boundary
    // code, no internals leaked to the client (AGENTS errors section) — but the cause
    // is logged server-side; a silent catch would make 500s undiagnosable.
    console.error("[suscripciones] exportación de datos falló:", error);
    return respuestaError(EXPORTACION_FALLIDA, 500);
  }
}
