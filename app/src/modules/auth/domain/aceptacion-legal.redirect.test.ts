import { sanearDestino, DESTINO_POR_DEFECTO as D } from "./aceptacion-legal";

describe("sanearDestino (S4 open redirect)", () => {
  it.each([
    "//evil.com",
    "/\\evil.com",
    "https://evil.com",
    "javascript:1",
    "/a\tb",
    "",
    "/login?x=1",
    "/privacidad",
    "/aceptar-terminos?next=/x",
    "/" + "a".repeat(600),
  ])("rejects %p", (valor) => {
    expect(sanearDestino(valor)).toBe(D);
  });

  it("keeps same-site paths with query and hash", () => {
    expect(sanearDestino("/ventas?x=1#y")).toBe("/ventas?x=1#y");
  });
});
