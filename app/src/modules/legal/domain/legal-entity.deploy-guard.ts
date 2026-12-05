import { LEGAL_ENTITY } from "./legal-documents";

/**
 * DEPLOY GUARD, not part of the CI unit suite (its name has no `.test`, so `pnpm test` skips it).
 * The owner decided (2026-12-05) to merge with placeholder legal-entity values for now, so this
 * check no longer runs on every PR. It still stops a privacy notice with no controller identity
 * and no contact address from reaching production: run it BEFORE every production deploy with
 * `pnpm check:legal-entity`. It stays red until the real values are set in legal-documents.ts.
 * The production smoke repeats the check against the live /privacidad and /terminos pages.
 */

// Known stand-ins: the legacy [PENDIENTE] marker and the values the owner chose for now.
const PLACEHOLDER = /PENDIENTE|NAMEUSERHERE|ADDRESSUSER/i;

describe("legal entity (deploy guard)", () => {
  // The owner replaces the values in legal-documents.ts; this check then goes green.
  it.each([
    ["nombreLegal", LEGAL_ENTITY.nombreLegal],
    ["correoContacto", LEGAL_ENTITY.correoContacto],
  ])("%s is filled in, not a placeholder", (_campo, valor) => {
    expect(valor.trim()).not.toBe("");
    expect(valor).not.toMatch(PLACEHOLDER);
  });

  it("the contact email looks like an email address", () => {
    expect(LEGAL_ENTITY.correoContacto).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  });

  it.each([
    ["rnc", LEGAL_ENTITY.rnc],
    ["direccion", LEGAL_ENTITY.direccion],
  ])("optional %s is either unset or really filled in, not a placeholder", (_campo, valor) => {
    if (valor !== null) {
      expect(valor.trim()).not.toBe("");
      expect(valor).not.toMatch(PLACEHOLDER);
    }
  });
});
