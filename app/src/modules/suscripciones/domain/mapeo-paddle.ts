/**
 * Narrow, typed mapping of a VERIFIED Paddle webhook payload (odd/tasks/billing-feature.md
 * v4 A3). The webhook route records EVERY event in EVENTO_PADDLE for idempotency and
 * audit, but only the mapped shapes change the ledger: an unknown event_type, a missing
 * custom_data or an unpublished plan are recorded and IGNORED (return null) — a Paddle
 * schema change must never invent subscription state. Pure domain.
 */

export interface EventoPaddleMapeado {
  readonly eventoExterno: string;
  readonly tipo: "subscription_activated" | "subscription_canceled";
  readonly empresaCodigo: string;
  readonly plan: "MENSUAL" | "ANUAL";
  /** Paddle's current_billing_period.ends_at (activation) — the paid-period end. */
  readonly fin: string | null;
  /** Paddle's canceled_at (cancellation). */
  readonly canceledAt: string | null;
}

const TIPOS = new Set(["subscription_activated", "subscription_canceled"]);
const PLANES = new Set(["MENSUAL", "ANUAL"]);

interface PaddleBody {
  event_type?: unknown;
  data?: {
    custom_data?: { empresaCodigo?: unknown; plan?: unknown };
    current_billing_period?: { ends_at?: unknown };
    canceled_at?: unknown;
  };
}

function esTexto(valor: unknown, largo = 100): valor is string {
  return typeof valor === "string" && valor.length > 0 && valor.length <= largo;
}

/**
 * @returns the mapped event, or null when the payload must be recorded but ignored.
 */
export function mapearEventoPaddle(
  eventoExterno: string,
  payload: unknown,
): EventoPaddleMapeado | null {
  const cuerpo = payload as PaddleBody | null;
  const tipo = cuerpo?.event_type;
  if (typeof tipo !== "string" || !TIPOS.has(tipo)) return null;

  const data = cuerpo?.data;
  const custom = data?.custom_data;
  if (custom === undefined || custom === null) return null;

  const empresaCodigo = custom.empresaCodigo;
  const plan = custom.plan;
  if (!esTexto(empresaCodigo) || !esTexto(plan) || !PLANES.has(plan)) return null;

  const endsAt = data?.current_billing_period?.ends_at;
  const canceledAt = data?.canceled_at;
  if (tipo === "subscription_activated" && !esTexto(endsAt, 64)) return null;
  if (tipo === "subscription_canceled" && !esTexto(canceledAt, 64)) return null;

  return {
    eventoExterno,
    tipo: tipo as "subscription_activated" | "subscription_canceled",
    empresaCodigo,
    plan: plan as "MENSUAL" | "ANUAL",
    fin: tipo === "subscription_activated" ? (endsAt as string) : null,
    canceledAt: tipo === "subscription_canceled" ? (canceledAt as string) : null,
  };
}
