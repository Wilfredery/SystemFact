/**
 * Public invoice read use case (factura-pdf-qr S4/S5/S6/S8).
 *
 * Order: verify the signed segment (NO database when it fails) → read inside
 * `withTenantTransaction(crearContextoPublico(...))` → validity (DB clock) → client
 * visibility → whitelist DTO. The transaction is closed before this returns.
 *
 * ONE failure shape `{ ok: false }` for every reason (bad link, not found, expired,
 * ANULADA/CANCELADA, anonymized client, inactive company, revoked, too many lines):
 * no oracle.
 */

import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { verificarSegmentoEnlace } from "@/modules/venta/domain/factura-enlace";
import { evaluarValidezEnlace } from "@/modules/venta/domain/factura-enlace-validez";
import {
  construirFacturaPublica,
  esClienteAnonimizado,
  type FacturaPublicaVista,
} from "@/modules/venta/domain/factura-publica";
import { leerFacturaPublicaEnTx } from "@/modules/venta/infrastructure/factura-publica-repository";
import { crearContextoPublico } from "@/modules/venta/application/contexto-publico";

export type ObtenerFacturaPublicaResultado =
  | { readonly ok: true; readonly vista: FacturaPublicaVista }
  | { readonly ok: false };

export interface ObtenerFacturaPublicaInput {
  readonly segmento: string;
  readonly claves: ReadonlyMap<string, Uint8Array>;
  /** Used only if the DB clock is unavailable (tests); the DB clock wins. */
  readonly ahoraFallback?: Date;
}

const FALLO: ObtenerFacturaPublicaResultado = { ok: false };

export async function obtenerFacturaPublica(
  input: ObtenerFacturaPublicaInput,
): Promise<ObtenerFacturaPublicaResultado> {
  const enlace = verificarSegmentoEnlace(input.segmento, input.claves);
  if (!enlace.ok) return FALLO;

  const leida = await withTenantTransaction(
    crearContextoPublico(enlace.empresaId, enlace.sucursalId),
    (tx) =>
      leerFacturaPublicaEnTx(tx, {
        empresaId: enlace.empresaId,
        sucursalId: enlace.sucursalId,
        facturaId: enlace.facturaId,
      }),
    { suscripcion: "omitir" },
  );
  if (leida === null) return FALLO;

  const fuente = leida.fuente;
  const ahora = leida.ahora ?? input.ahoraFallback;
  if (ahora === undefined) return FALLO; // no clock at all: fail closed
  const validez = evaluarValidezEnlace({
    fechaEmision: fuente.fechaEmision,
    ahora,
    estadoFactura: fuente.estado,
    empresaActiva: leida.empresaActiva,
    clienteAnonimizado: esClienteAnonimizado({
      telefono: fuente.cliente.telefono ?? null,
      direccion: fuente.cliente.direccion ?? null,
    }),
    revocadoPorAdmin: leida.revocado,
  });
  if (!validez.valido) return FALLO;

  const construida = construirFacturaPublica(fuente, ahora);
  if (!construida.ok) return FALLO;
  return { ok: true, vista: construida.data };
}
