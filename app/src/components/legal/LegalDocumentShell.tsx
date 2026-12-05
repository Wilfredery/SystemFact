import type { ReactNode } from "react";
import { LEGAL_DOCUMENTS, type LegalDocumentKey } from "@/modules/legal/domain/legal-documents";

/** "2026-11-22" -> "22/11/2026". Pure string work: no Date, so no timezone can shift the day. */
export function formatearFechaVigencia(iso: string): string {
  const [anio, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${anio}`;
}

/**
 * Common frame of a legal document: title, version and effective date (from the single
 * source of truth in the legal domain) and the sections as children.
 */
export function LegalDocumentShell({
  documento,
  titulo,
  children,
}: {
  readonly documento: LegalDocumentKey;
  readonly titulo: string;
  readonly children: ReactNode;
}) {
  const { version, vigenteDesde } = LEGAL_DOCUMENTS[documento];
  return (
    <article className="rounded-xl bg-surface p-8 ring-1 ring-line">
      <h1 className="text-2xl font-semibold text-ink">{titulo}</h1>
      <p className="mt-2 text-sm text-ink-muted">
        Versión {version} · Vigente desde {formatearFechaVigencia(vigenteDesde)}
      </p>
      <div className="mt-8 flex flex-col gap-8">{children}</div>
    </article>
  );
}

export function LegalSection({
  titulo,
  children,
}: {
  readonly titulo: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 text-sm leading-relaxed text-ink">
      <h2 className="text-lg font-semibold text-ink">{titulo}</h2>
      {children}
    </section>
  );
}
