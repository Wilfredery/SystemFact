/**
 * Integration — Clientes PR4 V2-7: anonymization is refused while the client has
 * a pending derived balance (real DB `systemfact_test`, RLS ON). The guard reads
 * the canonical ADR-017 aggregate through the cobros `SaldoClientePort`; the code
 * under test runs as the app role inside `withTenantTransaction`, seeding runs on
 * the superuser harness client.
 *
 * KNOWN LIMIT (reported to the owner, not tested as passing): FACTURA/VENTA RLS
 * policies filter by `app.current_sucursal_id`, which is never empty, so under the
 * app role every document read (the balance AND the fiscal-document probe that
 * picks COMPLETA vs PARCIAL) sees only the acting branch. These tests therefore
 * seed every document in the acting branch (A1).
 */

import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { anonimizarCliente } from "@/modules/cliente/application/anonimizar-cliente";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const RNC_OK = "131045677";

describe("cliente anonimizar vs saldo pendiente (real DB, RLS)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;
  let reciboSeq = 0;
  let ncfSeq = 0;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
  });

  async function crearClienteConCredito(): Promise<number> {
    const c = await getHarnessDb().cliente.create({
      data: {
        empresaId: ctxA.empresaId,
        nombre: "Cliente con credito",
        telefono: "809-555-0000",
        direccion: "Av. 1",
        identificacionFiscal: RNC_OK,
        tipoCliente: "CREDITO",
        creditoHabilitado: true,
        limiteCredito: new Prisma.Decimal("20000.00"),
        plazoCreditoDias: 30,
      },
      select: { id: true },
    });
    return c.id;
  }

  async function crearFactura(
    clienteId: number,
    total: string,
    sucursalId: number = ctxA.sucursalId,
  ): Promise<number> {
    ncfSeq += 1;
    const ncf = `B0100${String(ncfSeq).padStart(6, "0")}`;
    const f = await getHarnessDb().factura.create({
      data: {
        empresaId: ctxA.empresaId,
        sucursalId,
        clienteId,
        usuarioId: ctxA.usuarioId,
        tipoNcf: "B01",
        ncf,
        correlativoInterno: `FAC-${ncf}`,
        estado: "VIGENTE",
        subtotalGravado: new Prisma.Decimal(total),
        itbis: new Prisma.Decimal("0.00"),
        subtotalExento: new Prisma.Decimal("0.00"),
        descuento: new Prisma.Decimal("0.00"),
        total: new Prisma.Decimal(total),
        fechaEmision: new Date("2026-09-01T12:00:00.000Z"),
      },
      select: { id: true },
    });
    return f.id;
  }

  async function cobrar(facturaId: number, monto: string): Promise<void> {
    reciboSeq += 1;
    await getHarnessDb().pago.create({
      data: {
        facturaId,
        empresaId: ctxA.empresaId,
        sucursalId: ctxA.sucursalId,
        usuarioId: ctxA.usuarioId,
        metodoPago: "EFECTIVO",
        monto: new Prisma.Decimal(monto),
        fecha: new Date("2026-09-05T12:00:00.000Z"),
        estado: "APLICADO",
        tipo: "COBRO",
        correlativoRecibo: reciboSeq,
      },
    });
  }

  const anonimizar = (id: number) =>
    withTenantTransaction(ctxA, (tx) => anonimizarCliente(tx, ctxA, { id }));

  const leer = (id: number) => getHarnessDb().cliente.findUniqueOrThrow({ where: { id } });
  const totalAuditoriasCliente = () =>
    getHarnessDb().movimientoAuditoria.count({ where: { entidad: "Cliente" } });

  it("a client with a pending balance is refused with CLIENTE_TIENE_SALDO_PENDIENTE: zero writes, zero audit rows", async () => {
    const id = await crearClienteConCredito();
    await crearFactura(id, "1000.00");
    const antes = await leer(id);
    const auditorias = await totalAuditoriasCliente();

    const r = await anonimizar(id);
    expect(r).toEqual({
      ok: false,
      code: "CLIENTE_TIENE_SALDO_PENDIENTE",
      message:
        "El cliente todavía debe dinero. Debe cobrarse o saldarse antes de anonimizar sus datos",
    });
    expect(await leer(id)).toEqual(antes);
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  it("a partially paid invoice still counts as pending", async () => {
    const id = await crearClienteConCredito();
    const factura = await crearFactura(id, "1000.00");
    await cobrar(factura, "999.99");

    const r = await anonimizar(id);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_TIENE_SALDO_PENDIENTE" });
    expect((await leer(id)).telefono).toBe("809-555-0000");
  });

  it("once the balance is settled the PARCIAL anonymization proceeds and audits once", async () => {
    const id = await crearClienteConCredito();
    const factura = await crearFactura(id, "1000.00");
    expect(await anonimizar(id)).toMatchObject({ ok: false, code: "CLIENTE_TIENE_SALDO_PENDIENTE" });

    await cobrar(factura, "1000.00"); // derived balance is now 0.00
    const r = await anonimizar(id);
    expect(r).toMatchObject({ ok: true, data: { modo: "PARCIAL" } });

    expect(await leer(id)).toMatchObject({
      activo: false,
      telefono: "ANONIMIZADO",
      direccion: "ANONIMIZADO",
      nombre: "Cliente con credito",
      identificacionFiscal: RNC_OK,
    });
    const filas = await getHarnessDb().movimientoAuditoria.findMany({
      where: { entidad: "Cliente", idEntidad: String(id) },
    });
    expect(filas).toHaveLength(1);
    expect(filas[0].motivo).toBe("cliente.anonimizado.ley-172-13");
  });

  it("another client's pending balance does not block this one", async () => {
    const otro = await crearClienteConCredito();
    await crearFactura(otro, "1000.00");
    const sinDeuda = await getHarnessDb().cliente.create({
      data: {
        empresaId: ctxA.empresaId,
        nombre: "Sin deuda",
        telefono: "1",
        direccion: "1",
        tipoCliente: "MINORISTA",
      },
      select: { id: true },
    });
    const venta = await getHarnessDb().venta.create({
      data: {
        empresaId: ctxA.empresaId,
        sucursalId: ctxA.sucursalId,
        usuarioId: ctxA.usuarioId,
        clienteId: sinDeuda.id,
        fecha: new Date("2026-01-10T00:00:00.000Z"),
        estado: "CANCELADA",
        subtotal: "1.00",
        descuento: "0.00",
        descuentoTipo: "MONTO",
        itbis: "0.00",
        total: "1.00",
      },
    });
    expect(venta.id).toBeGreaterThan(0);

    const r = await anonimizar(sinDeuda.id); // PARCIAL (has a sale), no receivable
    expect(r).toMatchObject({ ok: true, data: { modo: "PARCIAL" } });
  });

  it("COMPLETA (no fiscal documents) is unaffected by the guard", async () => {
    const sinDocs = await getHarnessDb().cliente.create({
      data: {
        empresaId: ctxA.empresaId,
        nombre: "Sin documentos",
        telefono: "1",
        direccion: "1",
        tipoCliente: "MINORISTA",
      },
      select: { id: true },
    });
    const r = await anonimizar(sinDocs.id);
    expect(r).toMatchObject({ ok: true, data: { modo: "COMPLETA" } });
    expect((await leer(sinDocs.id)).nombre).toBe("Cliente anonimizado");
  });

  it("the balance guard runs AFTER the client row lock is taken (a second connection cannot lock the row meanwhile)", async () => {
    const id = await crearClienteConCredito();
    await cobrar(await crearFactura(id, "100.00"), "100.00"); // PARCIAL: the guard runs
    let bloqueadaDuranteSaldo: boolean | null = null;
    const saldoPort = {
      tieneSaldoPendiente: async () => {
        // Separate (superuser) connection: NOWAIT fails iff the row is locked.
        try {
          await getHarnessDb().$queryRaw`SELECT id FROM "CLIENTE" WHERE id = ${id} FOR UPDATE NOWAIT`;
          bloqueadaDuranteSaldo = false;
        } catch {
          bloqueadaDuranteSaldo = true;
        }
        return false;
      },
    };
    const r = await withTenantTransaction(ctxA, (tx) =>
      anonimizarCliente(tx, ctxA, { id }, saldoPort),
    );
    expect(r.ok).toBe(true);
    expect(bloqueadaDuranteSaldo).toBe(true);
  });
});
