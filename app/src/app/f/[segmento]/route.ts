/**
 * `/f/<segmento>` — the public, login-less invoice PDF (factura-pdf-qr T5; S4, S5, S6, S9, S11, S13c).
 *
 * The 80mm receipt QR points here. The segment is an HMAC-signed bearer link
 * (`<v>.<empresaId>.<sucursalId>.<facturaId>.<mac>`); `obtenerFacturaPublica` verifies it BEFORE any
 * database call, reads through the tenant transaction with the public ctx, and closes that
 * transaction before returning. Only then is the PDF generated (no pool connection held during pdfkit).
 *
 * ONE generic 404 for every failure — flag off, misconfigured keys, bad/forged/expired/revoked link,
 * database error or timeout (a 500 would be an oracle, L10a), PDF failure. Same status, body and
 * headers (incl. `no-store` and `noindex`), so no cause can be told apart from outside.
 *
 * Never logged: the raw segment, any URL, any key. The only log lines are structured and carry a
 * closed code (config problem, or an unexpected internal error class without its message).
 *
 * Env (see `@/lib/factura-enlace-config`): `FACTURA_PDF_PUBLICO` (default OFF, exactly "true"
 * enables), `FACTURA_LINK_KEY_VERSION`, `FACTURA_LINK_KEY_<ID>`, optional
 * `FACTURA_LINK_KEY_PREVIOUS_VERSION`. A Vercel Firewall rate-limit rule on `/f/*` is a PRECONDITION
 * to turn the flag on (S9/S13d). The proxy lets `/f/*` through without any session work.
 *
 * `obtenerFacturaPublica` is NEVER given `ahoraFallback`: validity uses the DB clock only (S6).
 */

import { cargarConfigEnlace } from "@/lib/factura-enlace-config";
import { obtenerFacturaPublica } from "@/modules/venta/application/obtener-factura-publica";
import { generarPdfFacturaPublica } from "@/modules/venta/infrastructure/factura-publica-pdf";

// pdfkit needs Node streams: the route must run on the Node runtime.
export const runtime = "nodejs";
// Per-request validity (DB clock, revocation): never cached.
export const dynamic = "force-dynamic";

const CABECERAS_SEGURIDAD: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
};

/** The single failure response. A fresh instance each time, always byte-identical. */
function noEncontrada(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { ...CABECERAS_SEGURIDAD, "Content-Type": "text/plain; charset=utf-8" },
  });
}

function registrarError(evento: string, detalle: Record<string, string>): void {
  console.error(JSON.stringify({ nivel: "error", evento, ...detalle }));
}

/** Error class name only: messages can embed the segment or connection strings. */
function claseDeError(error: unknown): string {
  return error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.name) ? error.name : "desconocido";
}

export async function GET(
  _request: Request,
  contexto: { params: Promise<{ segmento: string }> },
): Promise<Response> {
  const config = cargarConfigEnlace();
  if (config.estado === "desactivado") return noEncontrada();
  if (config.estado === "mal_configurado") {
    registrarError("factura_enlace_config_invalida", { motivo: config.motivo });
    return noEncontrada();
  }

  try {
    const { segmento } = await contexto.params;
    const resultado = await obtenerFacturaPublica({ segmento, claves: config.claves });
    if (!resultado.ok) return noEncontrada();

    // The transaction is closed by now: generating the PDF holds no pool connection.
    const pdf = await generarPdfFacturaPublica(resultado.vista);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        ...CABECERAS_SEGURIDAD,
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="factura.pdf"',
      },
    });
  } catch (error) {
    registrarError("factura_publica_error_interno", { clase: claseDeError(error) });
    return noEncontrada();
  }
}
