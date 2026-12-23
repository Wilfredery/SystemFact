import { ANONIMIZADO_CAMPO } from "../../cliente/domain/anonimizacion";
import {
  construirFacturaPublica,
  decidirDatosClientePublico,
  esClienteAnonimizado,
  ETIQUETA_COPIA_REPRESENTACION,
  ETIQUETA_NOTAS_CREDITO_POSTERIORES,
  FACTURA_DEMASIADAS_LINEAS,
  LIMITE_LINEAS_PDF,
  type FacturaPublicaFuente,
} from "./factura-publica";

describe("decidirDatosClientePublico", () => {
  it("shows name + RNC only for B01 with 9 digits (hyphens/spaces stripped)", () => {
    expect(
      decidirDatosClientePublico({ tipoNcf: "B01", nombre: "ACME SRL", identificacionFiscal: "1-31-12345-6" }),
    ).toEqual({ visible: true, nombre: "ACME SRL", rnc: "131123456" });
    expect(
      decidirDatosClientePublico({ tipoNcf: "B01", nombre: "ACME", identificacionFiscal: " 131 123 456 " }),
    ).toEqual({ visible: true, nombre: "ACME", rnc: "131123456" });
  });

  it.each([
    ["B02", "131123456"],
    ["B04", "131123456"],
    ["B01", "00112345678"],
    ["B01", "001-1234567-8"],
    ["B01", "13112345"],
    ["B01", "1311234567"],
    ["B01", ""],
    ["B01", null],
    ["B01", "13112345A"],
  ])("hides for %s / %s", (tipoNcf, id) => {
    expect(
      decidirDatosClientePublico({ tipoNcf, nombre: "X", identificacionFiscal: id }),
    ).toEqual({ visible: false });
  });
});

describe("esClienteAnonimizado", () => {
  it("requires both telefono AND direccion equal to ANONIMIZADO_CAMPO", () => {
    expect(esClienteAnonimizado({ telefono: ANONIMIZADO_CAMPO, direccion: ANONIMIZADO_CAMPO })).toBe(true);
    expect(esClienteAnonimizado({ telefono: ANONIMIZADO_CAMPO, direccion: "Calle 1" })).toBe(false);
    expect(esClienteAnonimizado({ telefono: "809", direccion: ANONIMIZADO_CAMPO })).toBe(false);
    expect(esClienteAnonimizado({ telefono: null, direccion: null })).toBe(false);
  });
});

function fuente(extra: Partial<FacturaPublicaFuente> = {}): FacturaPublicaFuente {
  return {
    empresa: { razonSocial: "ShineTechData SRL", rnc: "131123456", direccionFiscal: "Av. 1" },
    sucursal: { nombre: "Principal", direccion: "Calle 2" },
    ncf: "B0100000001",
    tipoNcf: "B01",
    fechaEmision: new Date("2026-12-01T15:00:00.000Z"),
    estado: "VIGENTE",
    lineas: [
      { descripcion: "Arroz", cantidad: "2.000", precioUnitario: "50.00", tasaItbis: "18.00", subtotalLinea: "100.00", itbisLinea: "18.00" },
      { descripcion: "Pan", cantidad: "1.000", precioUnitario: "10.00", tasaItbis: "0.00", subtotalLinea: "10.00", itbisLinea: "0.00" },
      { descripcion: "Leche", cantidad: "1.000", precioUnitario: "20.00", tasaItbis: "18.00", subtotalLinea: "20.00", itbisLinea: "3.60" },
    ],
    descuento: "0.00",
    subtotalGravado: "120.00",
    subtotalExento: "10.00",
    itbis: "21.60",
    total: "151.60",
    metodoPago: "EFECTIVO",
    cliente: { nombre: "ACME SRL", identificacionFiscal: "131-12345-6", telefono: "8095550000", direccion: "Secreta 9" },
    ...extra,
  };
}
const ahora = new Date("2026-12-10T12:00:00.000Z");

describe("construirFacturaPublica", () => {
  it("builds the whitelisted DTO with per-rate ITBIS, labels data and generation info", () => {
    const r = construirFacturaPublica(fuente(), ahora);
    if (!r.ok) throw new Error("expected ok");
    const v = r.data;
    expect(v.ncf).toBe("B0100000001");
    expect(v.total).toBe("151.60");
    expect(v.desgloseItbis).toEqual([
      { tasa: "18.00", itbis: "21.60" },
      { tasa: "0.00", itbis: "0.00" },
    ]);
    expect(v.cliente).toEqual({ visible: true, nombre: "ACME SRL", rnc: "131123456" });
    expect(v.generadoEn).toEqual(ahora);
    expect(v.estadoAlGenerar).toBe("VIGENTE");
    expect(v.lineas).toHaveLength(3);
  });

  it("shows Consumidor final data (hidden) for B02", () => {
    const r = construirFacturaPublica(fuente({ tipoNcf: "B02" }), ahora);
    if (!r.ok) throw new Error("expected ok");
    expect(r.data.cliente).toEqual({ visible: false });
  });

  it("never leaks excluded fields, even when the source carries them", () => {
    const sucio = {
      ...fuente(),
      saldo: "999.11",
      descuentoAutorizadoPor: "Jefe Secreto",
      costoUnitario: "77.77",
      nombreUsuario: "cajero42",
      usuarioNombre: "Maria Cajera",
      telefono: "8095550000",
      lineas: fuente().lineas.map((l) => ({ ...l, costoPromedio: "55.55", productoId: 31337 })),
      cliente: { ...fuente().cliente, cedula: "00112345678" },
    };
    const r = construirFacturaPublica(sucio, ahora);
    if (!r.ok) throw new Error("expected ok");
    const json = JSON.stringify(r.data);
    for (const s of ["999.11", "Jefe Secreto", "77.77", "cajero42", "Maria Cajera", "8095550000", "Secreta 9", "55.55", "31337", "00112345678", "saldo", "usuario"]) {
      expect(json).not.toContain(s);
    }
  });

  it("never exposes a cédula even if identificacionFiscal is a cédula", () => {
    const r = construirFacturaPublica(
      fuente({ cliente: { nombre: "Juan", identificacionFiscal: "001-1234567-8", telefono: null, direccion: null } }),
      ahora,
    );
    if (!r.ok) throw new Error("expected ok");
    expect(JSON.stringify(r.data)).not.toContain("1234567");
    expect(r.data.cliente).toEqual({ visible: false });
  });

  it("accepts exactly LIMITE_LINEAS_PDF lines and rejects one more", () => {
    expect(LIMITE_LINEAS_PDF).toBe(500);
    const una = fuente().lineas[0];
    const ok = construirFacturaPublica(fuente({ lineas: Array(500).fill(una) }), ahora);
    expect(ok.ok).toBe(true);
    const mal = construirFacturaPublica(fuente({ lineas: Array(501).fill(una) }), ahora);
    expect(mal).toEqual({
      ok: false,
      code: FACTURA_DEMASIADAS_LINEAS,
      message: expect.any(String),
    });
    expect(FACTURA_DEMASIADAS_LINEAS).toBe("FACTURA_DEMASIADAS_LINEAS");
  });

  it("exports the mandatory labels verbatim", () => {
    expect(ETIQUETA_COPIA_REPRESENTACION).toBe(
      "COPIA / REPRESENTACIÓN IMPRESA — sin valor fiscal propio — no es comprobante fiscal electrónico",
    );
    expect(ETIQUETA_NOTAS_CREDITO_POSTERIORES).toBe(
      "Notas de crédito posteriores no se reflejan en esta copia",
    );
  });
});
