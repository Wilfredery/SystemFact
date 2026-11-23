import {
  LEGAL_DOCUMENTS,
  LEGAL_PATHS,
  isLegalPath,
} from "./legal-documents";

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
