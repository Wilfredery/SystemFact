"use client";

/**
 * Client half of the terms gate. The authenticated layout cannot see the request path (Next
 * layouts do not receive it), so it passes the pending list here and the pure
 * `decidirGateAceptacion` decides with `usePathname()`. Exempt paths (the acceptance page itself,
 * /login, the legal pages) are never redirected, so there is no loop. While a redirect is
 * pending the protected content is not mounted.
 */

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  decidirGateAceptacion,
  type DocumentoAceptable,
} from "../domain/aceptacion-legal";

export function AceptacionGate({
  pendientes,
  children,
}: {
  readonly pendientes: readonly DocumentoAceptable[];
  readonly children: React.ReactNode;
}) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const destino = decidirGateAceptacion({
    pathname,
    search: search === "" ? "" : `?${search}`,
    pendientes,
  });

  useEffect(() => {
    if (destino !== null) router.replace(destino);
  }, [destino, router]);

  return destino === null ? <>{children}</> : null;
}
