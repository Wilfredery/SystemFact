/**
 * Integration — PR5 (L8, design v2): the producto and proveedor "in use" probes are
 * COMPANY-WIDE (real DB, RLS ON, code under test runs as `systemfact_app` inside
 * `withTenantTransaction`, acting as the admin of A1). The referencing document lives
 * ONLY in branch A2 (seeded on the superuser harness client), so only a company-wide
 * read can see it; a document of another empresa must stay invisible.
 */

import { Prisma } from "@/generated/prisma/client";
import { EstadoCompra, TipoCompra } from "@/generated/prisma/enums";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { desactivarProducto } from "@/modules/producto/application/desactivar-producto";
import { desactivarProveedor } from "@/modules/proveedor/application/desactivar-proveedor";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

describe("producto / proveedor desactivar probes are company-wide (real DB, RLS, acting in A1)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
  });

  async function crearClienteA(): Promise<number> {
    const c = await getHarnessDb().cliente.create({
      data: {
        empresaId: ctxA.empresaId,
        nombre: "Cliente probe",
        telefono: "1",
        direccion: "1",
        tipoCliente: "MINORISTA",
      },
      select: { id: true },
    });
    return c.id;
  }

  async function crearVentaConDetalle(
    productoId: number,
    sucursalId: number,
    estado: "BORRADOR" | "CONFIRMADA" | "CANCELADA",
    empresaId: number = ctxA.empresaId,
    usuarioId: number = ctxA.usuarioId,
  ): Promise<void> {
    const clienteId = await crearClienteA();
    await getHarnessDb().venta.create({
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
        detalles: {
          create: {
            productoId,
            cantidad: "1.000",
            precioUnitario: "100.00",
            descuentoLinea: "0.00",
            descuentoTipo: "MONTO",
            tasaItbis: "0.00",
            itbisLinea: "0.00",
            subtotalLinea: "100.00",
          },
        },
      },
    });
  }

  async function crearCompra(
    proveedorId: number,
    sucursalId: number,
    estado: EstadoCompra,
    empresaId: number = ctxA.empresaId,
    usuarioId: number = ctxA.usuarioId,
    productoId?: number,
  ): Promise<void> {
    await getHarnessDb().compra.create({
      data: {
        empresaId,
        sucursalId,
        proveedorId,
        usuarioId,
        tipoCompra: TipoCompra.MERCANCIA,
        estado,
        subtotal: new Prisma.Decimal("100.00"),
        subtotalGravado: new Prisma.Decimal("100.00"),
        itbis: new Prisma.Decimal("0"),
        subtotalExento: new Prisma.Decimal("0"),
        retencionIsr: new Prisma.Decimal("0"),
        retencionItbis: new Prisma.Decimal("0"),
        total: new Prisma.Decimal("100.00"),
        correlativoInterno: `CMP-XB-${sucursalId}-${Math.random().toString(36).slice(2, 10)}`,
        fecha: new Date("2026-01-10T00:00:00.000Z"),
        ...(productoId === undefined
          ? {}
          : {
              detalles: {
                create: {
                  productoId,
                  cantidad: "1.000",
                  costoUnitario: "100.00",
                  tasaItbis: "0.00",
                  itbisLinea: "0.00",
                  subtotalLinea: "100.00",
                },
              },
            }),
      },
    });
  }

  const desactivarProd = (id: number) =>
    withTenantTransaction(ctxA, (tx) => desactivarProducto(tx, ctxA, { id }));
  const desactivarProv = (id: number) =>
    withTenantTransaction(ctxA, (tx) => desactivarProveedor(tx, ctxA, { id }));
  const productoActivo = async (id: number) =>
    (await getHarnessDb().producto.findUniqueOrThrow({ where: { id } })).activo;
  const proveedorActivo = async (id: number) =>
    (await getHarnessDb().proveedor.findUniqueOrThrow({ where: { id } })).activo;

  it("producto with a live venta detalle ONLY in A2 -> desactivar refused (PRODUCTO_TIENE_MOVIMIENTOS), row untouched", async () => {
    const id = fixture.productos.prodA1.id;
    await crearVentaConDetalle(id, fixture.sucursalA2.id, "CONFIRMADA");

    const r = await desactivarProd(id);
    expect(r).toMatchObject({ ok: false, code: "PRODUCTO_TIENE_MOVIMIENTOS" });
    expect(await productoActivo(id)).toBe(true);
  });

  it("producto with a live compra detalle ONLY in A2 -> desactivar refused", async () => {
    const id = fixture.productos.prodA1.id;
    await crearCompra(fixture.proveedores.formalFisica.id, fixture.sucursalA2.id, EstadoCompra.BORRADOR, ctxA.empresaId, ctxA.usuarioId, id);

    const r = await desactivarProd(id);
    expect(r).toMatchObject({ ok: false, code: "PRODUCTO_TIENE_MOVIMIENTOS" });
    expect(await productoActivo(id)).toBe(true);
  });

  it("producto whose only A2 venta is CANCELADA -> desactivar proceeds", async () => {
    const id = fixture.productos.prodA1.id;
    await crearVentaConDetalle(id, fixture.sucursalA2.id, "CANCELADA");
    const r = await desactivarProd(id);
    expect(r).toMatchObject({ ok: true });
    expect(await productoActivo(id)).toBe(false);
  });

  it("producto: a live detalle of ANOTHER empresa stays invisible -> desactivar proceeds", async () => {
    const id = fixture.productos.prodA1.id;
    await crearVentaConDetalle(id, fixture.sucursalB1.id, "CONFIRMADA", fixture.empresaB.id, fixture.usuarios.adminB.id);
    const r = await desactivarProd(id);
    expect(r).toMatchObject({ ok: true });
  });

  it("proveedor with a live compra ONLY in A2 -> desactivar refused (PROVEEDOR_TIENE_COMPRAS), row untouched", async () => {
    const id = fixture.proveedores.formalJuridica.id;
    await crearCompra(id, fixture.sucursalA2.id, EstadoCompra.BORRADOR);

    const r = await desactivarProv(id);
    expect(r).toMatchObject({ ok: false, code: "PROVEEDOR_TIENE_COMPRAS" });
    expect(await proveedorActivo(id)).toBe(true);
  });

  it("proveedor whose only A2 compra is CANCELADA -> desactivar proceeds", async () => {
    const id = fixture.proveedores.formalJuridica.id;
    await crearCompra(id, fixture.sucursalA2.id, EstadoCompra.CANCELADA);
    const r = await desactivarProv(id);
    expect(r).toMatchObject({ ok: true });
    expect(await proveedorActivo(id)).toBe(false);
  });

  it("proveedor: a live compra of ANOTHER empresa stays invisible -> desactivar proceeds", async () => {
    const id = fixture.proveedores.formalJuridica.id;
    await crearCompra(id, fixture.sucursalB1.id, EstadoCompra.BORRADOR, fixture.empresaB.id, fixture.usuarios.adminB.id);
    const r = await desactivarProv(id);
    expect(r).toMatchObject({ ok: true });
  });
});
