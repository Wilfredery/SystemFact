import {
  LEGAL_DOCUMENTS,
  LEGAL_PATHS,
  describirTitular,
  isLegalPath,
} from "./legal-documents";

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
