import {
  LEGAL_DOCUMENTS,
  LEGAL_ENTITY,
  LEGAL_PATHS,
  describirTitular,
  isLegalPath,
} from "./legal-documents";

// Known stand-ins: the legacy [PENDIENTE] marker and the values the owner chose for now.
const PLACEHOLDER = /PENDIENTE|NAMEUSERHERE|ADDRESSUSER/i;

describe("legal entity (deploy guard)", () => {
  // Merging app/src means deploying (AGENTS.md), so a red test here is the only thing that stops
  // a privacy notice with no controller identity and no contact address from reaching production.
  // The owner replaces the values in legal-documents.ts; this test then goes green.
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

describe("describirTitular", () => {
  const base = { nombreLegal: "Ana Pérez", correoContacto: "a@b.do", rnc: null, direccion: null };

  it("shows only the name when tax id and address are not set", () => {
    expect(describirTitular(base)).toBe("Ana Pérez");
  });

  it("adds the tax id and the address when they are set", () => {
    expect(describirTitular({ ...base, rnc: "001-0000000-1", direccion: "Calle 1, Santo Domingo" })).toBe(
      "Ana Pérez (RNC/cédula 001-0000000-1), con domicilio en Calle 1, Santo Domingo",
    );
  });

  it("handles each optional field on its own", () => {
    expect(describirTitular({ ...base, rnc: "131000002" })).toBe("Ana Pérez (RNC/cédula 131000002)");
    expect(describirTitular({ ...base, direccion: "Calle 1" })).toBe("Ana Pérez, con domicilio en Calle 1");
  });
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
