import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Paddle webhook signature verification (odd/tasks/billing-feature.md v4 A3).
 *
 * Paddle signs webhooks with `Paddle-Signature: ts=<timestamp>;h1=<hmac>` (both orders
 * occur in the wild — the header is parsed by keys, not by position): HMAC-SHA256 over
 * `<ts>:<rawBody>` with the webhook secret. Replay protection: the signed timestamp must
 * be within the window of `ahoraMs` (default 5 minutes). Pure domain: the caller supplies
 * the raw body, header and secret; no fetch, no DB. timingSafeEqual for the comparison —
 * never a plain string equality on attacker-controlled input.
 */

export const VENTANA_REPLAY_MS = 5 * 60 * 1000;

export interface ResultadoFirma {
  readonly ok: boolean;
  readonly code?: "SUSCRIPCION_FIRMA_INVALIDA" | "SUSCRIPCION_FIRMA_EXPIRADA";
}

export function extraerFirmaPaddle(
  firmaHeader: string,
): { firma: string; ts: string } | null {
  let firma: string | null = null;
  let ts: string | null = null;
  for (const parte of firmaHeader.split(";")) {
    const [clave, valor] = parte.trim().split("=");
    if (clave === "h1" && valor) firma = valor;
    if (clave === "ts" && valor) ts = valor;
  }
  if (firma === null || ts === null || !/^\d+$/.test(ts)) return null;
  return { firma, ts };
}

function hmacSeguro(a: string, b: string): boolean {
  const aa = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (aa.length !== bb.length || aa.length === 0) return false;
  return timingSafeEqual(aa, bb);
}

export function verificarFirmaPaddle(input: {
  readonly cuerpo: string;
  readonly firmaHeader: string;
  readonly secreto: string;
  readonly ahoraMs: number;
  readonly ventanaMs?: number;
}): ResultadoFirma {
  const extraida = extraerFirmaPaddle(input.firmaHeader);
  if (extraida === null) {
    return { ok: false, code: "SUSCRIPCION_FIRMA_INVALIDA" };
  }

  const ventana = input.ventanaMs ?? VENTANA_REPLAY_MS;
  const tsMs = Number(extraida.ts) * 1000;
  if (!Number.isFinite(tsMs) || Math.abs(input.ahoraMs - tsMs) > ventana) {
    return { ok: false, code: "SUSCRIPCION_FIRMA_EXPIRADA" };
  }

  const esperada = createHmac("sha256", input.secreto)
    .update(`${extraida.ts}:${input.cuerpo}`)
    .digest("hex");
  if (!hmacSeguro(esperada, extraida.firma)) {
    return { ok: false, code: "SUSCRIPCION_FIRMA_INVALIDA" };
  }

  return { ok: true };
}
