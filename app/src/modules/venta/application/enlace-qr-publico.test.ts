/**
 * Unit — server-minted public QR link (factura-pdf-qr T6, S3/S4/S11).
 * Any problem must yield null (the old authenticated QR), never a partial link.
 */

import { construirEnlaceQrPublico } from "./enlace-qr-publico";
import { cargarConfigEnlace, type ConfigEnlace } from "@/lib/factura-enlace-config";
import { verificarSegmentoEnlace } from "@/modules/venta/domain/factura-enlace";

const K1 = Buffer.alloc(32, 7).toString("base64url");
const ORIGEN = "https://systemfact.vercel.app";
const IDS = { empresaId: 5, sucursalId: 9, facturaId: 1234 };

function configActiva(): ConfigEnlace {
  return cargarConfigEnlace({
    FACTURA_PDF_PUBLICO: "true",
    FACTURA_LINK_KEY_VERSION: "v1",
    FACTURA_LINK_KEY_V1: K1,
  });
}

describe("construirEnlaceQrPublico", () => {
  it("flag off => null", () => {
    const config = cargarConfigEnlace({ FACTURA_LINK_KEY_VERSION: "v1", FACTURA_LINK_KEY_V1: K1 });
    expect(construirEnlaceQrPublico({ config, origen: ORIGEN, ...IDS })).toBeNull();
  });

  it("flag on with a bad key (mal_configurado) => null", () => {
    const config = cargarConfigEnlace({
      FACTURA_PDF_PUBLICO: "true",
      FACTURA_LINK_KEY_VERSION: "v1",
      FACTURA_LINK_KEY_V1: "short",
    });
    expect(config.estado).toBe("mal_configurado");
    expect(construirEnlaceQrPublico({ config, origen: ORIGEN, ...IDS })).toBeNull();
  });

  it("on + valid: absolute URL whose segment verifies with the same keys and decodes to the same ids", () => {
    const config = configActiva();
    if (config.estado !== "activo") throw new Error("expected activo");
    const url = construirEnlaceQrPublico({ config, origen: ORIGEN, ...IDS });
    expect(url).not.toBeNull();
    expect(url!.startsWith(`${ORIGEN}/f/`)).toBe(true);
    expect(url!.length).toBeGreaterThan(80);
    expect(url!.length).toBeLessThan(130);
    const segmento = url!.slice(`${ORIGEN}/f/`.length);
    expect(verificarSegmentoEnlace(segmento, config.claves)).toEqual({ ok: true, ...IDS });
  });

  it("is deterministic (reprints rebuild the same link) and tolerates a trailing slash on the origin", () => {
    const config = configActiva();
    const a = construirEnlaceQrPublico({ config, origen: ORIGEN, ...IDS });
    const b = construirEnlaceQrPublico({ config, origen: `${ORIGEN}/`, ...IDS });
    expect(a).not.toBeNull();
    expect(b).toBe(a);
  });

  it("never exposes the key material in the returned string", () => {
    const config = configActiva();
    const url = construirEnlaceQrPublico({ config, origen: ORIGEN, ...IDS })!;
    expect(url).not.toContain(K1);
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["no scheme", "systemfact.vercel.app"],
    ["http non-local", "http://systemfact.vercel.app"],
    ["javascript scheme", "javascript:alert(1)"],
    ["has a path", "https://systemfact.vercel.app/app"],
    ["has a query", "https://systemfact.vercel.app?x=1"],
    ["has credentials", "https://user:pw@systemfact.vercel.app"],
    ["garbage", "not a url"],
  ])("bad origin (%s) => null", (_n, origen) => {
    const config = configActiva();
    expect(construirEnlaceQrPublico({ config, origen, ...IDS })).toBeNull();
  });

  it("http is accepted only for localhost", () => {
    const config = configActiva();
    expect(
      construirEnlaceQrPublico({ config, origen: "http://localhost:3000", ...IDS })!.startsWith(
        "http://localhost:3000/f/",
      ),
    ).toBe(true);
  });

  it("minting that throws (invalid ids) => null", () => {
    const config = configActiva();
    expect(construirEnlaceQrPublico({ config, origen: ORIGEN, ...IDS, facturaId: 0 })).toBeNull();
    expect(construirEnlaceQrPublico({ config, origen: ORIGEN, ...IDS, sucursalId: -1 })).toBeNull();
  });
});
