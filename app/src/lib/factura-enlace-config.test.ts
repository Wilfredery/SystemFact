/**
 * Unit — public invoice link config loader (factura-pdf-qr T5, S11/S13c).
 * Pure: reads an env object passed in, never `process.env`, never throws.
 */

import { cargarConfigEnlace, cargarOrigenPublico } from "./factura-enlace-config";

const K1 = Buffer.alloc(32, 7).toString("base64url");
const K2 = Buffer.alloc(40, 9).toString("base64url");

function env(extra: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...extra };
}

describe("cargarConfigEnlace", () => {
  it("is desactivado by default (flag unset) and never reads keys", () => {
    expect(cargarConfigEnlace(env({}))).toEqual({ estado: "desactivado" });
    expect(cargarConfigEnlace(env({ FACTURA_LINK_KEY_VERSION: "v1" }))).toEqual({
      estado: "desactivado",
    });
  });

  it.each(["false", "TRUE", "True", "1", "yes", " true", "true ", ""])(
    "only the exact string \"true\" enables: %j is desactivado",
    (valor) => {
      const cfg = cargarConfigEnlace(
        env({ FACTURA_PDF_PUBLICO: valor, FACTURA_LINK_KEY_VERSION: "v1", FACTURA_LINK_KEY_V1: K1 }),
      );
      expect(cfg).toEqual({ estado: "desactivado" });
    },
  );

  it("flag ON with a valid current key yields a map with only that version", () => {
    const cfg = cargarConfigEnlace(
      env({ FACTURA_PDF_PUBLICO: "true", FACTURA_LINK_KEY_VERSION: "v1", FACTURA_LINK_KEY_V1: K1 }),
    );
    if (cfg.estado !== "activo") throw new Error(`expected activo, got ${cfg.estado}`);
    expect([...cfg.claves.keys()]).toEqual(["v1"]);
    expect(Buffer.from(cfg.claves.get("v1")!).equals(Buffer.alloc(32, 7))).toBe(true);
  });

  it("accepts a previous version for rotation", () => {
    const cfg = cargarConfigEnlace(
      env({
        FACTURA_PDF_PUBLICO: "true",
        FACTURA_LINK_KEY_VERSION: "v2",
        FACTURA_LINK_KEY_V2: K2,
        FACTURA_LINK_KEY_PREVIOUS_VERSION: "v1",
        FACTURA_LINK_KEY_V1: K1,
      }),
    );
    if (cfg.estado !== "activo") throw new Error("expected activo");
    expect([...cfg.claves.keys()].sort()).toEqual(["v1", "v2"]);
  });

  it("an empty previous version means no previous key", () => {
    const cfg = cargarConfigEnlace(
      env({
        FACTURA_PDF_PUBLICO: "true",
        FACTURA_LINK_KEY_VERSION: "v1",
        FACTURA_LINK_KEY_V1: K1,
        FACTURA_LINK_KEY_PREVIOUS_VERSION: "",
      }),
    );
    expect(cfg.estado).toBe("activo");
  });

  const base = { FACTURA_PDF_PUBLICO: "true" };
  it.each<[string, Record<string, string | undefined>, string]>([
    ["missing version", { FACTURA_LINK_KEY_V1: K1 }, "version_invalida"],
    ["version with uppercase", { FACTURA_LINK_KEY_VERSION: "V1", FACTURA_LINK_KEY_V1: K1 }, "version_invalida"],
    ["version too long", { FACTURA_LINK_KEY_VERSION: "abcdefghi", FACTURA_LINK_KEY_ABCDEFGHI: K1 }, "version_invalida"],
    ["version with dot", { FACTURA_LINK_KEY_VERSION: "v.1", FACTURA_LINK_KEY_V1: K1 }, "version_invalida"],
    ["missing key", { FACTURA_LINK_KEY_VERSION: "v1" }, "clave_actual_invalida"],
    ["empty key", { FACTURA_LINK_KEY_VERSION: "v1", FACTURA_LINK_KEY_V1: "" }, "clave_actual_invalida"],
    [
      "short key (31 bytes)",
      { FACTURA_LINK_KEY_VERSION: "v1", FACTURA_LINK_KEY_V1: Buffer.alloc(31, 1).toString("base64url") },
      "clave_actual_invalida",
    ],
    ["undecodable key", { FACTURA_LINK_KEY_VERSION: "v1", FACTURA_LINK_KEY_V1: "!!!not base64!!!" }, "clave_actual_invalida"],
    [
      "previous version invalid format",
      { FACTURA_LINK_KEY_VERSION: "v2", FACTURA_LINK_KEY_V2: K2, FACTURA_LINK_KEY_PREVIOUS_VERSION: "BAD!" },
      "version_previa_invalida",
    ],
    [
      "previous version without key",
      { FACTURA_LINK_KEY_VERSION: "v2", FACTURA_LINK_KEY_V2: K2, FACTURA_LINK_KEY_PREVIOUS_VERSION: "v1" },
      "clave_previa_invalida",
    ],
    [
      "previous key short",
      {
        FACTURA_LINK_KEY_VERSION: "v2",
        FACTURA_LINK_KEY_V2: K2,
        FACTURA_LINK_KEY_PREVIOUS_VERSION: "v1",
        FACTURA_LINK_KEY_V1: "abc",
      },
      "clave_previa_invalida",
    ],
    [
      "previous equals current",
      {
        FACTURA_LINK_KEY_VERSION: "v1",
        FACTURA_LINK_KEY_V1: K1,
        FACTURA_LINK_KEY_PREVIOUS_VERSION: "v1",
      },
      "version_previa_invalida",
    ],
  ])("flag ON + %s => mal_configurado (%s)", (_n, extra, motivo) => {
    const cfg = cargarConfigEnlace(env({ ...base, ...extra }));
    expect(cfg).toEqual({ estado: "mal_configurado", motivo });
  });

  it("never leaks a secret value in the result", () => {
    const secreto = "SECRETO-NO-DECODIFICABLE!!";
    const cfg = cargarConfigEnlace(
      env({ ...base, FACTURA_LINK_KEY_VERSION: "v1", FACTURA_LINK_KEY_V1: secreto }),
    );
    expect(JSON.stringify(cfg)).not.toContain(secreto);
  });

  it("defaults to process.env and does not throw on a hostile env", () => {
    expect(() => cargarConfigEnlace()).not.toThrow();
  });
});

describe("cargarConfigEnlace — versionActual (T6)", () => {
  it("exposes the CURRENT version id (never the previous) so the minter signs with it", () => {
    const cfg = cargarConfigEnlace(
      env({
        FACTURA_PDF_PUBLICO: "true",
        FACTURA_LINK_KEY_VERSION: "v2",
        FACTURA_LINK_KEY_V2: K2,
        FACTURA_LINK_KEY_PREVIOUS_VERSION: "v1",
        FACTURA_LINK_KEY_V1: K1,
      }),
    );
    if (cfg.estado !== "activo") throw new Error("expected activo");
    expect(cfg.versionActual).toBe("v2");
  });
});

describe("cargarOrigenPublico (APP_PUBLIC_ORIGIN, T6)", () => {
  it.each([
    [undefined, null],
    ["", null],
    ["https://systemfact.vercel.app", "https://systemfact.vercel.app"],
    ["https://systemfact.vercel.app/", "https://systemfact.vercel.app"],
    ["http://localhost:3000", "http://localhost:3000"],
    ["http://systemfact.vercel.app", null],
    ["https://systemfact.vercel.app/x", null],
    ["https://u:p@systemfact.vercel.app", null],
    ["javascript:alert(1)", null],
    ["nope", null],
  ])("APP_PUBLIC_ORIGIN %j => %j", (valor, esperado) => {
    expect(cargarOrigenPublico(env({ APP_PUBLIC_ORIGIN: valor }))).toBe(esperado);
  });
});
