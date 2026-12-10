import { LEGAL_DOCUMENTS } from "@/modules/legal/domain/legal-documents";
import {
  ACEPTAR_TERMINOS_PATH,
  calcularPendientes,
  decidirGateAceptacion,
  documentosVigentes,
  esRutaSinGate,
  sanearDestino,
} from "./aceptacion-legal";

const TODOS = documentosVigentes();

describe("calcularPendientes", () => {
  it("lists both documents for a user who accepted nothing", () => {
    expect(calcularPendientes([])).toStrictEqual([
      { documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version },
      { documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version },
    ]);
  });

  it("lists only what is missing", () => {
    expect(
      calcularPendientes([{ documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version }]),
    ).toStrictEqual([{ documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version }]);
  });

  it("is empty when everything current was accepted", () => {
    expect(calcularPendientes(TODOS)).toStrictEqual([]);
  });

  it("treats a stored 1.0 acceptance as NOT accepted under the current version (1.2)", () => {
    const aceptadas1_0 = [
      { documento: "privacidad", version: "1.0" },
      { documento: "terminos", version: "1.0" },
    ] as const;
    expect(calcularPendientes(aceptadas1_0)).toStrictEqual([
      { documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version },
      { documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version },
    ]);
  });

  it("asks again when only an OLD version was accepted", () => {
    const viejas = [
      { documento: "privacidad", version: "0.9" },
      { documento: "terminos", version: "0.9" },
    ] as const;
    expect(calcularPendientes(viejas)).toHaveLength(2);
  });
});

describe("decidirGateAceptacion", () => {
  it("sends a user with pending documents to the acceptance page, keeping the destination", () => {
    expect(
      decidirGateAceptacion({ pathname: "/clientes", search: "?q=ana", pendientes: TODOS }),
    ).toBe(`${ACEPTAR_TERMINOS_PATH}?next=${encodeURIComponent("/clientes?q=ana")}`);
  });

  it("lets the user through when nothing is pending", () => {
    expect(decidirGateAceptacion({ pathname: "/clientes", pendientes: [] })).toBeNull();
  });

  it.each(["/login", "/login/x", "/privacidad", "/terminos", ACEPTAR_TERMINOS_PATH, `${ACEPTAR_TERMINOS_PATH}/`])(
    "never redirects %s even with pending documents (no loop)",
    (pathname) => {
      expect(esRutaSinGate(pathname)).toBe(true);
      expect(decidirGateAceptacion({ pathname, pendientes: TODOS })).toBeNull();
    },
  );

  it("never produces a URL the gate would redirect again (fixed point)", () => {
    const url = decidirGateAceptacion({ pathname: "/dashboard", pendientes: TODOS });
    const ruta = new URL(url as string, "http://x").pathname;
    expect(decidirGateAceptacion({ pathname: ruta, pendientes: TODOS })).toBeNull();
  });

  it("does not treat a look-alike path as exempt", () => {
    expect(esRutaSinGate("/loginx")).toBe(false);
    expect(esRutaSinGate("/aceptar-terminos-x")).toBe(false);
    expect(decidirGateAceptacion({ pathname: "/privacidadx", pendientes: TODOS })).not.toBeNull();
  });
});

describe("sanearDestino", () => {
  it("keeps same-site paths", () => {
    expect(sanearDestino("/ventas?x=1#a")).toBe("/ventas?x=1#a");
  });

  it.each([
    undefined,
    null,
    "",
    "ventas",
    "//evil.example",
    "https://evil.example/",
    "/\\evil.example",
    "/ok\nx",
    "/login",
    "/privacidad",
    ACEPTAR_TERMINOS_PATH,
    `/${"a".repeat(600)}`,
  ])("falls back to the dashboard for %p", (valor) => {
    expect(sanearDestino(valor as string | null | undefined)).toBe("/dashboard");
  });
});
