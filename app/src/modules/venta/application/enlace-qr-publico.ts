/**
 * Server-side minting of the public receipt QR link (factura-pdf-qr T6, S3/S4/S11).
 *
 * Pure: takes the already loaded config and canonical origin. The signing key never leaves
 * this function — the only output is the final absolute URL string. ANY problem (flag off,
 * bad key config, missing/invalid origin, minting error) returns `null`, which makes the
 * receipt keep its old authenticated QR; an unsigned or partial link is never returned.
 */

import { normalizarOrigenPublico, type ConfigEnlace } from "@/lib/factura-enlace-config";
import {
  construirRutaEnlace,
  construirSegmentoEnlace,
} from "@/modules/venta/domain/factura-enlace";

export interface EntradaEnlaceQrPublico {
  readonly config: ConfigEnlace;
  readonly origen: string | null | undefined;
  readonly empresaId: number;
  readonly sucursalId: number;
  readonly facturaId: number;
}

export function construirEnlaceQrPublico(entrada: EntradaEnlaceQrPublico): string | null {
  if (entrada.config.estado !== "activo") return null;
  const origen = normalizarOrigenPublico(entrada.origen);
  if (origen === null) return null;
  const clave = entrada.config.claves.get(entrada.config.versionActual);
  if (clave === undefined) return null;
  try {
    const segmento = construirSegmentoEnlace(
      {
        version: entrada.config.versionActual,
        empresaId: entrada.empresaId,
        sucursalId: entrada.sucursalId,
        facturaId: entrada.facturaId,
      },
      clave,
    );
    return `${origen}${construirRutaEnlace(segmento)}`;
  } catch {
    return null;
  }
}
