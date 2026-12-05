import type { Metadata } from "next";
import Link from "next/link";
import { AceptarTerminosForm } from "@/modules/auth/ui/AceptarTerminosForm";
import { aceptarTerminosAction } from "@/modules/auth/http/actions.aceptacion";
import { sanearDestino } from "@/modules/auth/domain/aceptacion-legal";
import { LEGAL_DOCUMENTS } from "@/modules/legal/domain/legal-documents";

export const metadata: Metadata = { title: "Aceptar términos — SystemFact" };

export default async function AceptarTerminosPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const destino = sanearDestino(Array.isArray(next) ? next[0] : next);

  return (
    <div className="mx-auto flex max-w-lg flex-1 flex-col gap-6 px-4 py-12">
      <h1 className="text-2xl font-bold text-ink">Antes de continuar</h1>
      <p className="text-sm text-ink">
        Para usar SystemFact debes leer y aceptar la{" "}
        <Link href={LEGAL_DOCUMENTS.privacidad.path} className="underline" target="_blank">
          Política de privacidad
        </Link>{" "}
        y los{" "}
        <Link href={LEGAL_DOCUMENTS.terminos.path} className="underline" target="_blank">
          Términos de uso
        </Link>
        . Solo te lo pediremos de nuevo si cambian.
      </p>
      <AceptarTerminosForm destino={destino} action={aceptarTerminosAction} />
    </div>
  );
}
