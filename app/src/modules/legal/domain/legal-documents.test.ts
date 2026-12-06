import {
  LEGAL_DOCUMENTS,
  LEGAL_ENTITY,
  LEGAL_PATHS,
  camposIdentidadPendientes,
  describirTitular,
  isLegalPath,
} from "./legal-documents";

describe("describirTitular", () => {
  const base = { nombreLegal: "Ana Pérez", correoContacto: "a@b.do", rnc: "001-0000000-1", direccion: null };

  it("always shows the name and the cedula/RNC; the address stays optional", () => {
    expect(describirTitular(base)).toBe("Ana Pérez (RNC/cédula 001-0000000-1)");
  });

  it("adds the address when it is set", () => {
    expect(describirTitular({ ...base, direccion: "Calle 1, Santo Domingo" })).toBe(
      "Ana Pérez (RNC/cédula 001-0000000-1), con domicilio en Calle 1, Santo Domingo",
    );
  });
});

describe("camposIdentidadPendientes", () => {
  const real = {
    nombreLegal: "Ana Pérez",
    correoContacto: "ana@empresa.do",
    rnc: "001-1234567-8",
    direccion: null,
  };

  it("is empty when every required value is real (address may be null)", () => {
    expect(camposIdentidadPendientes(real)).toEqual([]);
  });

  it("requires the cedula/RNC: an empty one is pending", () => {
    expect(camposIdentidadPendientes({ ...real, rnc: "  " })).toEqual(["rnc"]);
  });

  it("flags each placeholder on its own, including the cedula/RNC one", () => {
    expect(camposIdentidadPendientes({ ...real, nombreLegal: "NAMEUSERHERE" })).toEqual(["nombreLegal"]);
    expect(camposIdentidadPendientes({ ...real, correoContacto: "ADDRESSUSER@EMAIL.COM" })).toEqual([
      "correoContacto",
    ]);
    expect(camposIdentidadPendientes({ ...real, rnc: "RNCCEDULAHERE" })).toEqual(["rnc"]);
    expect(camposIdentidadPendientes({ ...real, direccion: "PENDIENTE" })).toEqual(["direccion"]);
  });

  it("the entity shipped today still carries all three placeholders", () => {
    expect(camposIdentidadPendientes(LEGAL_ENTITY)).toEqual(["nombreLegal", "correoContacto", "rnc"]);
  });
});

describe("legal documents", () => {
  it("every document has a dotted version and an ISO effective date", () => {
    for (const documento of Object.values(LEGAL_DOCUMENTS)) {
      expect(documento.version).toMatch(/^\d+\.\d+$/);
      expect(documento.vigenteDesde).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("both documents are version 1.1, effective 2026-12-06", () => {
    expect(LEGAL_DOCUMENTS.privacidad).toMatchObject({ version: "1.1", vigenteDesde: "2026-12-06" });
    expect(LEGAL_DOCUMENTS.terminos).toMatchObject({ version: "1.1", vigenteDesde: "2026-12-06" });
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
