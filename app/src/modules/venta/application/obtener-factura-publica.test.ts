import {
  construirSegmentoEnlace,
} from "@/modules/venta/domain/factura-enlace";
import type { FacturaPublicaFuente } from "@/modules/venta/domain/factura-publica";
import type { FacturaPublicaLeida } from "@/modules/venta/infrastructure/factura-publica-repository";

const withTx = jest.fn();
const leer = jest.fn();

jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: (...args: unknown[]) => withTx(...args),
}));
jest.mock("@/modules/venta/infrastructure/factura-publica-repository", () => ({
  leerFacturaPublicaEnTx: (...args: unknown[]) => leer(...args),
}));

import { obtenerFacturaPublica } from "./obtener-factura-publica";

const CLAVE = new Uint8Array(32).fill(7);
const CLAVES = new Map([["v1", CLAVE]]);
const SEG = construirSegmentoEnlace(
  { version: "v1", empresaId: 3, sucursalId: 4, facturaId: 5 },
  CLAVE,
);
const EMISION = new Date("2026-12-01T12:00:00.000Z");
const AHORA = new Date("2026-12-10T12:00:00.000Z");

function fuente(over: Partial<FacturaPublicaFuente> = {}): FacturaPublicaFuente {
  return {
    empresa: { razonSocial: "Emp SRL", rnc: "101000001", direccionFiscal: "Calle 1" },
    sucursal: { nombre: "Central", direccion: "Calle 2" },
    ncf: "B0100000001",
    tipoNcf: "B01",
    fechaEmision: EMISION,
    estado: "VIGENTE",
    lineas: [
      {
        descripcion: "Arroz",
        cantidad: "2",
        precioUnitario: "100.00",
        tasaItbis: "18.00",
        subtotalLinea: "200.00",
        itbisLinea: "36.00",
      },
    ],
    descuento: "0.00",
    subtotalGravado: "200.00",
    subtotalExento: "0.00",
    itbis: "36.00",
    total: "236.00",
    metodoPago: "EFECTIVO",
    cliente: {
      nombre: "Cliente SRL",
      identificacionFiscal: "131234567",
      telefono: "8095550000",
      direccion: "Av 3",
    },
    ...over,
  };
}

function leida(over: Partial<FacturaPublicaLeida> = {}): FacturaPublicaLeida {
  return { fuente: fuente(), empresaActiva: true, revocado: false, ahora: AHORA, ...over };
}

beforeEach(() => {
  withTx.mockReset();
  leer.mockReset();
  withTx.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) => fn({}));
});

describe("obtenerFacturaPublica", () => {
  it.each([
    ["empty", ""],
    ["garbage", "not-a-link"],
    ["forged mac", SEG.slice(0, -1) + (SEG.endsWith("A") ? "B" : "A")],
    ["tampered id", SEG.replace(".5.", ".6.")],
    ["unknown version", SEG.replace(/^v1/, "v2")],
    ["too long", "a".repeat(500)],
  ])("%s -> { ok:false } with ZERO database calls", async (_n, segmento) => {
    const r = await obtenerFacturaPublica({ segmento, claves: CLAVES });
    expect(r).toEqual({ ok: false });
    expect(withTx).not.toHaveBeenCalled();
    expect(leer).not.toHaveBeenCalled();
  });

  it("opens the tenant tx with the PUBLIC ctx taken from the verified link", async () => {
    leer.mockResolvedValue(leida());
    await obtenerFacturaPublica({ segmento: SEG, claves: CLAVES });
    expect(withTx.mock.calls[0]![0]).toEqual({
      empresaId: 3,
      sucursalId: 4,
      usuarioId: 0,
      esAdmin: false,
    });
    expect(leer.mock.calls[0]![1]).toEqual({ empresaId: 3, sucursalId: 4, facturaId: 5 });
  });

  it("returns the whitelist view for a valid link, with client shown for B01 + 9-digit RNC", async () => {
    leer.mockResolvedValue(leida());
    const r = await obtenerFacturaPublica({ segmento: SEG, claves: CLAVES });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.vista.total).toBe("236.00");
    expect(r.vista.cliente).toEqual({ visible: true, nombre: "Cliente SRL", rnc: "131234567" });
    expect(r.vista.generadoEn).toEqual(AHORA);
    const json = JSON.stringify(r);
    expect(json).not.toContain("8095550000");
    expect(json).not.toContain("Av 3");
  });

  it("shows 'Consumidor final' (visible:false) for B02", async () => {
    leer.mockResolvedValue(leida({ fuente: fuente({ tipoNcf: "B02" }) }));
    const r = await obtenerFacturaPublica({ segmento: SEG, claves: CLAVES });
    expect(r.ok && r.vista.cliente).toEqual({ visible: false });
  });

  it.each<[string, FacturaPublicaLeida | null]>([
    ["not found", null],
    ["ANULADA", leida({ fuente: fuente({ estado: "ANULADA" }) })],
    ["CANCELADA", leida({ fuente: fuente({ estado: "CANCELADA" }) })],
    ["expired", leida({ ahora: new Date("2027-01-02T12:00:01.000Z") })],
    ["empresa inactive", leida({ empresaActiva: false })],
    ["revoked", leida({ revocado: true })],
    [
      "anonymized client",
      leida({
        fuente: fuente({
          cliente: {
            nombre: "ANONIMIZADO",
            identificacionFiscal: null,
            telefono: "ANONIMIZADO",
            direccion: "ANONIMIZADO",
          },
        }),
      }),
    ],
    [
      "too many lines",
      leida({
        fuente: fuente({
          lineas: Array.from({ length: 501 }, () => fuente().lineas[0]!),
        }),
      }),
    ],
  ])("%s -> the SAME { ok:false } shape", async (_n, dato) => {
    leer.mockResolvedValue(dato);
    const r = await obtenerFacturaPublica({ segmento: SEG, claves: CLAVES });
    expect(r).toStrictEqual({ ok: false });
  });

  it("uses ahoraFallback only when the DB clock is missing, and fails closed with no clock", async () => {
    leer.mockResolvedValue(leida({ ahora: null }));
    const con = await obtenerFacturaPublica({ segmento: SEG, claves: CLAVES, ahoraFallback: AHORA });
    expect(con.ok).toBe(true);
    const sin = await obtenerFacturaPublica({ segmento: SEG, claves: CLAVES });
    expect(sin).toStrictEqual({ ok: false });
  });
});
