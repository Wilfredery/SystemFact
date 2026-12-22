/**
 * Inventario consulta route (wireframe `04-Inventario-Consulta`). Server component
 * shell: resolves the tenant context from the Supabase session and redirects to
 * `/login` when there is none, then reads the first page through the same
 * `consultarInventarioAction` the client island re-queries. Role gating lives in
 * the action, not here; a refusal is handed to the island as a visible message.
 */

import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import {
  consultarInventarioAction,
  obtenerPermisosInventarioAction,
} from "@/modules/inventario/http/actions";
import {
  InventarioScreen,
  type FiltrosInventario,
  type InventarioInicial,
} from "@/modules/inventario/ui/InventarioScreen";
import { TAMANO_PAGINA } from "@/modules/inventario/ui/paginacion";

type Param = string | string[] | undefined;

const ESTADOS = ["normal", "bajo_stock", "agotado"] as const;

function primero(valor: Param): string {
  return (Array.isArray(valor) ? valor[0] : valor) ?? "";
}

function enteroPositivo(valor: Param): number | null {
  const n = Number.parseInt(primero(valor), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export default async function InventarioPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, Param>>;
}) {
  const supabase = await createClient();
  const ctx = await getCurrentTenantContext(supabase);
  if (ctx === null) {
    redirect("/login");
  }

  const params = await searchParams;
  const page = enteroPositivo(params.page) ?? 1;
  const filtros: FiltrosInventario = {
    busqueda: primero(params.busqueda).trim().slice(0, 100),
    categoriaId: enteroPositivo(params.categoriaId),
    estado: ESTADOS.find((e) => e === primero(params.estado)) ?? null,
  };

  // Only the manage group sees the adjust and history links (one permission answer); hiding it is a courtesy, the
  // adjust page and the action both re-check on the server. A failed permission
  // call must never break the list: it just hides the link (deny by default).
  const [permisos, resultado] = await Promise.all([
    obtenerPermisosInventarioAction().catch(() => null),
    consultarInventarioAction({
      page,
      limit: TAMANO_PAGINA,
      ...(filtros.busqueda === "" ? {} : { busqueda: filtros.busqueda }),
      ...(filtros.categoriaId === null ? {} : { categoriaId: filtros.categoriaId }),
      ...(filtros.estado === null ? {} : { estado: filtros.estado }),
    }),
  ]);
  const puedeAjustar = permisos !== null && permisos.ok && permisos.data.puedeAjustar;
  const inicial: InventarioInicial = resultado.ok
    ? { ok: true, data: resultado.data }
    : { ok: false, message: resultado.error.message };

  return (
    <main className="w-full px-6 py-10 xl:px-10">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-ink">Inventario</h1>
        {puedeAjustar && (
          <div className="flex items-center gap-3">
            <Link
              href="/inventario/movimientos"
              className={"inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-link/40 bg-surface px-4 text-sm font-medium text-link whitespace-nowrap transition-colors outline-none hover:bg-link/10 focus-visible:ring-3 focus-visible:ring-link/50 select-none"}
            >
              Ver historial de movimientos
            </Link>
            <Link
              href="/inventario/ajuste"
              className={"inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg whitespace-nowrap transition-colors outline-none select-none hover:bg-accent/80 focus-visible:ring-3 focus-visible:ring-link/50"}
            >
              + Ajustar
            </Link>
          </div>
        )}
      </div>
      <InventarioScreen
        inicial={inicial}
        filtrosIniciales={filtros}
        puedeAjustar={puedeAjustar}
      />
    </main>
  );
}
