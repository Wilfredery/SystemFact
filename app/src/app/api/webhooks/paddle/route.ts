/**
 * `/api/webhooks/paddle` — the ONLY authorized write context outside a tenant session
 * (odd/tasks/billing-feature.md v4 A3, billing PR2): Paddle posts subscription events here,
 * the route verifies the signature, then records/applies them in ONE bootstrap transaction.
 *
 * Fail-closed contract:
 *   - `PADDLE_WEBHOOK_SECRET` unset → 503 (the endpoint is inert until the owner wires
 *     Paddle; it never processes unsigned guesses);
 *   - invalid/expired signature → 401 `SUSCRIPCION_FIRMA_INVALIDA|EXPIRADA`;
 *   - unknown/unmapped events → RECORDED (EVENTO_PADDLE) with empresaId null, no ledger
 *     change, 200 (Paddle must not retry a delivered event we chose to ignore);
 *   - unknown empresa → 200 with a logged typed error? No: the event references a company
 *     we know nothing about — recorded and answered 200 with the error code in the body
 *     (retrying cannot fix it; the operator inspects EVENTO_PADDLE);
 *   - ledger errors → 500 (Paddle retries; the event id idempotency makes the retry safe).
 *
 * GET answers 405 (same posture as the CSP route: not a data source).
 */

import { serverEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { mapearEventoPaddle } from "@/modules/suscripciones/domain/mapeo-paddle";
import { verificarFirmaPaddle } from "@/modules/suscripciones/domain/firma-paddle";
import { registrarEventoPaddleEnTx } from "@/modules/suscripciones/application/registrar-evento-paddle";

const MAX_CUERPO_BYTES = 256 * 1024;

export async function POST(request: Request): Promise<Response> {
  const secreto = serverEnv.PADDLE_WEBHOOK_SECRET;
  if (secreto === undefined) {
    return Response.json(
      { code: "SUSCRIPCION_WEBHOOK_NO_CONFIGURADO" },
      { status: 503 },
    );
  }

  const firma = request.headers.get("paddle-signature");
  if (firma === null) {
    return Response.json({ code: "SUSCRIPCION_FIRMA_INVALIDA" }, { status: 401 });
  }

  const cuerpo = await request.text();
  if (cuerpo.length > MAX_CUERPO_BYTES) {
    return Response.json({ code: "SUSCRIPCION_WEBHOOK_SOBREDIMENSIONADO" }, { status: 413 });
  }

  const firmaOk = verificarFirmaPaddle({
    cuerpo,
    firmaHeader: firma,
    secreto,
    ahoraMs: Date.now(),
  });
  if (!firmaOk.ok) {
    return Response.json({ code: firmaOk.code }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(cuerpo) as unknown;
  } catch {
    // A signature-valid body we cannot parse is a Paddle-side surprise: record nothing,
    // answer 400 so their dashboard shows the failure.
    return Response.json({ code: "SUSCRIPCION_WEBHOOK_NO_PARSEABLE" }, { status: 400 });
  }

  const eventoExterno =
    (payload as { id?: unknown; event_id?: unknown })?.event_id ??
    (payload as { id?: unknown })?.id;
  const tipo = (payload as { event_type?: unknown })?.event_type;
  if (typeof eventoExterno !== "string" || typeof tipo !== "string") {
    return Response.json({ code: "SUSCRIPCION_WEBHOOK_NO_PARSEABLE" }, { status: 400 });
  }

  const mapeado = mapearEventoPaddle(eventoExterno, payload);

  const resultado = await prisma.$transaction(async (tx) => {
    // The bootstrap GUC is the ONLY key that opens the ledger for writes (SUSCRIPCION
    // policies + triggers); this route is its sole server-side entry point.
    await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
    return registrarEventoPaddleEnTx(tx, {
      eventoExterno,
      tipo,
      payload,
      mapeado,
      ahora: new Date(),
    });
  });

  if (!resultado.ok) {
    return Response.json({ code: resultado.code }, { status: 500 });
  }
  return Response.json(
    { ok: true, accion: resultado.accion },
    { status: 200 },
  );
}

export async function GET(): Promise<Response> {
  return Response.json({ code: "METODO_NO_PERMITIDO" }, { status: 405 });
}
