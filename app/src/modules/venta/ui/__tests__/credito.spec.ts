/**
 * Unit tests for the F2 credit display derivations (venta/ui/credito.ts).
 *
 * R-V19/R-V20/R-V27 display layer only — never a second credit rule:
 * - the vendored rejection-code strings must be literal-equal to the cobros
 *   catalog (`CREDITO_RECHAZO_CODES`) so the UI map cannot drift (test-only
 *   cross-module import; the runtime module never imports cobros);
 * - the restricted-role surface (`CREDITO_RECHAZADO`, a venta-owned code) is ONE
 *   neutral guidance card and never reuses a specific credit surface (S2b);
 * - `derivarFormaVenta` must mirror the backend rule
 *   `esVentaCredito = !esConsumidorFinal && tipoCliente === "CREDITO"`
 *   (see `leerPerfilCreditoEnTx` in saldo-cxc.repository.ts — NOT the
 *   `creditoHabilitado` flag).
 *
 * S2: `derivarVencimiento` is GONE with its drift guard — the due date is now
 * computed server-side by the cobros domain rule and shipped as a plain string
 * on the confirm verdict (pinned by `confirmar-venta.test.ts` and
 * `en-mora.test.ts`).
 */

import { CREDITO_RECHAZO_CODES } from "@/modules/cobros/domain/credito";
import { CREDITO_RECHAZADO } from "../../domain/errors";
import {
  derivarFormaVenta,
  RECHAZO_CODIGO_CLIENTE_EN_MORA,
  RECHAZO_CODIGO_CREDITO_NO_HABILITADO,
  RECHAZO_CODIGO_LIMITE_EXCEDIDO,
  superficieRechazoCredito,
} from "../credito";

const VENDORED_CODES = [
  RECHAZO_CODIGO_CREDITO_NO_HABILITADO,
  RECHAZO_CODIGO_LIMITE_EXCEDIDO,
  RECHAZO_CODIGO_CLIENTE_EN_MORA,
] as const;

describe("superficieRechazoCredito — vendored code pin", () => {
  it("vendors EXACTLY the cobros CREDITO_RECHAZO_CODES catalog, same order", () => {
    expect(VENDORED_CODES).toEqual(CREDITO_RECHAZO_CODES);
  });

  it("maps every cataloged code to a distinct surface with fixed copy", () => {
    const mora = superficieRechazoCredito(RECHAZO_CODIGO_CLIENTE_EN_MORA);
    expect(mora).not.toBeNull();
    expect(mora!.titulo).toBe("Client has overdue invoices");
    expect(mora!.texto).toBe(
      "Sales on credit are blocked while the client keeps invoices past their due term.",
    );
    expect(mora!.variante).toBe("deuda-vencida");

    const limite = superficieRechazoCredito(RECHAZO_CODIGO_LIMITE_EXCEDIDO);
    expect(limite).not.toBeNull();
    expect(limite!.titulo).toBe("Credit limit exceeded");
    expect(limite!.texto).toBe(
      "This sale would exceed the client's authorized credit limit.",
    );
    expect(limite!.variante).toBe("limite-excedido");

    const noHabilitado = superficieRechazoCredito(
      RECHAZO_CODIGO_CREDITO_NO_HABILITADO,
    );
    expect(noHabilitado).not.toBeNull();
    expect(noHabilitado!.titulo).toBe("Credit not enabled for this client");
    expect(noHabilitado!.texto).toBe(
      "Sell cash instead: select a non-credit client or keep Consumidor Final, which stays un-gated.",
    );
    expect(noHabilitado!.variante).toBe("credito-no-habilitado");
  });

  it("returns null for a non-cataloged code (generic banner fallback)", () => {
    expect(superficieRechazoCredito("CODIGO_DESCONOCIDO")).toBeNull();
  });
});

// S2b: the RESTRICTED verdict for a caller outside ROLES_COBROS is ONE neutral
// surface — same card for mora, limit and not-enabled, no hint and no figure.
describe("superficieRechazoCredito — restricted-role neutral surface (S2b)", () => {
  it("maps the venta-owned CREDITO_RECHAZADO code to a neutral guidance card", () => {
    const restringido = superficieRechazoCredito(CREDITO_RECHAZADO);
    expect(restringido).not.toBeNull();
    expect(restringido!.variante).toBe("credito-restringido");
    expect(restringido!.titulo).toBe("Credit sale not authorized");
    expect(restringido!.texto).toBe(
      "Your user cannot confirm sales on credit. Ask an administrator to confirm this sale.",
    );
    // Neutral copy: no figure, no reason (limit / mora / term) in the surface.
    expect(restringido!.texto).not.toMatch(/limit|overdue|mora|plazo|días|days/i);
    expect(restringido!.titulo).not.toMatch(/limit|overdue|mora|plazo/i);
  });

  it("never reuses a specific credit surface or its copy", () => {
    const restringido = superficieRechazoCredito(CREDITO_RECHAZADO)!;
    for (const code of VENDORED_CODES) {
      const especifico = superficieRechazoCredito(code)!;
      expect(restringido.titulo).not.toBe(especifico.titulo);
      expect(restringido.texto).not.toBe(especifico.texto);
      expect(restringido.variante).not.toBe(especifico.variante);
    }
  });
});

describe("derivarFormaVenta — backend mirror rule", () => {
  it("null profile → CONTADO", () => {
    expect(derivarFormaVenta(null)).toBe("CONTADO");
  });

  it("Consumidor Final → CONTADO regardless of tipoCliente", () => {
    expect(
      derivarFormaVenta({ esConsumidorFinal: true, tipoCliente: "CREDITO" }),
    ).toBe("CONTADO");
  });

  it("MINORISTA with credit flag → CONTADO (backend mirrors tipoCliente, not creditoHabilitado)", () => {
    expect(
      derivarFormaVenta({ esConsumidorFinal: false, tipoCliente: "MINORISTA" }),
    ).toBe("CONTADO");
  });

  it("CREDITO client (not CF) → CREDITO", () => {
    expect(
      derivarFormaVenta({ esConsumidorFinal: false, tipoCliente: "CREDITO" }),
    ).toBe("CREDITO");
  });
});
