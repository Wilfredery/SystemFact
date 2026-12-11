/**
 * Per-company data export use case (billing PR3b, odd/tasks/billing-pr3b-export.md).
 * Pure assembly: runs the capped repository reads inside the caller's transaction and
 * builds the manifest (counts + honest `truncado` flags). Admin-only authorization is
 * the adapter's job inside the same transaction; this use case only reads and NEVER
 * gates on subscription state (billing-feature.md D4: export is always allowed, even
 * locked).
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  FORMATO_EXPORTACION_EMPRESA,
  LIMITE_EXPORTACION_EMPRESA,
  VERSION_EXPORTACION_EMPRESA,
  type ClaveTruncadaExportacionEmpresa,
  type ExportacionEmpresa,
  type ManifestExportacionEmpresa,
} from "../domain/exportar-empresa";
import {
  auditoriaParaExportarEnEmpresa,
  categoriasParaExportarEnEmpresa,
  clientesParaExportarEnEmpresa,
  cobrosParaExportarEnEmpresa,
  comprasParaExportarEnEmpresa,
  detallesVentaParaExportarEnEmpresa,
  empresaParaExportarEnEmpresa,
  eventosPaddleParaExportarEnEmpresa,
  facturasParaExportarEnEmpresa,
  inventarioParaExportarEnEmpresa,
  movimientosParaExportarEnEmpresa,
  notasCreditoParaExportarEnEmpresa,
  notasDebitoParaExportarEnEmpresa,
  productosParaExportarEnEmpresa,
  proveedoresParaExportarEnEmpresa,
  sucursalesParaExportarEnEmpresa,
  suscripcionesParaExportarEnEmpresa,
  usuariosParaExportarEnEmpresa,
  ventasParaExportarEnEmpresa,
} from "../infrastructure/exportar-empresa-repository";

function recortar<T>(filas: readonly T[], limite: number) {
  return { filas: filas.slice(0, limite), truncado: filas.length > limite };
}

export async function exportarDatosEmpresa(
  tx: PrismaTx,
  ctx: TenantCtx,
  ahora: Date = new Date(),
): Promise<ExportacionEmpresa> {
  const limite = LIMITE_EXPORTACION_EMPRESA;

  const empresa = await empresaParaExportarEnEmpresa(tx, ctx.empresaId);
  // Invariant, not a business case: the session empresa always exists (RLS GUCs +
  // provisioning). A null here is a provisioning bug — fail closed (D4 precedent).
  if (empresa === null) {
    throw new Error("invariante: la empresa de la sesión no existe");
  }

  const [sucursales, usuarios, clientes, proveedores, productos, categorias] =
    await Promise.all([
      sucursalesParaExportarEnEmpresa(tx, ctx.empresaId),
      usuariosParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      clientesParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      proveedoresParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      productosParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      categoriasParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
    ]);

  const [ventas, detallesVenta, facturas, notasCredito, notasDebito, inventario] =
    await Promise.all([
      ventasParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      detallesVentaParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      facturasParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      notasCreditoParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      notasDebitoParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
      inventarioParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
    ]);

  const [cobros, compras, movimientos, auditoria] = await Promise.all([
    cobrosParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
    comprasParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
    movimientosParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
    auditoriaParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
  ]);

  const [suscripciones, eventosPaddle] = await Promise.all([
    suscripcionesParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
    eventosPaddleParaExportarEnEmpresa(tx, ctx.empresaId, limite + 1),
  ]);

  const recortes = {
    usuarios: recortar(usuarios, limite),
    clientes: recortar(clientes, limite),
    proveedores: recortar(proveedores, limite),
    productos: recortar(productos, limite),
    categorias: recortar(categorias, limite),
    ventas: recortar(ventas, limite),
    detallesVenta: recortar(detallesVenta, limite),
    facturas: recortar(facturas, limite),
    notasCredito: recortar(notasCredito, limite),
    notasDebito: recortar(notasDebito, limite),
    inventario: recortar(inventario, limite),
    cobros: recortar(cobros, limite),
    compras: recortar(compras, limite),
    movimientosInventario: recortar(movimientos, limite),
    auditoria: recortar(auditoria, limite),
    suscripciones: recortar(suscripciones, limite),
    eventosPaddle: recortar(eventosPaddle, limite),
  } satisfies Record<ClaveTruncadaExportacionEmpresa, ReturnType<typeof recortar>>;

  const truncado = {} as ManifestExportacionEmpresa["truncado"];
  const conteos = {} as ManifestExportacionEmpresa["conteos"];
  for (const clave of Object.keys(recortes) as ClaveTruncadaExportacionEmpresa[]) {
    truncado[clave] = recortes[clave].truncado;
    conteos[clave] = recortes[clave].filas.length;
  }

  return {
    manifest: {
      formato: FORMATO_EXPORTACION_EMPRESA,
      version: VERSION_EXPORTACION_EMPRESA,
      generadoEn: ahora.toISOString(),
      empresaId: ctx.empresaId,
      limitePorDataset: limite,
      truncado,
      conteos,
    },
    datasets: {
      empresa,
      sucursales,
      usuarios: recortes.usuarios.filas,
      clientes: recortes.clientes.filas,
      proveedores: recortes.proveedores.filas,
      productos: recortes.productos.filas,
      categorias: recortes.categorias.filas,
      ventas: recortes.ventas.filas,
      detallesVenta: recortes.detallesVenta.filas,
      facturas: recortes.facturas.filas,
      notasCredito: recortes.notasCredito.filas,
      notasDebito: recortes.notasDebito.filas,
      inventario: recortes.inventario.filas,
      cobros: recortes.cobros.filas,
      compras: recortes.compras.filas,
      movimientosInventario: recortes.movimientosInventario.filas,
      auditoria: recortes.auditoria.filas,
      suscripciones: recortes.suscripciones.filas,
      eventosPaddle: recortes.eventosPaddle.filas,
    },
  };
}
