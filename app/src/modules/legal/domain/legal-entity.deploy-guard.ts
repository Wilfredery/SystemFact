import { LEGAL_ENTITY, camposIdentidadPendientes } from "./legal-documents";

/**
 * DEPLOY GUARD, not part of the CI unit suite (its name has no `.test`, so `pnpm test` skips it).
 * The owner decided (2026-12-05) to merge with placeholder legal-entity values for now, so this
 * check no longer runs on every PR. It still stops a privacy notice with no controller identity
 * and no contact address from reaching production: run it BEFORE every production deploy with
 * `pnpm check:legal-entity`. It stays red until the real values are set in legal-documents.ts.
 * The production smoke repeats the check against the live /privacidad and /terminos pages.
 */

describe("legal entity (deploy guard)", () => {
  // The owner replaces the values in legal-documents.ts; this check then goes green.
  // Placeholders are recognised by camposIdentidadPendientes (NAMEUSERHERE, ADDRESSUSER, RNCCEDULAHERE,
  // the legacy PENDIENTE marker, or an empty value).
  it.each([
    ["nombreLegal", LEGAL_ENTITY.nombreLegal],
    ["correoContacto", LEGAL_ENTITY.correoContacto],
    ["rnc", LEGAL_ENTITY.rnc],
  ])("%s is filled in, not a placeholder", (campo) => {
    expect(camposIdentidadPendientes(LEGAL_ENTITY)).not.toContain(campo);
  });

  it("the contact email looks like an email address", () => {
    expect(LEGAL_ENTITY.correoContacto).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  });

  it("optional direccion is either unset or really filled in, not a placeholder", () => {
    expect(camposIdentidadPendientes(LEGAL_ENTITY)).not.toContain("direccion");
  });
});
