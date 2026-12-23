import { createHmac } from "node:crypto";
import {
  construirRutaEnlace,
  construirSegmentoEnlace,
  verificarSegmentoEnlace,
} from "./factura-enlace";

const K1 = new Uint8Array(32).fill(7);
const K2 = new Uint8Array(32).fill(9);
const claves = new Map<string, Uint8Array>([
  ["k2", K2],
  ["k1", K1],
]);
const datos = { version: "k2", empresaId: 12, sucursalId: 3, facturaId: 456 };

function macEsperado(clave: Uint8Array, e: number, s: number, f: number): string {
  return createHmac("sha256", clave)
    .update(`factura-pdf:v1|${e}|${s}|${f}`)
    .digest("base64url");
}

describe("construirSegmentoEnlace", () => {
  it("builds <v>.<e>.<s>.<f>.<mac> with the documented HMAC input", () => {
    const seg = construirSegmentoEnlace(datos, K2);
    expect(seg).toBe(`k2.12.3.456.${macEsperado(K2, 12, 3, 456)}`);
    expect(seg.split(".")[4]).toHaveLength(43);
    expect(seg.split(".")[4]).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("is deterministic (reprints rebuild the same link)", () => {
    expect(construirSegmentoEnlace(datos, K2)).toBe(construirSegmentoEnlace(datos, K2));
  });

  it("does not include the version in the MAC input", () => {
    const a = construirSegmentoEnlace({ ...datos, version: "k2" }, K2).split(".")[4];
    const b = construirSegmentoEnlace({ ...datos, version: "zz" }, K2).split(".")[4];
    expect(a).toBe(b);
  });

  it("throws a typed error for a key shorter than 32 bytes", () => {
    expect(() => construirSegmentoEnlace(datos, new Uint8Array(31))).toThrow(
      "FACTURA_ENLACE_CLAVE_CORTA",
    );
  });

  it("throws for non-canonical ids or version", () => {
    expect(() => construirSegmentoEnlace({ ...datos, facturaId: 0 }, K2)).toThrow();
    expect(() => construirSegmentoEnlace({ ...datos, empresaId: 1.5 }, K2)).toThrow();
    expect(() => construirSegmentoEnlace({ ...datos, version: "A.b" }, K2)).toThrow();
  });
});

describe("construirRutaEnlace", () => {
  it("prefixes /f/", () => {
    expect(construirRutaEnlace("abc")).toBe("/f/abc");
  });
});

describe("verificarSegmentoEnlace", () => {
  const seg = construirSegmentoEnlace(datos, K2);

  it("accepts a valid link", () => {
    expect(verificarSegmentoEnlace(seg, claves)).toEqual({
      ok: true,
      empresaId: 12,
      sucursalId: 3,
      facturaId: 456,
    });
  });

  it("accepts a link signed with the previous key", () => {
    const viejo = construirSegmentoEnlace({ ...datos, version: "k1" }, K1);
    expect(verificarSegmentoEnlace(viejo, claves).ok).toBe(true);
  });

  it("rejects every tampered field with the one failure shape", () => {
    const [v, e, s, f, m] = seg.split(".");
    const casos = [
      [v, "13", s, f, m],
      [v, e, "4", f, m],
      [v, e, s, "457", m],
      ["k1", e, s, f, m], // wrong version: MAC made with k2
      [v, e, s, f, `${m.slice(0, 42)}${m[42] === "A" ? "B" : "A"}`],
    ].map((p) => p.join("."));
    for (const c of casos) {
      expect(verificarSegmentoEnlace(c, claves)).toEqual({ ok: false });
    }
  });

  it("rejects unknown version", () => {
    const [, e, s, f, m] = seg.split(".");
    expect(verificarSegmentoEnlace(`k9.${e}.${s}.${f}.${m}`, claves)).toEqual({ ok: false });
  });

  it("rejects truncated, extended, wrong-length mac and wrong part count", () => {
    const m = seg.split(".")[4];
    const base = seg.slice(0, seg.length - 43);
    expect(verificarSegmentoEnlace(seg.slice(0, -1), claves)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace(`${seg}A`, claves)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace(`${base}${m}=`, claves)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace(`${seg}.x`, claves)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace(seg.replace(/\.[^.]*$/, ""), claves)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace("", claves)).toEqual({ ok: false });
  });

  it("rejects over-long input (> 120 chars) before anything else", () => {
    expect(verificarSegmentoEnlace(`${seg}${"a".repeat(80)}`, claves)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace("a".repeat(121), claves)).toEqual({ ok: false });
  });

  it("rejects non-canonical ids even with a MAC that would match their numeric value", () => {
    const m = macEsperado(K2, 12, 3, 456);
    const malos = ["012", "+12", "-12", " 12", "12 ", "0", "2147483648", "12345678901", "1e1", ""];
    for (const e of malos) {
      expect(verificarSegmentoEnlace(`k2.${e}.3.456.${m}`, claves)).toEqual({ ok: false });
    }
    expect(verificarSegmentoEnlace(`k2.12.03.456.${m}`, claves)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace(`k2.12.3.0456.${m}`, claves)).toEqual({ ok: false });
  });

  it("accepts the maximum id 2147483647", () => {
    const d = { version: "k2", empresaId: 2147483647, sucursalId: 1, facturaId: 1 };
    expect(verificarSegmentoEnlace(construirSegmentoEnlace(d, K2), claves).ok).toBe(true);
  });

  it("rejects bad version syntax (uppercase, too long, empty)", () => {
    const m = macEsperado(K2, 12, 3, 456);
    const K = new Map([["K2", K2], ["abcdefghi", K2], ["", K2]]);
    expect(verificarSegmentoEnlace(`K2.12.3.456.${m}`, K)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace(`abcdefghi.12.3.456.${m}`, K)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace(`.12.3.456.${m}`, K)).toEqual({ ok: false });
  });

  it("rejects mac with characters outside base64url", () => {
    const m = seg.split(".")[4];
    expect(verificarSegmentoEnlace(`k2.12.3.456.${m.slice(0, 42)}+`, claves)).toEqual({ ok: false });
    expect(verificarSegmentoEnlace(`k2.12.3.456.${m.slice(0, 42)}=`, claves)).toEqual({ ok: false });
  });

  it("treats a registered key shorter than 32 bytes as not found", () => {
    const corto = new Uint8Array(31).fill(1);
    const valido = construirSegmentoEnlace(datos, K2);
    expect(verificarSegmentoEnlace(valido, new Map([["k2", corto]]))).toEqual({ ok: false });
  });

  it("returns only {ok:false} on failure (no reason, no oracle)", () => {
    expect(Object.keys(verificarSegmentoEnlace("x", claves))).toEqual(["ok"]);
  });
});
