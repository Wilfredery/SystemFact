import { camposDeAuditoria, nombreArchivoExportacion } from "./exportacion-datos";

describe("nombreArchivoExportacion", () => {
  it("carries the client id only", () => {
    expect(nombreArchivoExportacion(42)).toBe("cliente-42-datos.json");
  });
});

describe("camposDeAuditoria", () => {
  it("returns the keys of the payload, never values", () => {
    expect(camposDeAuditoria(null, '{"telefono":null,"nombre":null}')).toEqual([
      "telefono",
      "nombre",
    ]);
    expect(camposDeAuditoria('{"nombre":"Juan"}', null)).toEqual(["nombre"]);
  });

  it("merges both payloads without duplicates", () => {
    expect(camposDeAuditoria('{"a":1,"b":2}', '{"b":null,"c":null}')).toEqual([
      "b",
      "c",
      "a",
    ]);
  });

  it("yields nothing for null, invalid JSON or non-object JSON", () => {
    expect(camposDeAuditoria(null, null)).toEqual([]);
    expect(camposDeAuditoria("no json", "[1,2]")).toEqual([]);
    expect(camposDeAuditoria('"texto"', "7")).toEqual([]);
  });
});
