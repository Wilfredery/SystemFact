import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { LegalDocumentKey } from "@/modules/legal/domain/legal-documents";
import { esDocumentoLegal, type DocumentoAceptable } from "../domain/aceptacion-legal";

/** What this user accepted in this company. `empresaId` on every query (RLS is the second layer). */
export async function aceptacionesDeUsuarioEnTx(
  tx: PrismaTx,
  empresaId: number,
  usuarioId: number,
): Promise<readonly DocumentoAceptable[]> {
  const filas = await tx.usuarioAceptacion.findMany({
    where: { empresaId, usuarioId },
    select: { documento: true, version: true },
    take: 500,
  });
  return filas
    .filter((f): f is { documento: LegalDocumentKey; version: string } =>
      esDocumentoLegal(f.documento),
    )
    .map((f) => ({ documento: f.documento, version: f.version }));
}

/**
 * Inserts one acceptance; returns `true` when a row was written and `false` when that exact
 * (empresa, user, document, version) already existed (ON CONFLICT DO NOTHING: no UPDATE).
 */
export async function insertarAceptacionEnTx(
  tx: PrismaTx,
  empresaId: number,
  usuarioId: number,
  documento: LegalDocumentKey,
  version: string,
): Promise<boolean> {
  const { count } = await tx.usuarioAceptacion.createMany({
    data: [{ empresaId, usuarioId, documento, version }],
    skipDuplicates: true,
  });
  return count > 0;
}

/** Inserts many acceptances in ONE statement; returns how many rows were actually written. */
export async function insertarAceptacionesEnTx(
  tx: PrismaTx,
  empresaId: number,
  usuarioId: number,
  documentos: readonly DocumentoAceptable[],
): Promise<number> {
  if (documentos.length === 0) return 0;
  const { count } = await tx.usuarioAceptacion.createMany({
    data: documentos.map((d) => ({ empresaId, usuarioId, documento: d.documento, version: d.version })),
    skipDuplicates: true,
  });
  return count;
}
