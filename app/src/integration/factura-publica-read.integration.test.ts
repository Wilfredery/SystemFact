/**
 * Integration — public invoice read (factura-pdf-qr T4, S5/S6/S8/S12) through the APP ROLE
 * (systemfact_app), real Postgres, RLS ON. The use case opens `withTenantTransaction` with
 * the PUBLIC ctx (usuarioId sentinel 0, esAdmin=false); fixtures are seeded on the trusted
 * harness connection.
 */
import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { construirSegmentoEnlace } from "@/modules/venta/domain/factura-enlace";
import { ANONIMIZADO_CAMPO } from "@/modules/cliente/domain/anonimizacion";
import { crearContextoPublico } from "@/modules/venta/application/contexto-publico";
import { obtenerFacturaPublica } from "@/modules/venta/application/obtener-factura-publica";
import { closeHarnessDb, getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const CLAVE = new Uint8Array(32).fill(11);
const CLAVES = new Map([["v1", CLAVE]]);
const DIA = 24 * 60 * 60 * 1000;
const TELEFONO = "8095557788";
const DIRECCION = "Calle Secreta 99";
const CEDULA = "00112345678";
const RNC_CLIENTE = "131234567";

afterAll(async () => {
  await closeHarnessDb();
});

interface Semilla {
  readonly empresaId: number;
  readonly sucursalId: number;
  readonly usuarioId: number;
  readonly productoId: number;
  readonly tipoNcf?: "B01" | "B02";
  readonly estado?: "VIGENTE" | "CANCELADA" | "ANULADA";
  readonly diasAtras?: number;
  readonly cliente?: {
    readonly nombre?: string;
    readonly identificacionFiscal?: string | null;
    readonly telefono?: string;
    readonly direccion?: string;
  };
}

let fixture: TenantFixture;
let seq = 0;

function segmento(e: number, s: number, f: number): string {
  return construirSegmentoEnlace({ version: "v1", empresaId: e, sucursalId: s, facturaId: f }, CLAVE);
}

async function sembrarFactura(s: Semilla): Promise<number> {
  const db = getHarnessDb();
  seq += 1;
  const cliente = await db.cliente.create({
    data: {
      empresaId: s.empresaId,
      nombre: s.cliente?.nombre ?? "Cliente Publico SRL",
      telefono: s.cliente?.telefono ?? TELEFONO,
      direccion: s.cliente?.direccion ?? DIRECCION,
      identificacionFiscal: s.cliente?.identificacionFiscal === undefined ? String(131000000 + seq) : s.cliente.identificacionFiscal,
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
  const tipo = s.tipoNcf ?? "B01";
  const ncf = `${tipo}${String(seq).padStart(8, "0")}`;
  const factura = await db.factura.create({
    data: {
      ventaId: venta.id,
      empresaId: s.empresaId,
      sucursalId: s.sucursalId,
      clienteId: cliente.id,
      usuarioId: s.usuarioId,
      tipoNcf: tipo,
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
  return factura.id;
}

describe("obtenerFacturaPublica (real DB, app role, RLS on)", () => {
  let a1: { empresaId: number; sucursalId: number; usuarioId: number; productoId: number };
  let b1: { empresaId: number; sucursalId: number; usuarioId: number; productoId: number };
  let cajero: string;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    a1 = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      productoId: fixture.productos.prodA1.id,
    };
    b1 = {
      empresaId: fixture.empresaB.id,
      sucursalId: fixture.sucursalB1.id,
      usuarioId: fixture.usuarios.adminB.id,
      productoId: fixture.productos.prodB1.id,
    };
    const u = await getHarnessDb().usuario.findUniqueOrThrow({
      where: { id: a1.usuarioId },
      select: { nombre: true },
    });
    cajero = u.nombre;
  });

  async function leer(e: number, s: number, f: number) {
    return obtenerFacturaPublica({ segmento: segmento(e, s, f), claves: CLAVES });
  }

  it("happy path: returns the whitelist view with expected totals and NO excluded fields", async () => {
    const f = await sembrarFactura({ ...a1, cliente: { identificacionFiscal: RNC_CLIENTE } });
    const r = await leer(a1.empresaId, a1.sucursalId, f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const v = r.vista;
    expect(v.total).toBe("236.00");
    expect(v.subtotalGravado).toBe("200.00");
    expect(v.itbis).toBe("36.00");
    expect(v.descuento).toBe("0.00");
    expect(v.tipoNcf).toBe("B01");
    expect(v.metodoPago).toBe("EFECTIVO");
    expect(v.estadoAlGenerar).toBe("VIGENTE");
    expect(v.lineas).toHaveLength(1);
    expect(v.lineas[0]).toMatchObject({ cantidad: "2", precioUnitario: "100.00", subtotalLinea: "200.00" });
    expect(v.desgloseItbis).toEqual([{ tasa: "18.00", itbis: "36.00" }]);
    const emp = await getHarnessDb().empresa.findUniqueOrThrow({ where: { id: a1.empresaId } });
    expect(v.empresa).toEqual({
      razonSocial: emp.razonSocial,
      rnc: emp.rnc,
      direccionFiscal: emp.direccionFiscal,
    });
    expect(v.cliente).toEqual({ visible: true, nombre: "Cliente Publico SRL", rnc: RNC_CLIENTE });

    const json = JSON.stringify(r);
    expect(json).not.toContain(cajero);
    expect(json).not.toContain(TELEFONO);
    expect(json).not.toContain(DIRECCION);
    expect(json).not.toContain(CEDULA);
    expect(json.toLowerCase()).not.toContain("saldo");
    expect(json).not.toContain("usuario");
    expect(json).not.toContain("descuentoAutorizadoPor");
  });

  it("B02 shows 'Consumidor final' (client hidden); a B01 cédula is never shown", async () => {
    const f02 = await sembrarFactura({ ...a1, tipoNcf: "B02" });
    const r02 = await leer(a1.empresaId, a1.sucursalId, f02);
    expect(r02.ok && r02.vista.cliente).toEqual({ visible: false });
    expect(JSON.stringify(r02)).not.toContain(RNC_CLIENTE);

    const fCed = await sembrarFactura({ ...a1, cliente: { identificacionFiscal: CEDULA } });
    const rCed = await leer(a1.empresaId, a1.sucursalId, fCed);
    expect(rCed.ok && rCed.vista.cliente).toEqual({ visible: false });
    expect(JSON.stringify(rCed)).not.toContain(CEDULA);
  });

  it("cross-tenant: a valid MAC minted for another tenant's ids cannot read this factura", async () => {
    const fA = await sembrarFactura({ ...a1 });
    const fB = await sembrarFactura({ ...b1 });
    // Valid MACs but mismatched (empresa, sucursal, factura) triples.
    expect(await leer(b1.empresaId, b1.sucursalId, fA)).toStrictEqual({ ok: false });
    expect(await leer(a1.empresaId, a1.sucursalId, fB)).toStrictEqual({ ok: false });
    expect(await leer(b1.empresaId, a1.sucursalId, fA)).toStrictEqual({ ok: false });
    expect(await leer(a1.empresaId, b1.sucursalId, fB)).toStrictEqual({ ok: false });
    // Forged ids on a valid A segment: MAC no longer matches.
    const valido = segmento(a1.empresaId, a1.sucursalId, fA).split(".");
    valido[1] = String(b1.empresaId);
    valido[2] = String(b1.sucursalId);
    expect(await obtenerFacturaPublica({ segmento: valido.join("."), claves: CLAVES })).toStrictEqual({ ok: false });
    // Sanity: the legitimate pairs do read.
    expect((await leer(a1.empresaId, a1.sucursalId, fA)).ok).toBe(true);
    expect((await leer(b1.empresaId, b1.sucursalId, fB)).ok).toBe(true);
  });

  it("sucursal mismatch (same empresa) is not found; the branch-pinned ctx reads only its sucursal", async () => {
    const f = await sembrarFactura({ ...a1 });
    expect(await leer(a1.empresaId, fixture.sucursalA2.id, f)).toStrictEqual({ ok: false });
    expect((await leer(a1.empresaId, a1.sucursalId, f)).ok).toBe(true);

    // Public ctx pinned to A2 cannot see an A1 factura even with a raw query.
    const visibles = await withTenantTransaction(
      crearContextoPublico(a1.empresaId, fixture.sucursalA2.id),
      (tx) => tx.factura.findMany({ where: { id: f }, select: { id: true } }),
      { suscripcion: "omitir" },
    );
    expect(visibles).toHaveLength(0);
  });

  it.each(["ANULADA", "CANCELADA"] as const)("%s factura -> { ok:false }", async (estado) => {
    const f = await sembrarFactura({ ...a1, estado });
    expect(await leer(a1.empresaId, a1.sucursalId, f)).toStrictEqual({ ok: false });
  });

  it("anonymized client (telefono and direccion = ANONIMIZADO) -> { ok:false }", async () => {
    const f = await sembrarFactura({
      ...a1,
      cliente: { telefono: ANONIMIZADO_CAMPO, direccion: ANONIMIZADO_CAMPO },
    });
    expect(await leer(a1.empresaId, a1.sucursalId, f)).toStrictEqual({ ok: false });
  });

  it("empresa.activa=false -> { ok:false }", async () => {
    const f = await sembrarFactura({ ...a1 });
    // The DB guard allows changing `activa` only in bootstrap mode (seed-side).
    await getHarnessDb().$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
      await tx.empresa.update({ where: { id: a1.empresaId }, data: { activa: false } });
    });
    expect(await leer(a1.empresaId, a1.sucursalId, f)).toStrictEqual({ ok: false });
  });

  it("revoked factura -> { ok:false }", async () => {
    const f = await sembrarFactura({ ...a1 });
    expect((await leer(a1.empresaId, a1.sucursalId, f)).ok).toBe(true);
    await getHarnessDb().facturaEnlaceRevocado.create({
      data: {
        facturaId: f,
        empresaId: a1.empresaId,
        sucursalId: a1.sucursalId,
        revocadoPorUsuarioId: a1.usuarioId,
      },
    });
    expect(await leer(a1.empresaId, a1.sucursalId, f)).toStrictEqual({ ok: false });
  });

  it("expiry by the DB clock: 29 days old reads, 31 days old does not", async () => {
    const reciente = await sembrarFactura({ ...a1, diasAtras: 29 });
    const vencida = await sembrarFactura({ ...a1, diasAtras: 31 });
    expect((await leer(a1.empresaId, a1.sucursalId, reciente)).ok).toBe(true);
    expect(await leer(a1.empresaId, a1.sucursalId, vencida)).toStrictEqual({ ok: false });
  });

  it("payment method stays EFECTIVO with an extra REVERTIDO COBRO (MetodoPago only has EFECTIVO today)", async () => {
    const f = await sembrarFactura({ ...a1 });
    await getHarnessDb().pago.create({
      data: {
        facturaId: f,
        empresaId: a1.empresaId,
        sucursalId: a1.sucursalId,
        usuarioId: a1.usuarioId,
        metodoPago: "EFECTIVO",
        monto: new Prisma.Decimal("236.00"),
        fecha: new Date(),
        estado: "REVERTIDO",
        tipo: "COBRO",
        correlativoRecibo: 900000 + seq,
      },
    });
    const r = await leer(a1.empresaId, a1.sucursalId, f);
    expect(r.ok && r.vista.metodoPago).toBe("EFECTIVO");
  });

  it("payment method is null when the only COBRO is REVERTIDO", async () => {
    const f = await sembrarFactura({ ...a1 });
    await getHarnessDb().pago.updateMany({ where: { facturaId: f }, data: { estado: "REVERTIDO" } });
    const r = await leer(a1.empresaId, a1.sucursalId, f);
    expect(r.ok).toBe(true);
    expect(r.ok && r.vista.metodoPago).toBeNull();
  });

  it("nonexistent factura id -> the same { ok:false }", async () => {
    expect(await leer(a1.empresaId, a1.sucursalId, 999999)).toStrictEqual({ ok: false });
  });
});
