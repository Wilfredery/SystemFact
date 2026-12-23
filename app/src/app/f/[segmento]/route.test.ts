/**
 * Unit — `/f/[segmento]` public invoice PDF route (factura-pdf-qr T5, S4/S9/S11/S13c, L10).
 * Collaborators are mocked (no DB). Contract: the SAME generic 404 for every failure cause
 * (byte-identical body, status and headers), the S9 headers on success, no cookies, the
 * use case never gets `ahoraFallback`, nothing sensitive is ever logged.
 */

import { GET } from "./route";
import { obtenerFacturaPublica } from "@/modules/venta/application/obtener-factura-publica";
import { generarPdfFacturaPublica } from "@/modules/venta/infrastructure/factura-publica-pdf";

jest.mock("@/modules/venta/application/obtener-factura-publica", () => ({
  obtenerFacturaPublica: jest.fn(),
}));
jest.mock("@/modules/venta/infrastructure/factura-publica-pdf", () => ({
  generarPdfFacturaPublica: jest.fn(),
}));

const obtener = obtenerFacturaPublica as jest.Mock;
const generar = generarPdfFacturaPublica as jest.Mock;

const K1 = Buffer.alloc(32, 7).toString("base64url");
const SEGMENTO = `v1.1.2.3.${"A".repeat(43)}`;
const VISTA = { marca: "vista" };
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

const ENV_ORIGINAL = { ...process.env };
let errorSpy: jest.SpyInstance;
let logSpy: jest.SpyInstance;

function activar(): void {
  process.env.FACTURA_PDF_PUBLICO = "true";
  process.env.FACTURA_LINK_KEY_VERSION = "v1";
  process.env.FACTURA_LINK_KEY_V1 = K1;
}

function llamar(segmento = SEGMENTO): Promise<Response> {
  return GET(new Request(`https://app.example.test/f/${segmento}`), {
    params: Promise.resolve({ segmento }),
  });
}

async function huella(r: Response): Promise<string> {
  const h = [...r.headers.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify({ status: r.status, h, body: await r.text() });
}

beforeEach(() => {
  obtener.mockReset();
  generar.mockReset();
  process.env = { ...ENV_ORIGINAL };
  delete process.env.FACTURA_PDF_PUBLICO;
  delete process.env.FACTURA_LINK_KEY_VERSION;
  delete process.env.FACTURA_LINK_KEY_V1;
  delete process.env.FACTURA_LINK_KEY_PREVIOUS_VERSION;
  errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  process.env = { ...ENV_ORIGINAL };
  jest.restoreAllMocks();
});

describe("route config", () => {
  it("runs on the Node runtime and is never cached", async () => {
    const mod = await import("./route");
    expect(mod.runtime).toBe("nodejs");
    expect(mod.dynamic).toBe("force-dynamic");
  });
});

describe("generic 404 (no oracle)", () => {
  it("flag OFF: 404 with the generic headers, no collaborator is touched", async () => {
    const r = await llamar();
    expect(r.status).toBe(404);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(obtener).not.toHaveBeenCalled();
    expect(generar).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("every failure cause answers a byte-identical response", async () => {
    const huellas: string[] = [];

    huellas.push(await huella(await llamar())); // flag OFF

    activar();
    process.env.FACTURA_LINK_KEY_V1 = "corta"; // misconfigured
    huellas.push(await huella(await llamar()));

    activar();
    obtener.mockResolvedValueOnce({ ok: false });
    huellas.push(await huella(await llamar()));

    obtener.mockRejectedValueOnce(new Error("connection refused (db)"));
    huellas.push(await huella(await llamar()));

    obtener.mockResolvedValueOnce({ ok: true, vista: VISTA });
    generar.mockRejectedValueOnce(new Error("pdfkit exploded"));
    huellas.push(await huella(await llamar()));

    expect(new Set(huellas).size).toBe(1);
    const parsed = JSON.parse(huellas[0]);
    expect(parsed.status).toBe(404);
    const cabeceras = Object.fromEntries(parsed.h as [string, string][]);
    expect(cabeceras["cache-control"]).toBe("no-store");
    expect(cabeceras["x-robots-tag"]).toBe("noindex");
    expect(cabeceras["referrer-policy"]).toBe("no-referrer");
    expect(cabeceras["x-content-type-options"]).toBe("nosniff");
    expect(cabeceras["set-cookie"]).toBeUndefined();
  });

  it("L10a: a thrown database error/timeout is the same generic 404, never a 500", async () => {
    activar();
    obtener.mockRejectedValue(new Error("Transaction API error: timeout"));
    const r = await llamar();
    expect(r.status).toBe(404);
    expect(generar).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("use case { ok:false } is the generic 404 and does not log", async () => {
    activar();
    obtener.mockResolvedValue({ ok: false });
    const r = await llamar();
    expect(r.status).toBe(404);
    expect(generar).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("S13c: flag ON with a short key => generic 404, ONE structured error line, no secret, no DB call", async () => {
    activar();
    const secreto = "clave-corta-secreta";
    process.env.FACTURA_LINK_KEY_V1 = secreto;
    const r = await llamar();
    expect(r.status).toBe(404);
    expect(obtener).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const linea = String(errorSpy.mock.calls[0].join(" "));
    expect(linea).toContain("factura_enlace_config_invalida");
    expect(linea).toContain("clave_actual_invalida");
    expect(linea).not.toContain(secreto);
    expect(linea).not.toContain(K1);
  });

  it("PDF generation failure: same 404 plus one error line without segment or secrets", async () => {
    activar();
    obtener.mockResolvedValue({ ok: true, vista: VISTA });
    generar.mockRejectedValue(new Error("pdfkit exploded"));
    const r = await llamar();
    expect(r.status).toBe(404);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const linea = String(errorSpy.mock.calls[0].join(" "));
    expect(linea).not.toContain(SEGMENTO);
    expect(linea).not.toContain(K1);
  });

  it("never logs the raw segment or a URL, even when the use case throws with it in the message", async () => {
    activar();
    obtener.mockRejectedValue(new Error(`boom for ${SEGMENTO} at https://app.example.test/f/${SEGMENTO}`));
    await llamar();
    const todo = JSON.stringify([...errorSpy.mock.calls, ...logSpy.mock.calls]);
    expect(todo).not.toContain(SEGMENTO);
    expect(todo).not.toContain("/f/");
    expect(todo).not.toContain(K1);
  });
});

describe("success", () => {
  it("returns the PDF with exactly the S9 headers and no cookies", async () => {
    activar();
    obtener.mockResolvedValue({ ok: true, vista: VISTA });
    generar.mockResolvedValue(PDF);

    const r = await llamar();

    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="factura.pdf"');
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(PDF);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("passes the segment and the verification keys, NEVER ahoraFallback (S6 DB clock)", async () => {
    activar();
    obtener.mockResolvedValue({ ok: true, vista: VISTA });
    generar.mockResolvedValue(PDF);

    await llamar();

    expect(obtener).toHaveBeenCalledTimes(1);
    const arg = obtener.mock.calls[0][0];
    expect(Object.keys(arg).sort()).toEqual(["claves", "segmento"]);
    expect(arg.segmento).toBe(SEGMENTO);
    expect([...arg.claves.keys()]).toEqual(["v1"]);
  });

  it("generates the PDF only after the use case has returned (transaction already closed)", async () => {
    activar();
    const orden: string[] = [];
    obtener.mockImplementation(async () => {
      orden.push("use-case-start");
      await Promise.resolve();
      orden.push("use-case-end");
      return { ok: true, vista: VISTA };
    });
    generar.mockImplementation(async () => {
      orden.push("pdf");
      return PDF;
    });

    await llamar();

    expect(orden).toEqual(["use-case-start", "use-case-end", "pdf"]);
    expect(generar).toHaveBeenCalledWith(VISTA);
  });
});
