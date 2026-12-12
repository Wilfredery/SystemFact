/**
 * Integration — PR5 (L8, design v2 W2-1/W2-2/W2-5): the cliente "in use" probes are
 * COMPANY-WIDE, not branch-scoped (real DB `systemfact_test`, RLS ON). The code under
 * test runs as the `systemfact_app` role inside `withTenantTransaction`, acting as the
 * admin of branch A1; documents are seeded on the superuser harness client in A2 (or in
 * ANOTHER empresa) so only a company-wide read can see them.
 *
 * Outcomes can only become MORE CONSERVATIVE: a refusal, or PARCIAL instead of COMPLETA
 * (COMPLETA would erase a client that another branch's fiscal documents still point to).
 */

import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { conSucursalAmpliadaEnTx } from "@/modules/tenant/infrastructure/widen-sucursal-guc";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { anonimizarCliente } from "@/modules/cliente/application/anonimizar-cliente";
import { desactivarCliente } from "@/modules/cliente/application/desactivar-cliente";
import { exportarDatosCliente } from "@/modules/cliente/application/exportar-datos-cliente";
import { tieneVentasNoCanceladas } from "@/modules/cliente/infrastructure/cliente-repository";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const RNC_OK = "131045677";

describe("cliente probes are company-wide (real DB, RLS, acting in A1)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;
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

  async function crearCliente(): Promise<number> {
    const c = await getHarnessDb().cliente.create({
      data: {
        empresaId: ctxA.empresaId,
        nombre: "Cliente multi sucursal",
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

  async function crearVenta(
    clienteId: number,
    sucursalId: number,
    estado: "BORRADOR" | "CONFIRMADA" | "CANCELADA",
    empresaId: number = ctxA.empresaId,
    usuarioId: number = ctxA.usuarioId,
  ): Promise<number> {
    const v = await getHarnessDb().venta.create({
      data: {
        empresaId,
        sucursalId,
        usuarioId,
        clienteId,
        fecha: new Date("2026-01-10T00:00:00.000Z"),
        estado,
        subtotal: "100.00",
        descuento: "0.00",
        descuentoTipo: "MONTO",
        itbis: "0.00",
        total: "100.00",
      },
      select: { id: true },
    });
    return v.id;
  }

  async function crearFactura(
    clienteId: number,
    sucursalId: number,
    total = "1000.00",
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

  async function cobrar(facturaId: number, sucursalId: number, monto: string, seq: number) {
    await getHarnessDb().pago.create({
      data: {
        facturaId,
        empresaId: ctxA.empresaId,
        sucursalId,
        usuarioId: ctxA.usuarioId,
        metodoPago: "EFECTIVO",
        monto: new Prisma.Decimal(monto),
        fecha: new Date("2026-09-05T12:00:00.000Z"),
        estado: "APLICADO",
        tipo: "COBRO",
        correlativoRecibo: seq,
      },
    });
  }

  const desactivar = (id: number) =>
    withTenantTransaction(ctxA, (tx) => desactivarCliente(tx, ctxA, { id }));
  const anonimizar = (id: number) =>
    withTenantTransaction(ctxA, (tx) => anonimizarCliente(tx, ctxA, { id }));
  const leer = (id: number) => getHarnessDb().cliente.findUniqueOrThrow({ where: { id } });
  const auditoriasCliente = (id: number) =>
    getHarnessDb().movimientoAuditoria.findMany({
      where: { entidad: "Cliente", idEntidad: String(id) },
    });

  it("desactivar: a non-cancelled venta ONLY in A2 refuses with CLIENTE_TIENE_VENTAS", async () => {
    const id = await crearCliente();
    await crearVenta(id, fixture.sucursalA2.id, "CONFIRMADA");
    const antes = await leer(id);

    const r = await desactivar(id);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_TIENE_VENTAS" });
    expect(await leer(id)).toEqual(antes);
    expect(await auditoriasCliente(id)).toHaveLength(0);
  });

  it("desactivar: a CANCELADA venta only in A2 does not block", async () => {
    const id = await crearCliente();
    await crearVenta(id, fixture.sucursalA2.id, "CANCELADA");
    const r = await desactivar(id);
    expect(r).toMatchObject({ ok: true });
    expect((await leer(id)).activo).toBe(false);
  });

  it("anonimizar: an UNPAID factura only in A2 refuses with CLIENTE_TIENE_SALDO_PENDIENTE (row untouched, zero audit)", async () => {
    const id = await crearCliente();
    await crearFactura(id, fixture.sucursalA2.id, "1000.00");
    const antes = await leer(id);

    const r = await anonimizar(id);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_TIENE_SALDO_PENDIENTE" });
    expect(await leer(id)).toEqual(antes);
    expect(await auditoriasCliente(id)).toHaveLength(0);
  });

  it("anonimizar: a PAID factura only in A2 -> PARCIAL (nombre and RNC untouched in the DB), never COMPLETA", async () => {
    const id = await crearCliente();
    const factura = await crearFactura(id, fixture.sucursalA2.id, "1000.00");
    await cobrar(factura, fixture.sucursalA2.id, "1000.00", 9001);

    const r = await anonimizar(id);
    expect(r).toMatchObject({ ok: true, data: { modo: "PARCIAL" } });
    expect(await leer(id)).toMatchObject({
      activo: false,
      telefono: "ANONIMIZADO",
      direccion: "ANONIMIZADO",
      nombre: "Cliente multi sucursal",
      identificacionFiscal: RNC_OK,
    });
  });

  it.each(["BORRADOR", "CANCELADA"] as const)(
    "anonimizar: a %s venta only in A2 -> PARCIAL (the document still exists)",
    async (estado) => {
      const id = await crearCliente();
      await crearVenta(id, fixture.sucursalA2.id, estado);
      const r = await anonimizar(id);
      expect(r).toMatchObject({ ok: true, data: { modo: "PARCIAL" } });
      expect(await leer(id)).toMatchObject({
        nombre: "Cliente multi sucursal",
        identificacionFiscal: RNC_OK,
      });
    },
  );

  it("anonimizar: with no document in any branch it is still COMPLETA", async () => {
    const id = await crearCliente();
    const r = await anonimizar(id);
    expect(r).toMatchObject({ ok: true, data: { modo: "COMPLETA" } });
    expect((await leer(id)).nombre).toBe("Cliente anonimizado");
  });

  it("anonimizar: the write and the audit row run under the ACTING branch (A1), not the widened one", async () => {
    const id = await crearCliente();
    await crearVenta(id, fixture.sucursalA2.id, "CANCELADA");
    const r = await anonimizar(id);
    expect(r.ok).toBe(true);
    const filas = await auditoriasCliente(id);
    expect(filas).toHaveLength(1);
    expect(filas[0].sucursalId).toBe(fixture.sucursalA1.id);
    expect(filas[0].motivo).toBe("cliente.anonimizado.ley-172-13");
  });

  it("another EMPRESA's documents stay invisible under the widened GUC", async () => {
    const id = await crearCliente();
    // A venta of empresa B (branch B1) pointing at this client id: RLS pins the empresa.
    await crearVenta(id, fixture.sucursalB1.id, "CONFIRMADA", fixture.empresaB.id, fixture.usuarios.adminB.id);

    const visible = await withTenantTransaction(ctxA, (tx) =>
      conSucursalAmpliadaEnTx(tx, ctxA, (t) => t.venta.count({ where: { clienteId: id } })),
    );
    expect(visible).toBe(0);

    expect(await desactivar(id)).toMatchObject({ ok: true });
    const id2 = await crearCliente2();
    await crearVenta(id2, fixture.sucursalB1.id, "CONFIRMADA", fixture.empresaB.id, fixture.usuarios.adminB.id);
    expect(await anonimizar(id2)).toMatchObject({ ok: true, data: { modo: "COMPLETA" } });
  });

  async function crearCliente2(): Promise<number> {
    const c = await getHarnessDb().cliente.create({
      data: {
        empresaId: ctxA.empresaId,
        nombre: "Otro cliente",
        telefono: "1",
        direccion: "1",
        tipoCliente: "MINORISTA",
      },
      select: { id: true },
    });
    return c.id;
  }

  it("after the widened probe, a following statement in the SAME tx sees only the acting branch again", async () => {
    const id = await crearCliente();
    await crearVenta(id, fixture.sucursalA1.id, "CANCELADA");
    await crearVenta(id, fixture.sucursalA2.id, "CONFIRMADA");

    const { amplio, despues, guc } = await withTenantTransaction(ctxA, async (tx) => {
      const enUso = await conSucursalAmpliadaEnTx(tx, ctxA, (t) =>
        tieneVentasNoCanceladas(t, ctxA.empresaId, id),
      );
      const ventasVisibles = await tx.venta.count({ where: { clienteId: id } });
      const filas = await tx.$queryRaw<{ s: string }[]>`SELECT current_setting('app.current_sucursal_id', true) AS s`;
      return { amplio: enUso, despues: ventasVisibles, guc: filas[0]?.s };
    });
    expect(amplio).toBe(true); // the A2 CONFIRMADA venta was seen by the probe
    expect(despues).toBe(1); // only the A1 venta is visible afterwards
    expect(guc).toBe(String(fixture.sucursalA1.id));
  });

  it("export: includes documents (venta + factura) issued only in A2, and a second empresa's stay out", async () => {
    const id = await crearCliente();
    const ventaA2 = await crearVenta(id, fixture.sucursalA2.id, "CONFIRMADA");
    const facturaA2 = await crearFactura(id, fixture.sucursalA2.id, "10.00");
    const ventaB = await crearVenta(id, fixture.sucursalB1.id, "CONFIRMADA", fixture.empresaB.id, fixture.usuarios.adminB.id);

    const r = await withTenantTransaction(ctxA, (tx) => exportarDatosCliente(tx, ctxA, { id }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ids = r.data.documentos.map((d) => `${d.tipo}:${d.id}`);
    expect(ids).toContain(`VENTA:${ventaA2}`);
    expect(ids).toContain(`FACTURA:${facturaA2}`);
    expect(ids).not.toContain(`VENTA:${ventaB}`);
  });

  it("export: audit rows written from another branch are included", async () => {
    const id = await crearCliente();
    // An audit row of this client written while acting in A2 (invisible to A1 under RLS).
    const ctxA2: TenantCtx = { ...ctxA, sucursalId: fixture.sucursalA2.id };
    await withTenantTransaction(ctxA2, (tx) => desactivarCliente(tx, ctxA2, { id }));

    const r = await withTenantTransaction(ctxA, (tx) => exportarDatosCliente(tx, ctxA, { id }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.auditoria.some((a) => a.motivo === "cliente.desactivado")).toBe(true);
  });
});
