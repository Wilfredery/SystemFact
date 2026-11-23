import {
  LEGAL_DOCUMENTS,
  LEGAL_ENTITY,
  LEGAL_PATHS,
  isLegalPath,
} from "./legal-documents";

describe("legal entity (deploy guard)", () => {
  // Merging app/src means deploying (AGENTS.md), so a red test here is the only thing that stops
  // a privacy notice with no controller identity and no contact address from reaching production.
  // The owner replaces the values in legal-documents.ts; this test then goes green.
  it.each(Object.entries(LEGAL_ENTITY))(
    "%s is filled in, not a [PENDIENTE] placeholder",
    (_campo, valor) => {
      expect(valor.trim()).not.toBe("");
      expect(valor).not.toMatch(/PENDIENTE/i);
    },
  );
});

describe("legal documents", () => {
  it("every document has a dotted version and an ISO effective date", () => {
    for (const documento of Object.values(LEGAL_DOCUMENTS)) {
      expect(documento.version).toMatch(/^\d+\.\d+$/);
      expect(documento.vigenteDesde).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("exposes exactly the privacy and terms paths", () => {
    expect([...LEGAL_PATHS].sort()).toEqual(["/privacidad", "/terminos"]);
  });

  it("matches the exact path and sub-paths", () => {
    expect(isLegalPath("/privacidad")).toBe(true);
    expect(isLegalPath("/terminos")).toBe(true);
    expect(isLegalPath("/terminos/anexo")).toBe(true);
  });

  it("does not match look-alike or unrelated paths", () => {
    expect(isLegalPath("/privacidades")).toBe(false);
    expect(isLegalPath("/terminos-extra")).toBe(false);
    expect(isLegalPath("/login")).toBe(false);
    expect(isLegalPath("/dashboard")).toBe(false);
    expect(isLegalPath("/")).toBe(false);
  });
});
