/**
 * Integration — admin revokes the PUBLIC link of one invoice (factura-pdf-qr T7, S7/S12)
 * through the APP ROLE (systemfact_app) inside withTenantTransaction, real Postgres, RLS ON.
 *
 * The transaction body is the exact one `revocarEnlaceFacturaAction` runs (use case under
 * `withTenantTransaction`); fixtures are seeded on the trusted harness connection.
 *
 * Fixture teardown: none. FACTURA_ENLACE_REVOCADO is append-only (trigger) and
 * `setup-env.ts` truncates before every test.
 */
import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { construirSegmentoEnlace } from "@/modules/venta/domain/factura-enlace";
import { obtenerFacturaPublica } from "@/modules/venta/application/obtener-factura-publica";
import {
  consultarEstadoEnlaceFactura,
  revocarEnlaceFactura,
} from "@/modules/venta/application/revocar-enlace-factura";
import {
  closeHarnessDb,
  getHarnessDb,
  nombreUsuarioFixture,
  seedTenantFixture,
  type TenantFixture,
} from "./setup/fixtures";

const CLAVE = new Uint8Array(32).fill(23);
const CLAVES = new Map([["v1", CLAVE]]);

afterAll(async () => {
  await closeHarnessDb();
});

describe("revocarEnlaceFactura (real DB, app role, RLS on)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx; // admin, empresa A, sucursal A1
  let ctxA2: TenantCtx; // admin, empresa A, sucursal A2
  let ctxB: TenantCtx; // admin, empresa B
  let ctxOperador: TenantCtx; // non-admin, empresa A, sucursal A1
  let seq = 0;

  /** VIGENTE invoice with sale, one line and a payment, so the PUBLIC read can serve it. */
  async function crearFactura(
    c: { empresaId: number; sucursalId: number; usuarioId: number },
    productoId: number,
  ): Promise<number> {
    const db = getHarnessDb();
    seq += 1;
    const emision = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const cliente = await db.cliente.create({
      data: {
        empresaId: c.empresaId,
        nombre: `Cliente ${seq}`,
        telefono: "8095550000",
        direccion: "Calle 1",
        identificacionFiscal: String(131000000 + seq),
        tipoCliente: "MINORISTA",
      },
      select: { id: true },
    });
    const venta = await db.venta.create({
      data: {
        empresaId: c.empresaId,
        sucursalId: c.sucursalId,
        usuarioId: c.usuarioId,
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
        productoId,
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
        empresaId: c.empresaId,
        sucursalId: c.sucursalId,
        clienteId: cliente.id,
        usuarioId: c.usuarioId,
        tipoNcf: "B01",
        ncf,
        correlativoInterno: `FAC-${ncf}`,
        estado: "VIGENTE",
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
        empresaId: c.empresaId,
        sucursalId: c.sucursalId,
        usuarioId: c.usuarioId,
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

  /** A REAL Administrador (role row, user pinned to `sucursalId`): roles come from the DB. */
  async function crearUsuario(
    empresaId: number,
    sucursalId: number,
    rolNombre: string,
    etiqueta: string,
  ): Promise<TenantCtx> {
    const db = getHarnessDb();
    let rol = await db.rol.findFirst({ where: { nombre: rolNombre } });
    if (rol === null) {
      rol = await db.rol.create({ data: { nombre: rolNombre, descripcion: "Integration harness role" } });
    }
    const u = await db.usuario.create({
      data: {
        empresaId,
        sucursalId,
        nombre: etiqueta,
        nombreUsuario: await nombreUsuarioFixture(empresaId, etiqueta),
        passwordHash: "test-hash",
        roles: { create: { rolId: rol.id } },
      },
      select: { id: true },
    });
    return { empresaId, sucursalId, usuarioId: u.id, esAdmin: rolNombre === "Administrador" };
  }

  function revocar(c: TenantCtx, facturaId: number) {
    return withTenantTransaction(c, (tx) => revocarEnlaceFactura(tx, c, { facturaId }), {
      suscripcion: "omitir",
    });
  }

  async function filasRevocadas() {
    return getHarnessDb().facturaEnlaceRevocado.findMany({ orderBy: { facturaId: "asc" } });
  }

  async function auditoriasEnlace(facturaId?: number) {
    return getHarnessDb().movimientoAuditoria.findMany({
      where: { entidad: "FacturaEnlace", ...(facturaId === undefined ? {} : { idEntidad: String(facturaId) }) },
    });
  }

  function segmento(e: number, s: number, f: number): string {
    return construirSegmentoEnlace({ version: "v1", empresaId: e, sucursalId: s, facturaId: f }, CLAVE);
  }

  async function leerPublico(e: number, s: number, f: number) {
    return obtenerFacturaPublica({ segmento: segmento(e, s, f), claves: CLAVES });
  }

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
    ctxA2 = await crearUsuario(fixture.empresaA.id, fixture.sucursalA2.id, "Administrador", "intadmin-a2");
    ctxB = await crearUsuario(fixture.empresaB.id, fixture.sucursalB1.id, "Administrador", "intadmin-b");
    ctxOperador = await crearUsuario(fixture.empresaA.id, fixture.sucursalA1.id, "Operador", "intoper-enlace");
  });

  it("admin revokes: row carries the invoice's OWN sucursalId and the acting admin; ONE audit row", async () => {
    const f = await crearFactura(ctxA, fixture.productos.prodA1.id);

    const r = await revocar(ctxA, f);

    expect(r).toEqual({ ok: true, data: { facturaId: f, yaRevocado: false } });
    const filas = await filasRevocadas();
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      facturaId: f,
      empresaId: ctxA.empresaId,
      sucursalId: fixture.sucursalA1.id,
      revocadoPorUsuarioId: ctxA.usuarioId,
    });
    const audits = await auditoriasEnlace(f);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      empresaId: ctxA.empresaId,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: ctxA.usuarioId,
      accion: "ACTUALIZAR",
      entidad: "FacturaEnlace",
      idEntidad: String(f),
      valorAnterior: null,
      valorNuevo: JSON.stringify({ enlacePublico: "REVOCADO" }),
    });
  });

  it("a branch-A2 admin revokes an A2 invoice: the row stores A2 (the invoice's branch)", async () => {
    const f = await crearFactura(ctxA2, fixture.productos.prodA1.id);

    const r = await revocar(ctxA2, f);

    expect(r.ok).toBe(true);
    const [fila] = await filasRevocadas();
    expect(fila?.sucursalId).toBe(fixture.sucursalA2.id);
  });

  it("a non-admin writes nothing: NO_AUTORIZADO, zero revocation rows, zero audit rows", async () => {
    const f = await crearFactura(ctxA, fixture.productos.prodA1.id);

    const r = await revocar(ctxOperador, f);

    expect(r).toEqual({
      ok: false,
      code: "NO_AUTORIZADO",
      message: "No tiene permisos para revocar el enlace público",
    });
    expect(await filasRevocadas()).toHaveLength(0);
    expect(await auditoriasEnlace()).toHaveLength(0);
    // The link still works for the public reader.
    expect((await leerPublico(ctxA.empresaId, ctxA.sucursalId, f)).ok).toBe(true);
  });

  it("is idempotent: the second revoke succeeds, keeps ONE row and ONE audit row", async () => {
    const f = await crearFactura(ctxA, fixture.productos.prodA1.id);

    const primera = await revocar(ctxA, f);
    const [antes] = await filasRevocadas();
    const segunda = await revocar(ctxA, f);

    expect(primera).toEqual({ ok: true, data: { facturaId: f, yaRevocado: false } });
    expect(segunda).toEqual({ ok: true, data: { facturaId: f, yaRevocado: true } });
    const filas = await filasRevocadas();
    expect(filas).toHaveLength(1);
    expect(filas[0]).toEqual(antes);
    expect(await auditoriasEnlace(f)).toHaveLength(1);
  });

  it("two CONCURRENT revokes: no error to either caller, one row, one audit row", async () => {
    const f = await crearFactura(ctxA, fixture.productos.prodA1.id);

    const [x, y] = await Promise.all([revocar(ctxA, f), revocar(ctxA, f)]);

    expect(x.ok).toBe(true);
    expect(y.ok).toBe(true);
    expect(await filasRevocadas()).toHaveLength(1);
    expect(await auditoriasEnlace(f)).toHaveLength(1);
  });

  it("tenant B revoking tenant A's factura writes nothing and reports not found", async () => {
    const f = await crearFactura(ctxA, fixture.productos.prodA1.id);

    const r = await revocar(ctxB, f);

    expect(r).toEqual({ ok: false, code: "FACTURA_NO_ENCONTRADA", message: "Factura no encontrada" });
    expect(await filasRevocadas()).toHaveLength(0);
    expect(await auditoriasEnlace()).toHaveLength(0);
    expect((await leerPublico(ctxA.empresaId, ctxA.sucursalId, f)).ok).toBe(true);
  });

  it("a branch-A1 admin cannot revoke an A2 invoice of the same empresa: not found, nothing written", async () => {
    const f = await crearFactura(ctxA2, fixture.productos.prodA1.id);

    const r = await revocar(ctxA, f);

    expect(r).toEqual({ ok: false, code: "FACTURA_NO_ENCONTRADA", message: "Factura no encontrada" });
    expect(await filasRevocadas()).toHaveLength(0);
    expect(await auditoriasEnlace()).toHaveLength(0);
  });

  it("an unknown invoice id is not found and writes nothing", async () => {
    const r = await revocar(ctxA, 999999);
    expect(r).toEqual({ ok: false, code: "FACTURA_NO_ENCONTRADA", message: "Factura no encontrada" });
    expect(await filasRevocadas()).toHaveLength(0);
    expect(await auditoriasEnlace()).toHaveLength(0);
  });

  it("after the revoke the public read of THAT invoice is { ok:false }; another invoice's link still works", async () => {
    const revocada = await crearFactura(ctxA, fixture.productos.prodA1.id);
    const otra = await crearFactura(ctxA, fixture.productos.prodA1.id);
    expect((await leerPublico(ctxA.empresaId, ctxA.sucursalId, revocada)).ok).toBe(true);

    await revocar(ctxA, revocada);

    expect(await leerPublico(ctxA.empresaId, ctxA.sucursalId, revocada)).toStrictEqual({ ok: false });
    expect((await leerPublico(ctxA.empresaId, ctxA.sucursalId, otra)).ok).toBe(true);
  });

  it("consultarEstadoEnlaceFactura: admin sees the revoked flag, non-admin sees nothing, other tenant sees not revoked", async () => {
    const f = await crearFactura(ctxA, fixture.productos.prodA1.id);
    const estado = (c: TenantCtx) =>
      withTenantTransaction(c, (tx) => consultarEstadoEnlaceFactura(tx, c, { facturaId: f }), {
        suscripcion: "omitir",
      });

    expect(await estado(ctxA)).toEqual({ esAdmin: true, revocado: false });
    await revocar(ctxA, f);
    expect(await estado(ctxA)).toEqual({ esAdmin: true, revocado: true });
    expect(await estado(ctxOperador)).toEqual({ esAdmin: false, revocado: false });
    expect(await estado(ctxB)).toEqual({ esAdmin: true, revocado: false });
  });
});
