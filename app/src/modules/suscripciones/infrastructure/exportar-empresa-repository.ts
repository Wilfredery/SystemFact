/**
 * Repository for the per-company data export (billing PR3b). Infrastructure may query
 * Prisma directly; every helper pins `empresaId` explicitly (defense in depth on top
 * of the RLS GUCs set by `withTenantTransaction`), projects an explicit `select` and
 * orders newest-first, so a capped export keeps the newest rows. Rows are serialized
 * to the domain export DTOs here: money as fixed-point strings, dates as UTC ISO-8601.
 *
 * Capping: every tenant-owned *dataset* is capped (`take`); `empresa` is a single row
 * and `sucursales` are uncapped by design — a company has a handful of branches, and
 * silently trimming them (no truncado flag) would corrupt the snapshot.
 *
 * Audit values NEVER leave the repository raw: they go through the auditoria module's
 * hard allowlist (`proyectarCambioAuditoria`), exactly like the audit screen.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { proyectarCambioAuditoria } from "@/modules/auditoria/domain/auditoria";
import {
  type FilaAuditoriaExportada,
  type FilaCategoriaExportada,
  type FilaClienteExportada,
  type FilaCobroExportada,
  type FilaCompraExportada,
  type FilaDetalleVentaExportada,
  type FilaEmpresaExportada,
  type FilaEventoPaddleExportada,
  type FilaFacturaExportada,
  type FilaInventarioExportada,
  type FilaMovimientoExportada,
  type FilaNotaExportada,
  type FilaProductoExportada,
  type FilaProveedorExportada,
  type FilaSucursalExportada,
  type FilaSuscripcionExportada,
  type FilaUsuarioExportada,
  type FilaVentaExportada,
} from "../domain/exportar-empresa";

function din(d: { toFixed: (n: number) => string }): string {
  return d.toFixed(2);
}

function dinOpcional(d: { toFixed: (n: number) => string } | null): string | null {
  return d === null ? null : d.toFixed(2);
}

function aFilaNotaExportada(n: {
  id: number;
  facturaOriginalId: number;
  sucursalId: number;
  clienteId: number;
  usuarioId: number;
  ncf: string;
  estado: string;
  motivo: string;
  monto: { toFixed: (n: number) => string };
  itbis: { toFixed: (n: number) => string };
  fechaEmision: Date;
}): FilaNotaExportada {
  return {
    id: n.id,
    facturaOriginalId: n.facturaOriginalId,
    sucursalId: n.sucursalId,
    clienteId: n.clienteId,
    usuarioId: n.usuarioId,
    ncf: n.ncf,
    estado: n.estado,
    motivo: n.motivo,
    monto: din(n.monto),
    itbis: din(n.itbis),
    fechaEmision: n.fechaEmision.toISOString(),
  };
}

export async function empresaParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
): Promise<FilaEmpresaExportada | null> {
  const e = await tx.empresa.findUnique({
    where: { id: empresaId },
    select: {
      id: true,
      nombreComercial: true,
      rnc: true,
      codigo: true,
      razonSocial: true,
      direccionFiscal: true,
      telefono: true,
      correo: true,
      regimenFiscal: true,
      activa: true,
      facturaAutomatica: true,
      createdAt: true,
    },
  });
  if (e === null) return null;
  return {
    id: e.id,
    nombreComercial: e.nombreComercial,
    rnc: e.rnc,
    codigo: e.codigo,
    razonSocial: e.razonSocial,
    direccionFiscal: e.direccionFiscal,
    telefono: e.telefono,
    correo: e.correo,
    regimenFiscal: e.regimenFiscal,
    activa: e.activa,
    facturaAutomatica: e.facturaAutomatica,
    creadoEn: e.createdAt.toISOString(),
  };
}

// Uncapped by design: see the file header (bounded by business reality, no truncado flag).
export async function sucursalesParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
): Promise<FilaSucursalExportada[]> {
  const rows = await tx.sucursal.findMany({
    where: { empresaId },
    select: { id: true, nombre: true, direccion: true, telefono: true, activa: true, createdAt: true },
    orderBy: { id: "asc" },
  });
  return rows.map((s) => ({
    id: s.id,
    nombre: s.nombre,
    direccion: s.direccion,
    telefono: s.telefono,
    activa: s.activa,
    creadoEn: s.createdAt.toISOString(),
  }));
}

export async function usuariosParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaUsuarioExportada[]> {
  const rows = await tx.usuario.findMany({
    where: { empresaId },
    select: {
      id: true,
      nombre: true,
      nombreUsuario: true,
      sucursalId: true,
      email: true,
      activo: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((u) => ({
    id: u.id,
    nombre: u.nombre,
    nombreUsuario: u.nombreUsuario,
    sucursalId: u.sucursalId,
    email: u.email,
    activo: u.activo,
    creadoEn: u.createdAt.toISOString(),
  }));
}

export async function clientesParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaClienteExportada[]> {
  const rows = await tx.cliente.findMany({
    where: { empresaId },
    select: {
      id: true,
      nombre: true,
      telefono: true,
      direccion: true,
      identificacionFiscal: true,
      tipoCliente: true,
      esConsumidorFinal: true,
      creditoHabilitado: true,
      limiteCredito: true,
      plazoCreditoDias: true,
      activo: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((c) => ({
    id: c.id,
    nombre: c.nombre,
    telefono: c.telefono,
    direccion: c.direccion,
    identificacionFiscal: c.identificacionFiscal,
    tipoCliente: c.tipoCliente,
    esConsumidorFinal: c.esConsumidorFinal,
    creditoHabilitado: c.creditoHabilitado,
    limiteCredito: din(c.limiteCredito),
    plazoCreditoDias: c.plazoCreditoDias,
    activo: c.activo,
    creadoEn: c.createdAt.toISOString(),
  }));
}

export async function proveedoresParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaProveedorExportada[]> {
  const rows = await tx.proveedor.findMany({
    where: { empresaId },
    select: {
      id: true,
      nombre: true,
      contacto: true,
      telefono: true,
      rnc: true,
      tipoProveedor: true,
      tipoPersona: true,
      activo: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    contacto: p.contacto,
    telefono: p.telefono,
    rnc: p.rnc,
    tipoProveedor: p.tipoProveedor,
    tipoPersona: p.tipoPersona,
    activo: p.activo,
    creadoEn: p.createdAt.toISOString(),
  }));
}

export async function productosParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaProductoExportada[]> {
  const rows = await tx.producto.findMany({
    where: { empresaId },
    select: {
      id: true,
      categoriaId: true,
      nombre: true,
      codigo: true,
      codigoBarras: true,
      unidadMedida: true,
      unidadEmpaque: true,
      stockMinimo: true,
      descripcion: true,
      precioCompra: true,
      precioVenta: true,
      costoPromedio: true,
      margenPorcentaje: true,
      tasaItbis: true,
      activo: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((p) => ({
    id: p.id,
    categoriaId: p.categoriaId,
    nombre: p.nombre,
    codigo: p.codigo,
    codigoBarras: p.codigoBarras,
    unidadMedida: p.unidadMedida,
    unidadEmpaque: p.unidadEmpaque,
    stockMinimo: p.stockMinimo,
    descripcion: p.descripcion,
    precioCompra: din(p.precioCompra),
    precioVenta: din(p.precioVenta),
    costoPromedio: din(p.costoPromedio),
    margenPorcentaje: dinOpcional(p.margenPorcentaje),
    tasaItbis: din(p.tasaItbis),
    activo: p.activo,
    creadoEn: p.createdAt.toISOString(),
  }));
}

export async function categoriasParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaCategoriaExportada[]> {
  const rows = await tx.categoria.findMany({
    where: { empresaId },
    select: { id: true, nombre: true, activa: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((c) => ({
    id: c.id,
    nombre: c.nombre,
    activa: c.activa,
    creadoEn: c.createdAt.toISOString(),
  }));
}

export async function detallesVentaParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaDetalleVentaExportada[]> {
  const rows = await tx.detalleVenta.findMany({
    where: { venta: { empresaId } },
    select: {
      id: true,
      ventaId: true,
      productoId: true,
      cantidad: true,
      precioUnitario: true,
      descuentoLinea: true,
      descuentoTipo: true,
      tasaItbis: true,
      itbisLinea: true,
      subtotalLinea: true,
    },
    orderBy: [{ id: "desc" }],
    take,
  });
  return rows.map((d) => ({
    id: d.id,
    ventaId: d.ventaId,
    productoId: d.productoId,
    cantidad: d.cantidad.toFixed(3),
    precioUnitario: din(d.precioUnitario),
    descuentoLinea: din(d.descuentoLinea),
    descuentoTipo: d.descuentoTipo,
    tasaItbis: din(d.tasaItbis),
    itbisLinea: din(d.itbisLinea),
    subtotalLinea: din(d.subtotalLinea),
  }));
}

export async function notasCreditoParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaNotaExportada[]> {
  const rows = await tx.notaCredito.findMany({
    where: { empresaId },
    select: {
      id: true,
      facturaOriginalId: true,
      sucursalId: true,
      clienteId: true,
      usuarioId: true,
      ncf: true,
      estado: true,
      motivo: true,
      monto: true,
      itbis: true,
      fechaEmision: true,
    },
    orderBy: [{ fechaEmision: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map(aFilaNotaExportada);
}

export async function notasDebitoParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaNotaExportada[]> {
  const rows = await tx.notaDebito.findMany({
    where: { empresaId },
    select: {
      id: true,
      facturaOriginalId: true,
      sucursalId: true,
      clienteId: true,
      usuarioId: true,
      ncf: true,
      estado: true,
      motivo: true,
      monto: true,
      itbis: true,
      fechaEmision: true,
    },
    orderBy: [{ fechaEmision: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map(aFilaNotaExportada);
}

/** Current stock per branch (the movement trail is exported separately). */
export async function inventarioParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaInventarioExportada[]> {
  const rows = await tx.inventario.findMany({
    where: { sucursal: { empresaId } },
    select: { id: true, sucursalId: true, productoId: true, cantidad: true, updatedAt: true },
    orderBy: [{ id: "desc" }],
    take,
  });
  return rows.map((i) => ({
    id: i.id,
    sucursalId: i.sucursalId,
    productoId: i.productoId,
    cantidad: i.cantidad.toFixed(3),
    actualizadoEn: i.updatedAt.toISOString(),
  }));
}

export async function ventasParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaVentaExportada[]> {
  const rows = await tx.venta.findMany({
    where: { empresaId },
    select: {
      id: true,
      sucursalId: true,
      usuarioId: true,
      clienteId: true,
      fecha: true,
      estado: true,
      subtotal: true,
      descuento: true,
      descuentoTipo: true,
      itbis: true,
      total: true,
    },
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((v) => ({
    id: v.id,
    sucursalId: v.sucursalId,
    usuarioId: v.usuarioId,
    clienteId: v.clienteId,
    fecha: v.fecha.toISOString(),
    estado: v.estado,
    subtotal: din(v.subtotal),
    descuento: din(v.descuento),
    descuentoTipo: v.descuentoTipo,
    itbis: din(v.itbis),
    total: din(v.total),
  }));
}

export async function facturasParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaFacturaExportada[]> {
  const rows = await tx.factura.findMany({
    where: { empresaId },
    select: {
      id: true,
      ventaId: true,
      tipoNcf: true,
      ncf: true,
      correlativoInterno: true,
      estado: true,
      subtotalGravado: true,
      itbis: true,
      subtotalExento: true,
      descuento: true,
      total: true,
      fechaEmision: true,
    },
    orderBy: [{ fechaEmision: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((f) => ({
    id: f.id,
    ventaId: f.ventaId,
    tipoNcf: f.tipoNcf,
    ncf: f.ncf,
    correlativoInterno: f.correlativoInterno,
    estado: f.estado,
    subtotalGravado: din(f.subtotalGravado),
    itbis: din(f.itbis),
    subtotalExento: din(f.subtotalExento),
    descuento: din(f.descuento),
    total: din(f.total),
    fechaEmision: f.fechaEmision.toISOString(),
  }));
}

export async function cobrosParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaCobroExportada[]> {
  const rows = await tx.pago.findMany({
    where: { empresaId },
    select: {
      id: true,
      facturaId: true,
      sucursalId: true,
      usuarioId: true,
      metodoPago: true,
      monto: true,
      fecha: true,
      estado: true,
      tipo: true,
      correlativoRecibo: true,
      referencia: true,
    },
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((p) => ({
    id: p.id,
    facturaId: p.facturaId,
    sucursalId: p.sucursalId,
    usuarioId: p.usuarioId,
    metodoPago: p.metodoPago,
    monto: din(p.monto),
    fecha: p.fecha.toISOString(),
    estado: p.estado,
    tipo: p.tipo,
    correlativoRecibo: p.correlativoRecibo,
    referencia: p.referencia,
  }));
}

export async function comprasParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaCompraExportada[]> {
  const rows = await tx.compra.findMany({
    where: { empresaId },
    select: {
      id: true,
      sucursalId: true,
      proveedorId: true,
      usuarioId: true,
      tipoNcf: true,
      ncf: true,
      correlativoInterno: true,
      tipoCompra: true,
      estado: true,
      subtotal: true,
      subtotalGravado: true,
      itbis: true,
      subtotalExento: true,
      retencionIsr: true,
      retencionItbis: true,
      total: true,
      fecha: true,
    },
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((c) => ({
    id: c.id,
    sucursalId: c.sucursalId,
    proveedorId: c.proveedorId,
    usuarioId: c.usuarioId,
    tipoNcf: c.tipoNcf,
    ncf: c.ncf,
    correlativoInterno: c.correlativoInterno,
    tipoCompra: c.tipoCompra,
    estado: c.estado,
    subtotal: din(c.subtotal),
    subtotalGravado: din(c.subtotalGravado),
    itbis: din(c.itbis),
    subtotalExento: din(c.subtotalExento),
    retencionIsr: din(c.retencionIsr),
    retencionItbis: din(c.retencionItbis),
    total: din(c.total),
    fecha: c.fecha.toISOString(),
  }));
}

/** Movimientos belong to an INVENTARIO, which scopes through its SUCURSAL. */
export async function movimientosParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaMovimientoExportada[]> {
  const rows = await tx.movimientoInventario.findMany({
    where: { inventario: { sucursal: { empresaId } } },
    select: {
      id: true,
      inventarioId: true,
      ventaId: true,
      compraId: true,
      notaCreditoId: true,
      tipoMovimiento: true,
      motivo: true,
      cantidadMovida: true,
      cantidadAnterior: true,
      cantidadNueva: true,
      usuarioId: true,
      fecha: true,
    },
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((m) => ({
    id: m.id,
    inventarioId: m.inventarioId,
    ventaId: m.ventaId,
    compraId: m.compraId,
    notaCreditoId: m.notaCreditoId,
    tipoMovimiento: m.tipoMovimiento,
    motivo: m.motivo,
    cantidadMovida: m.cantidadMovida.toFixed(3),
    cantidadAnterior: m.cantidadAnterior.toFixed(3),
    cantidadNueva: m.cantidadNueva.toFixed(3),
    usuarioId: m.usuarioId,
    fecha: m.fecha.toISOString(),
  }));
}

export async function auditoriaParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaAuditoriaExportada[]> {
  const rows = await tx.movimientoAuditoria.findMany({
    where: { empresaId },
    select: {
      id: true,
      sucursalId: true,
      usuarioId: true,
      fechaHora: true,
      accion: true,
      entidad: true,
      idEntidad: true,
      valorAnterior: true,
      valorNuevo: true,
      motivo: true,
    },
    orderBy: [{ fechaHora: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((a) => ({
    id: a.id,
    sucursalId: a.sucursalId,
    usuarioId: a.usuarioId,
    fechaHora: a.fechaHora.toISOString(),
    accion: a.accion,
    entidad: a.entidad,
    idEntidad: a.idEntidad,
    // Hard allowlist, same as the audit screen: raw values never leave here.
    cambio: proyectarCambioAuditoria({
      entidad: a.entidad,
      accion: a.accion,
      valorAnterior: a.valorAnterior,
      valorNuevo: a.valorNuevo,
    }),
    motivo: a.motivo,
  }));
}

export async function suscripcionesParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaSuscripcionExportada[]> {
  const rows = await tx.suscripcion.findMany({
    where: { empresaId },
    select: { id: true, estado: true, plan: true, inicio: true, trialFin: true, fin: true, closedAt: true },
    orderBy: [{ inicio: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((s) => ({
    id: s.id,
    estado: s.estado,
    plan: s.plan,
    inicio: s.inicio.toISOString(),
    trialFin: s.trialFin?.toISOString() ?? null,
    fin: s.fin?.toISOString() ?? null,
    closedAt: s.closedAt?.toISOString() ?? null,
  }));
}

export async function eventosPaddleParaExportarEnEmpresa(
  tx: PrismaTx,
  empresaId: number,
  take: number,
): Promise<FilaEventoPaddleExportada[]> {
  const rows = await tx.eventoPaddle.findMany({
    where: { empresaId },
    select: { id: true, eventoExterno: true, tipo: true, payload: true, recibidoEn: true },
    orderBy: [{ recibidoEn: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map((e) => ({
    id: e.id,
    eventoExterno: e.eventoExterno,
    tipo: e.tipo,
    payload: e.payload,
    recibidoEn: e.recibidoEn.toISOString(),
  }));
}
