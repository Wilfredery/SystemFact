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

  it("shows the name and the cedula/RNC when the RNC is set", () => {
    expect(describirTitular(base)).toBe("Ana Pérez (RNC/cédula 001-0000000-1)");
  });

  it("adds the address when it is set", () => {
    expect(describirTitular({ ...base, direccion: "Calle 1, Santo Domingo" })).toBe(
      "Ana Pérez (RNC/cédula 001-0000000-1), con domicilio en Calle 1, Santo Domingo",
    );
  });

  it("omits the RNC/cédula while it is null (optional since 2026-12-10)", () => {
    expect(describirTitular({ ...base, rnc: null })).toBe("Ana Pérez");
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

  it("treats the cedula/RNC as optional: null is NOT pending (owner 2026-12-10)", () => {
    expect(camposIdentidadPendientes({ ...real, rnc: null })).toEqual([]);
  });

  it("flags a set-but-bad cedula/RNC (empty or placeholder is worse than unset)", () => {
    expect(camposIdentidadPendientes({ ...real, rnc: "" })).toEqual(["rnc"]);
    expect(camposIdentidadPendientes({ ...real, rnc: "RNCCEDULAHERE" })).toEqual(["rnc"]);
  });

  it("flags each placeholder on its own, including the cedula/RNC one", () => {
    expect(camposIdentidadPendientes({ ...real, nombreLegal: "NAMEUSERHERE" })).toEqual(["nombreLegal"]);
    expect(camposIdentidadPendientes({ ...real, correoContacto: "ADDRESSUSER@EMAIL.COM" })).toEqual([
      "correoContacto",
    ]);
    expect(camposIdentidadPendientes({ ...real, rnc: "RNCCEDULAHERE" })).toEqual(["rnc"]);
    expect(camposIdentidadPendientes({ ...real, direccion: "PENDIENTE" })).toEqual(["direccion"]);
  });

  it("the shipped entity is complete: real name and email, rnc and direccion unset", () => {
    expect(LEGAL_ENTITY).toEqual({
      nombreLegal: "ShineTechData",
      correoContacto: "contact@shinetechdata.com",
      rnc: null,
      direccion: null,
    });
    expect(camposIdentidadPendientes(LEGAL_ENTITY)).toEqual([]);
  });
});

describe("legal documents", () => {
  it("every document has a dotted version and an ISO effective date", () => {
    for (const documento of Object.values(LEGAL_DOCUMENTS)) {
      expect(documento.version).toMatch(/^\d+\.\d+$/);
      expect(documento.vigenteDesde).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("privacy is version 1.5 (public invoice PDF, 2026-12-23); terms stay 1.4, effective 2026-12-11", () => {
    expect(LEGAL_DOCUMENTS.privacidad).toMatchObject({ version: "1.5", vigenteDesde: "2026-12-23" });
    expect(LEGAL_DOCUMENTS.terminos).toMatchObject({ version: "1.4", vigenteDesde: "2026-12-11" });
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
