import { mapearEventoPaddle } from "./mapeo-paddle";

/**
 * odd/tasks/billing-feature.md v4 A3: map a verified Paddle webhook payload into the
 * narrow typed event the ledger understands. Unknown shapes are RECORDED but never
 * applied (the mapper returns null): a Paddle schema change must never invent state.
 * Pure domain; the caller already verified the signature.
 */

const EVENTO_ID = "evt_01hgxyz";

describe("mapearEventoPaddle", () => {
  it("maps subscription_activated with custom_data empresa + plan and the period end", () => {
    const evento = mapearEventoPaddle(EVENTO_ID, {
      event_type: "subscription_activated",
      occurred_at: "2026-12-11T01:00:00Z",
      data: {
        id: "sub_123",
        status: "active",
        custom_data: { empresaCodigo: "DEMO", plan: "MENSUAL" },
        current_billing_period: { starts_at: "2026-12-11T00:00:00Z", ends_at: "2027-01-11T00:00:00Z" },
      },
    });
    expect(evento).toEqual({
      eventoExterno: EVENTO_ID,
      tipo: "subscription_activated",
      empresaCodigo: "DEMO",
      plan: "MENSUAL",
      fin: "2027-01-11T00:00:00Z",
      canceledAt: null,
    });
  });

  it("maps subscription_canceled with its canceled_at", () => {
    const evento = mapearEventoPaddle(EVENTO_ID, {
      event_type: "subscription_canceled",
      occurred_at: "2026-12-11T01:00:00Z",
      data: {
        id: "sub_123",
        status: "canceled",
        canceled_at: "2026-12-11T00:30:00Z",
        custom_data: { empresaCodigo: "DEMO", plan: "ANUAL" },
      },
    });
    expect(evento?.tipo).toBe("subscription_canceled");
    expect(evento?.canceledAt).toBe("2026-12-11T00:30:00Z");
    expect(evento?.plan).toBe("ANUAL");
  });

  it("returns null for an unknown event_type (recorded, never applied)", () => {
    expect(mapearEventoPaddle(EVENTO_ID, { event_type: "something_new" })).toBeNull();
  });

  it("returns null when the event carries no usable empresa custom_data", () => {
    expect(
      mapearEventoPaddle(EVENTO_ID, {
        event_type: "subscription_activated",
        data: { id: "sub_123", status: "active" },
      }),
    ).toBeNull();
  });

  it("returns null when the plan is not one of the two published plans", () => {
    expect(
      mapearEventoPaddle(EVENTO_ID, {
        event_type: "subscription_activated",
        data: {
          id: "sub_123",
          status: "active",
          custom_data: { empresaCodigo: "DEMO", plan: "TRIMESTRAL" },
        },
      }),
    ).toBeNull();
  });
});
