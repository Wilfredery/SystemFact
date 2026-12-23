/**
 * Integration — the public invoice route end to end (factura-pdf-qr S12 full chain, audit H1).
 *
 * signed link -> REAL route handler `GET` (src/app/f/[segmento]/route.ts) -> REAL config loader
 * (env set per test and restored) -> REAL `obtenerFacturaPublica` (public ctx, app role, RLS on)
 * -> REAL pdfkit builder. Fixtures are seeded on the trusted harness connection.
 *
 * The signing key is random, generated here per run, and only lives in `process.env` during a
 * test: it is restored in `afterEach`, so nothing leaks to other suites.
 */
import { randomBytes } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { GET } from "@/app/f/[segmento]/route";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { construirSegmentoEnlace } from "@/modules/venta/domain/factura-enlace";
import {
  ETIQUETA_COPIA_REPRESENTACION,
  ETIQUETA_NOTAS_CREDITO_POSTERIORES,
} from "@/modules/venta/domain/factura-publica";
import { revocarEnlaceFactura } from "@/modules/venta/application/revocar-enlace-factura";
import { closeHarnessDb, getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const CLAVE_BASE64URL = randomBytes(48).toString("base64url");
const CLAVE = new Uint8Array(Buffer.from(CLAVE_BASE64URL, "base64url"));
const DIA = 24 * 60 * 60 * 1000;
const TELEFONO = "8095557788";
const DIRECCION = "Calle Secreta 99";
const VARIABLES_ENTORNO = [
  "FACTURA_PDF_PUBLICO",
  "FACTURA_LINK_KEY_VERSION",
  "FACTURA_LINK_KEY_V1",
  "APP_PUBLIC_ORIGIN",
] as const;

const entornoOriginal = new Map<string, string | undefined>();

afterAll(async () => {
  await closeHarnessDb();
});

/** Same decoding as factura-publica-pdf.test.ts: hex WinAnsi glyphs inside `[...] TJ`. */
function texto(pdf: Uint8Array): string {
  const crudo = Buffer.from(pdf).toString("latin1");
  const decodificar = new TextDecoder("windows-1252");
  return [...crudo.matchAll(/\[([^\]]*)\]\s*TJ/gs)]
    .map((m) =>
      [...m[1].matchAll(/<([0-9A-Fa-f]+)>/g)]
        .map((h) => decodificar.decode(Buffer.from(h[1], "hex")))
        .join(""),
    )
    .join(" ")
    .replace(/\s+/g, " ");
}

interface Semilla {
  readonly empresaId: number;
  readonly sucursalId: number;
  readonly usuarioId: number;
  readonly productoId: number;
  readonly estado?: "VIGENTE" | "CANCELADA" | "ANULADA";
  readonly diasAtras?: number;
}

interface FacturaSembrada {
  readonly id: number;
  readonly ncf: string;
}

let seq = 0;

async function sembrarFactura(s: Semilla): Promise<FacturaSembrada> {
  const db = getHarnessDb();
  seq += 1;
  const cliente = await db.cliente.create({
    data: {
      empresaId: s.empresaId,
      nombre: "Cliente Publico SRL",
      telefono: TELEFONO,
      direccion: DIRECCION,
      identificacionFiscal: String(131000000 + seq),
      tipoCliente: "MINORISTA",
    },
    select: { id: true },
  });
  const emision = new Date(Date.now() - (s.diasAtras ?? 1) * DIA);
  const venta = await db.venta.create({
    data: {
      empresaId: s.empresaId,
      sucursalId: s.sucursalId,
      usuarioId: s.usuarioId,
      clienteId: cliente.id,
      fecha: emision,
      estado: "CONFIRMADA",
      subtotal: new Prisma.Decimal("200.00"),
      descuento: new Prisma.Decimal("0.00"),
      descuentoTipo: "PORCENTAJE",
      itbis: new Prisma.Decimal("36.00"),
      total: new Prisma.Decimal("236.00"),
    },
    select: { id: true },
  });
  await db.detalleVenta.create({
    data: {
      ventaId: venta.id,
      productoId: s.productoId,
      cantidad: new Prisma.Decimal("2"),
      precioUnitario: new Prisma.Decimal("100.00"),
      descuentoLinea: new Prisma.Decimal("0.00"),
      descuentoTipo: "PORCENTAJE",
      tasaItbis: new Prisma.Decimal("18.00"),
      itbisLinea: new Prisma.Decimal("36.00"),
      subtotalLinea: new Prisma.Decimal("200.00"),
    },
  });
  const ncf = `B01${String(seq).padStart(8, "0")}`;
  const factura = await db.factura.create({
    data: {
      ventaId: venta.id,
      empresaId: s.empresaId,
      sucursalId: s.sucursalId,
      clienteId: cliente.id,
      usuarioId: s.usuarioId,
      tipoNcf: "B01",
      ncf,
      correlativoInterno: `FAC-${ncf}`,
      estado: s.estado ?? "VIGENTE",
      subtotalGravado: new Prisma.Decimal("200.00"),
      itbis: new Prisma.Decimal("36.00"),
      subtotalExento: new Prisma.Decimal("0.00"),
      descuento: new Prisma.Decimal("0.00"),
      total: new Prisma.Decimal("236.00"),
      fechaEmision: emision,
    },
    select: { id: true },
  });
  await db.pago.create({
    data: {
      facturaId: factura.id,
      empresaId: s.empresaId,
      sucursalId: s.sucursalId,
      usuarioId: s.usuarioId,
      metodoPago: "EFECTIVO",
      monto: new Prisma.Decimal("236.00"),
      fecha: emision,
      estado: "APLICADO",
      tipo: "COBRO",
      correlativoRecibo: seq,
    },
  });
  return { id: factura.id, ncf };
}

function segmento(e: number, s: number, f: number, version = "v1"): string {
  return construirSegmentoEnlace({ version, empresaId: e, sucursalId: s, facturaId: f }, CLAVE);
}

function pedir(seg: string): Promise<Response> {
  return GET(new Request(`https://example.test/f/${seg}`), { params: Promise.resolve({ segmento: seg }) });
}

function cabeceras(r: Response): Array<[string, string]> {
  return [...r.headers.entries()].sort(([a], [b]) => a.localeCompare(b));
}

interface Foto {
  readonly status: number;
  readonly cuerpo: string;
  readonly cabeceras: Array<[string, string]>;
}

async function foto404(seg: string): Promise<Foto> {
  const r = await pedir(seg);
  return { status: r.status, cuerpo: await r.text(), cabeceras: cabeceras(r) };
}

describe("GET /f/[segmento] (real route, config, use case, DB, PDF)", () => {
  let fixture: TenantFixture;
  let a1: { empresaId: number; sucursalId: number; usuarioId: number; productoId: number };
  let cajero: string;
  let ctxAdminA: TenantCtx;

  beforeEach(async () => {
    for (const nombre of VARIABLES_ENTORNO) entornoOriginal.set(nombre, process.env[nombre]);
    process.env.FACTURA_PDF_PUBLICO = "true";
    process.env.FACTURA_LINK_KEY_VERSION = "v1";
    process.env.FACTURA_LINK_KEY_V1 = CLAVE_BASE64URL;
    process.env.APP_PUBLIC_ORIGIN = "https://example.test";

    fixture = await seedTenantFixture();
    a1 = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      productoId: fixture.productos.prodA1.id,
    };
    ctxAdminA = { empresaId: a1.empresaId, sucursalId: a1.sucursalId, usuarioId: a1.usuarioId, esAdmin: true };
    const u = await getHarnessDb().usuario.findUniqueOrThrow({
      where: { id: a1.usuarioId },
      select: { nombre: true },
    });
    cajero = u.nombre;
  });

  afterEach(() => {
    for (const nombre of VARIABLES_ENTORNO) {
      const previo = entornoOriginal.get(nombre);
      if (previo === undefined) delete process.env[nombre];
      else process.env[nombre] = previo;
    }
    entornoOriginal.clear();
  });

  async function referencia404(): Promise<Foto> {
    return foto404(segmento(a1.empresaId, a1.sucursalId, 999999));
  }

  it("valid link: 200 PDF with security headers, no cookie, mandatory labels, NCF, no cashier/phone/address", async () => {
    const f = await sembrarFactura({ ...a1 });
    const r = await pedir(segmento(a1.empresaId, a1.sucursalId, f.id));

    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="factura.pdf"');
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("set-cookie")).toBeNull();

    const bytes = new Uint8Array(await r.arrayBuffer());
    expect(Buffer.from(bytes.subarray(0, 4)).toString("latin1")).toBe("%PDF");
    const t = texto(bytes);
    expect(t).toContain(f.ncf);
    expect(t).toContain(ETIQUETA_COPIA_REPRESENTACION.replace(/\s+/g, " "));
    expect(t).toContain(ETIQUETA_NOTAS_CREDITO_POSTERIORES.replace(/\s+/g, " "));
    expect(t).not.toContain(cajero);
    expect(t).not.toContain(TELEFONO);
    expect(t).not.toContain(DIRECCION);
  });

  it("flag unset: the generic 404", async () => {
    const f = await sembrarFactura({ ...a1 });
    const seg = segmento(a1.empresaId, a1.sucursalId, f.id);
    delete process.env.FACTURA_PDF_PUBLICO;
    const r = await foto404(seg);
    expect(r.status).toBe(404);
    expect(r.cuerpo).toBe("Not found");
  });

  it("forged MAC, wrong sucursal and unknown version: the SAME 404 (status, body and all headers)", async () => {
    const f = await sembrarFactura({ ...a1 });
    const valido = segmento(a1.empresaId, a1.sucursalId, f.id);

    const partes = valido.split(".");
    const mac = partes[4];
    partes[4] = (mac.startsWith("A") ? "B" : "A") + mac.slice(1);
    const falsificado = partes.join(".");

    // Valid MAC, but minted for another branch of the same empresa.
    const otraSucursal = segmento(a1.empresaId, fixture.sucursalA2.id, f.id);
    const versionDesconocida = `v9${valido.slice(valido.indexOf("."))}`;

    const base = await referencia404();
    expect(base.status).toBe(404);
    expect(base.cuerpo).toBe("Not found");
    for (const seg of [falsificado, otraSucursal, versionDesconocida]) {
      expect(await foto404(seg)).toEqual(base);
    }
  });

  it("revoked link: the same 404, while another invoice's link still serves 200", async () => {
    const f1 = await sembrarFactura({ ...a1 });
    const f2 = await sembrarFactura({ ...a1 });
    const seg1 = segmento(a1.empresaId, a1.sucursalId, f1.id);
    const seg2 = segmento(a1.empresaId, a1.sucursalId, f2.id);
    expect((await pedir(seg1)).status).toBe(200);

    const rev = await withTenantTransaction(ctxAdminA, (tx) => revocarEnlaceFactura(tx, ctxAdminA, { facturaId: f1.id }), {
      suscripcion: "omitir",
    });
    expect(rev.ok).toBe(true);

    expect(await foto404(seg1)).toEqual(await referencia404());
    expect((await pedir(seg2)).status).toBe(200);
  });

  it("invoice older than 30 days (backdated on the harness connection): the same 404", async () => {
    const f = await sembrarFactura({ ...a1 });
    const seg = segmento(a1.empresaId, a1.sucursalId, f.id);
    expect((await pedir(seg)).status).toBe(200);

    await getHarnessDb().factura.update({
      where: { id: f.id },
      data: { fechaEmision: new Date(Date.now() - 31 * DIA) },
    });
    expect(await foto404(seg)).toEqual(await referencia404());
  });

  it.each(["CANCELADA", "ANULADA"] as const)("%s invoice: the same 404", async (estado) => {
    const f = await sembrarFactura({ ...a1, estado });
    expect(await foto404(segmento(a1.empresaId, a1.sucursalId, f.id))).toEqual(await referencia404());
  });
});
