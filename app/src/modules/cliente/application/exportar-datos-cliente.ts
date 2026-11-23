import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import type { ClienteResult } from "../domain/cliente";
import { messageFor, type ClienteErrorCode } from "../domain/errors";
import {
  FORMATO_EXPORTACION_CLIENTE,
  LIMITE_AUDITORIA_EXPORTACION,
  LIMITE_DOCUMENTOS_EXPORTACION,
  VERSION_EXPORTACION_CLIENTE,
  camposDeAuditoria,
  type DocumentoExportado,
  type ExportacionDatosCliente,
} from "../domain/exportacion-datos";
import {
  auditoriaParaExportarEnEmpresa,
  clienteParaExportarEnEmpresa,
  documentosParaExportarEnEmpresa,
  type DocumentoParaExportar,
} from "../infrastructure/cliente-repository";

export interface ExportarDatosClienteInput {
  readonly id: number;
}

export type ExportarDatosClienteResult = ClienteResult<ExportacionDatosCliente>;

function buildError(
  code: ClienteErrorCode,
): { ok: false; code: ClienteErrorCode; message: string } {
  return { ok: false, code, message: messageFor(code) };
}

function recortar<T>(filas: readonly T[], limite: number) {
  return { filas: filas.slice(0, limite), truncado: filas.length > limite };
}

function aDocumentoExportado(d: DocumentoParaExportar): DocumentoExportado {
  return {
    tipo: d.tipo,
    id: d.id,
    ncf: d.ncf,
    tipoNcf: d.tipoNcf,
    fecha: d.fecha.toISOString(),
    estado: d.estado,
    subtotal: d.subtotal,
    itbis: d.itbis,
    descuento: d.descuento,
    total: d.total,
  };
}

/**
 * Ley 172-13 access right (data-lifecycle S5): everything the system holds
 * about one client. A foreign-tenant id and the Consumidor Final row (no
 * personal data) both answer `CLIENTE_NO_ENCONTRADO`. Reads are capped
 * (`LIMITE_*`): each query asks for cap + 1 rows so `truncado` says honestly when
 * rows were left out. Admin-only authorization is enforced by the adapter inside
 * the same transaction; this use case only reads.
 */
export async function exportarDatosCliente(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: ExportarDatosClienteInput,
  ahora: Date = new Date(),
): Promise<ExportarDatosClienteResult> {
  const cliente = await clienteParaExportarEnEmpresa(tx, ctx.empresaId, input.id);
  if (cliente === null || cliente.esConsumidorFinal) {
    return buildError("CLIENTE_NO_ENCONTRADO");
  }

  const docs = await documentosParaExportarEnEmpresa(
    tx,
    ctx.empresaId,
    input.id,
    LIMITE_DOCUMENTOS_EXPORTACION + 1,
  );
  const auditoriaRows = await auditoriaParaExportarEnEmpresa(
    tx,
    ctx.empresaId,
    input.id,
    LIMITE_AUDITORIA_EXPORTACION + 1,
  );

  const ventas = recortar(docs.ventas, LIMITE_DOCUMENTOS_EXPORTACION);
  const facturas = recortar(docs.facturas, LIMITE_DOCUMENTOS_EXPORTACION);
  const notasCredito = recortar(docs.notasCredito, LIMITE_DOCUMENTOS_EXPORTACION);
  const notasDebito = recortar(docs.notasDebito, LIMITE_DOCUMENTOS_EXPORTACION);
  const auditoria = recortar(auditoriaRows, LIMITE_AUDITORIA_EXPORTACION);

  return {
    ok: true,
    data: {
      formato: FORMATO_EXPORTACION_CLIENTE,
      version: VERSION_EXPORTACION_CLIENTE,
      generadoEn: ahora.toISOString(),
      limites: {
        documentosPorTipo: LIMITE_DOCUMENTOS_EXPORTACION,
        auditoria: LIMITE_AUDITORIA_EXPORTACION,
      },
      truncado: {
        ventas: ventas.truncado,
        facturas: facturas.truncado,
        notasCredito: notasCredito.truncado,
        notasDebito: notasDebito.truncado,
        auditoria: auditoria.truncado,
      },
      cliente: {
        id: cliente.id,
        nombre: cliente.nombre,
        telefono: cliente.telefono,
        direccion: cliente.direccion,
        identificacionFiscal: cliente.identificacionFiscal,
        tipoCliente: cliente.tipoCliente,
        creditoHabilitado: cliente.creditoHabilitado,
        limiteCredito: cliente.limiteCredito,
        plazoCreditoDias: cliente.plazoCreditoDias,
        activo: cliente.activo,
        creadoEn: cliente.createdAt.toISOString(),
        actualizadoEn: cliente.updatedAt.toISOString(),
      },
      documentos: [
        ...ventas.filas,
        ...facturas.filas,
        ...notasCredito.filas,
        ...notasDebito.filas,
      ].map(aDocumentoExportado),
      auditoria: auditoria.filas.map((a) => ({
        id: a.id,
        accion: a.accion,
        fecha: a.fechaHora.toISOString(),
        campos: camposDeAuditoria(a.valorAnterior, a.valorNuevo),
        motivo: a.motivo,
      })),
    },
  };
}
