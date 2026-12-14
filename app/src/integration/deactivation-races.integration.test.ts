/**
 * Integration — deactivation races (audit PR-4; design: odd/tasks/deactivation-races.md).
 *
 * Deactivating a cliente / producto / proveedor used to probe for referencing
 * documents WITHOUT a lock, so a sale or purchase created by a concurrent
 * transaction could land on a master that was deactivated in between. The fix
 * serializes both sides on the master row (deactivation = FOR UPDATE first;
 * writers = share-class lock, then read `activo`).
 *
 * Every race is parked deterministically: one real use case holds its
 * transaction open behind a gate, the other real use case is observed waiting in
 * `pg_stat_activity`, then the gate opens. No sleeps decide an outcome.
 * Both orders are covered (reference first / deactivation first), through the
 * public use cases only.
 */

import { randomUUID } from "node:crypto";
import { withTenantTransaction, type PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { crearVenta, actualizarVenta } from "@/modules/venta/application/venta-service";
import { confirmarVenta } from "@/modules/venta/application/confirmar-venta";
import { crearCompra } from "@/modules/compra/application/crear-compra";
import { actualizarCompra } from "@/modules/compra/application/actualizar-compra";
import { confirmarCompra } from "@/modules/compra/application/confirmar-compra";
import { desactivarCliente } from "@/modules/cliente/application/desactivar-cliente";
import { desactivarProducto } from "@/modules/producto/application/desactivar-producto";
import { desactivarProveedor } from "@/modules/proveedor/application/desactivar-proveedor";
import { actualizarProductoEnTx } from "@/modules/producto/infrastructure/producto-repository";
import { actualizarProveedorEnTx } from "@/modules/proveedor/infrastructure/proveedor-repository";
import { categoriaA, crearProductoVenta, fijarStock } from "./setup/venta-helpers";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const CERO = { descuentoTipo: "PORCENTAJE", descuentoValor: "0.00" } as const;
const FECHA = new Date("2026-01-10T00:00:00.000Z");

describe("deactivation races (real DB, RLS)", () => {
  let fixture: TenantFixture;
  let ctx: TenantCtx;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctx = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
  });

  // --- race harness ---------------------------------------------------------

  /** Run `fn` in a tenant transaction and keep it OPEN until `liberar()` is called. */
  function retener<T>(fn: (tx: PrismaTx) => Promise<T>): {
    readonly listo: Promise<void>;
    readonly liberar: () => void;
    readonly resultado: Promise<T>;
  } {
    let liberar!: () => void;
    const compuerta = new Promise<void>((r) => {
      liberar = r;
    });
    let marcarListo!: () => void;
    const listo = new Promise<void>((r) => {
      marcarListo = r;
    });
    const resultado = withTenantTransaction(ctx, async (tx) => {
      try {
        const r = await fn(tx);
        marcarListo();
        await compuerta;
        return r;
      } catch (err) {
        marcarListo();
        throw err;
      }
    });
    return { listo, liberar, resultado };
  }

  /** Poll `pg_stat_activity` until some transaction is parked on a lock (fails loudly). */
  async function esperarBloqueo(contexto: string): Promise<void> {
    const db = getHarnessDb();
    for (let intento = 0; intento < 300; intento += 1) {
      const filas = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()
          AND pid <> pg_backend_pid()`;
      if (filas[0].n > 0) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`race parking failed: nothing waited on a lock (${contexto})`);
  }

  /** Hold `primero`, start `segundo` (it must park on a lock), then release. */
  async function correr<A, B>(
    primero: (tx: PrismaTx) => Promise<A>,
    segundo: (tx: PrismaTx) => Promise<B>,
    contexto: string,
  ): Promise<{ a: A; b: B }> {
    const retenida = retener(primero);
    await retenida.listo;
    const segunda = withTenantTransaction(ctx, segundo);
    await esperarBloqueo(contexto);
    retenida.liberar();
    const [a, b] = await Promise.all([retenida.resultado, segunda]);
    return { a, b };
  }

  // --- seeding --------------------------------------------------------------

  async function nuevoCliente(): Promise<number> {
    const c = await getHarnessDb().cliente.create({
      data: {
        empresaId: ctx.empresaId,
        nombre: `Cli-${randomUUID().slice(0, 8)}`,
        telefono: "0",
        direccion: "x",
        tipoCliente: "MINORISTA",
      },
      select: { id: true },
    });
    return c.id;
  }

  async function nuevoProducto(): Promise<number> {
    const p = await crearProductoVenta({
      empresaId: ctx.empresaId,
      categoriaId: await categoriaA(ctx.empresaId),
      codigo: `R-${randomUUID().slice(0, 8)}`,
    });
    await fijarStock(ctx.sucursalId, p.id, "50.000");
    return p.id;
  }

  const lineaVenta = (productoId: number) => ({
    productoId,
    cantidad: "1",
    precioUnitario: "100.00",
    descuento: CERO,
  });
  const lineaCompra = (productoId: number) => ({
    productoId,
    cantidad: "1.000",
    costoUnitario: "50.00",
  });

  const crearVentaCon = (tx: PrismaTx, clienteId: number | null, productoId: number) =>
    crearVenta(tx, ctx, { clienteId, fecha: FECHA, lineas: [lineaVenta(productoId)] });

  const crearCompraCon = (tx: PrismaTx, proveedorId: number, productoId: number) =>
    crearCompra(tx, ctx, {
      proveedorId,
      tipoCompra: "MERCANCIA",
      fecha: FECHA,
      lineas: [lineaCompra(productoId)],
    });

  async function ventasDelCliente(clienteId: number): Promise<number> {
    return getHarnessDb().venta.count({ where: { clienteId } });
  }
  async function activoCliente(id: number): Promise<boolean> {
    return (await getHarnessDb().cliente.findUniqueOrThrow({ where: { id } })).activo;
  }
  async function activoProducto(id: number): Promise<boolean> {
    return (await getHarnessDb().producto.findUniqueOrThrow({ where: { id } })).activo;
  }
  async function activoProveedor(id: number): Promise<boolean> {
    return (await getHarnessDb().proveedor.findUniqueOrThrow({ where: { id } })).activo;
  }

  // --- S1 cliente -----------------------------------------------------------

  describe("cliente", () => {
    it("reference first: a sale holding the client wins, deactivation waits then is CLIENTE_TIENE_VENTAS", async () => {
      const clienteId = await nuevoCliente();
      const productoId = await nuevoProducto();
      const { a, b } = await correr(
        (tx) => crearVentaCon(tx, clienteId, productoId),
        (tx) => desactivarCliente(tx, ctx, { id: clienteId }),
        "cliente reference-first",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "CLIENTE_TIENE_VENTAS" });
      expect(await activoCliente(clienteId)).toBe(true);
      expect(await ventasDelCliente(clienteId)).toBe(1);
    });

    it("deactivation first: the sale waits then is CLIENTE_INACTIVO and no sale row exists", async () => {
      const clienteId = await nuevoCliente();
      const productoId = await nuevoProducto();
      const { a, b } = await correr(
        (tx) => desactivarCliente(tx, ctx, { id: clienteId }),
        (tx) => crearVentaCon(tx, clienteId, productoId),
        "cliente deactivation-first",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "CLIENTE_INACTIVO" });
      expect(await activoCliente(clienteId)).toBe(false);
      expect(await ventasDelCliente(clienteId)).toBe(0);
    });

    it("update path: switching a draft to a client being deactivated is CLIENTE_INACTIVO", async () => {
      const clienteId = await nuevoCliente();
      const productoId = await nuevoProducto();
      const ventaId = await withTenantTransaction(ctx, async (tx) => {
        const r = await crearVentaCon(tx, null, productoId);
        if (!r.ok) throw new Error(r.code);
        return r.data.id;
      });
      const { a, b } = await correr(
        (tx) => desactivarCliente(tx, ctx, { id: clienteId }),
        (tx) =>
          actualizarVenta(tx, ctx, {
            id: ventaId,
            clienteId,
            fecha: FECHA,
            lineas: [lineaVenta(productoId)],
          }),
        "cliente update-path",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "CLIENTE_INACTIVO" });
      expect(await ventasDelCliente(clienteId)).toBe(0);
    });

    it("confirm refuses a draft whose client was deactivated (legacy draft), consuming no NCF", async () => {
      const clienteId = await nuevoCliente();
      const productoId = await nuevoProducto();
      const ventaId = await withTenantTransaction(ctx, async (tx) => {
        const r = await crearVentaCon(tx, clienteId, productoId);
        if (!r.ok) throw new Error(r.code);
        return r.data.id;
      });
      // Confirm stops at the invoice-emission gate unless the company emits invoices automatically.
      await getHarnessDb().empresa.update({ where: { id: ctx.empresaId }, data: { facturaAutomatica: true } });
      // A draft that predates the fix: the client is deactivated underneath it.
      await getHarnessDb().cliente.update({ where: { id: clienteId }, data: { activo: false } });
      const db = getHarnessDb();
      const movimientosAntes = await db.movimientoInventario.count({ where: { inventario: { productoId } } });
      const stockAntes = await db.inventario.findMany({ where: { productoId }, select: { sucursalId: true, cantidad: true } });
      const ncfAntes = await getHarnessDb().ncfSecuencia.findMany({
        where: { empresaId: ctx.empresaId },
        select: { tipoNcf: true, secuenciaActual: true },
      });
      const r = await withTenantTransaction(ctx, (tx) => confirmarVenta(tx, ctx, { id: ventaId }, true));
      expect(r).toMatchObject({ ok: false, code: "CLIENTE_INACTIVO" });
      const venta = await getHarnessDb().venta.findUniqueOrThrow({ where: { id: ventaId } });
      expect(venta.estado).toBe("BORRADOR");
      expect(await db.movimientoInventario.count({ where: { inventario: { productoId } } })).toBe(movimientosAntes);
      expect(await db.inventario.findMany({ where: { productoId }, select: { sucursalId: true, cantidad: true } })).toEqual(stockAntes);
      const ncfDespues = await getHarnessDb().ncfSecuencia.findMany({
        where: { empresaId: ctx.empresaId },
        select: { tipoNcf: true, secuenciaActual: true },
      });
      expect(ncfDespues).toEqual(ncfAntes);
    });
  });

  // --- S2 producto ----------------------------------------------------------

  describe("producto", () => {
    it("reference first (sale line): deactivation waits then is PRODUCTO_TIENE_MOVIMIENTOS", async () => {
      const productoId = await nuevoProducto();
      const { a, b } = await correr(
        (tx) => crearVentaCon(tx, null, productoId),
        (tx) => desactivarProducto(tx, ctx, { id: productoId }),
        "producto reference-first venta",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "PRODUCTO_TIENE_MOVIMIENTOS" });
      expect(await activoProducto(productoId)).toBe(true);
    });

    it("reference first (purchase line): deactivation waits then is PRODUCTO_TIENE_MOVIMIENTOS", async () => {
      const productoId = await nuevoProducto();
      const { a, b } = await correr(
        (tx) => crearCompraCon(tx, fixture.proveedores.formalJuridica.id, productoId),
        (tx) => desactivarProducto(tx, ctx, { id: productoId }),
        "producto reference-first compra",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "PRODUCTO_TIENE_MOVIMIENTOS" });
      expect(await activoProducto(productoId)).toBe(true);
    });

    it("deactivation first: a sale line for it is PRODUCTO_INACTIVO and nothing is written", async () => {
      const productoId = await nuevoProducto();
      const { a, b } = await correr(
        (tx) => desactivarProducto(tx, ctx, { id: productoId }),
        (tx) => crearVentaCon(tx, null, productoId),
        "producto deactivation-first venta",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "PRODUCTO_INACTIVO" });
      expect(await getHarnessDb().detalleVenta.count({ where: { productoId } })).toBe(0);
    });

    it("deactivation first: a purchase line for it is rejected and nothing is written", async () => {
      const productoId = await nuevoProducto();
      const { a, b } = await correr(
        (tx) => desactivarProducto(tx, ctx, { id: productoId }),
        (tx) => crearCompraCon(tx, fixture.proveedores.formalJuridica.id, productoId),
        "producto deactivation-first compra",
      );
      expect(a.ok).toBe(true);
      expect(b.ok).toBe(false);
      expect(await getHarnessDb().detalleCompra.count({ where: { productoId } })).toBe(0);
    });

    it("update path: a draft edit that ADDS the product being deactivated is rejected", async () => {
      const base = await nuevoProducto();
      const objetivo = await nuevoProducto();
      const ventaId = await withTenantTransaction(ctx, async (tx) => {
        const r = await crearVentaCon(tx, null, base);
        if (!r.ok) throw new Error(r.code);
        return r.data.id;
      });
      const { a, b } = await correr(
        (tx) => desactivarProducto(tx, ctx, { id: objetivo }),
        (tx) =>
          actualizarVenta(tx, ctx, {
            id: ventaId,
            fecha: FECHA,
            lineas: [lineaVenta(base), lineaVenta(objetivo)],
          }),
        "producto update-path venta",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "PRODUCTO_INACTIVO" });
      expect(await getHarnessDb().detalleVenta.count({ where: { productoId: objetivo } })).toBe(0);
    });

    it("update path: a purchase draft edit that ADDS the product being deactivated is rejected", async () => {
      const base = await nuevoProducto();
      const objetivo = await nuevoProducto();
      const compraId = await withTenantTransaction(ctx, async (tx) => {
        const r = await crearCompraCon(tx, fixture.proveedores.formalJuridica.id, base);
        if (!r.ok) throw new Error(r.code);
        return r.data.id;
      });
      const { a, b } = await correr(
        (tx) => desactivarProducto(tx, ctx, { id: objetivo }),
        (tx) =>
          actualizarCompra(tx, ctx, {
            id: compraId,
            lineas: [lineaCompra(base), lineaCompra(objetivo)],
          }),
        "producto update-path compra",
      );
      expect(a.ok).toBe(true);
      expect(b.ok).toBe(false);
      expect(await getHarnessDb().detalleCompra.count({ where: { productoId: objetivo } })).toBe(0);
    });

    it("two writers locking overlapping product sets in opposite order both complete (no deadlock)", async () => {
      const p1 = await nuevoProducto();
      const p2 = await nuevoProducto();
      const [r1, r2] = await Promise.all([
        withTenantTransaction(ctx, async (tx) => {
          const r = await crearVenta(tx, ctx, {
            clienteId: null,
            fecha: FECHA,
            lineas: [lineaVenta(p1), lineaVenta(p2)],
          });
          return r;
        }),
        withTenantTransaction(ctx, async (tx) => {
          const r = await crearVenta(tx, ctx, {
            clienteId: null,
            fecha: FECHA,
            lineas: [lineaVenta(p2), lineaVenta(p1)],
          });
          return r;
        }),
      ]);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
    });

    it("a price edit (NO KEY UPDATE) does NOT wait behind an open sale draft", async () => {
      const productoId = await nuevoProducto();
      const retenida = retener((tx) => crearVentaCon(tx, null, productoId));
      await retenida.listo;
      const antes = await getHarnessDb().producto.findUniqueOrThrow({ where: { id: productoId } });
      // Must complete while the draft transaction is still open: if it waited on
      // the gate this promise would never settle before `liberar` and the test times out.
      const edicion = await withTenantTransaction(ctx, (tx) =>
        actualizarProductoEnTx(tx, ctx.empresaId, productoId, antes.version, { nombre: "renombrado" }),
      );
      expect(edicion.updated).toBe(true);
      retenida.liberar();
      expect((await retenida.resultado).ok).toBe(true);
    });

    it("editing an INACTIVE product is refused at the WHERE and leaves the row unchanged; deactivation bumps version", async () => {
      const productoId = await nuevoProducto();
      const antes = await getHarnessDb().producto.findUniqueOrThrow({ where: { id: productoId } });
      const d = await withTenantTransaction(ctx, (tx) => desactivarProducto(tx, ctx, { id: productoId }));
      expect(d.ok).toBe(true);
      const despues = await getHarnessDb().producto.findUniqueOrThrow({ where: { id: productoId } });
      expect(despues.activo).toBe(false);
      expect(despues.version).toBe(antes.version + 1);
      const edicion = await withTenantTransaction(ctx, (tx) =>
        actualizarProductoEnTx(tx, ctx.empresaId, productoId, despues.version, { nombre: "no debe cambiar" }),
      );
      expect(edicion.updated).toBe(false);
      const final = await getHarnessDb().producto.findUniqueOrThrow({ where: { id: productoId } });
      expect(final.nombre).toBe(despues.nombre);
      expect(final.version).toBe(despues.version);
    });
  });

  // --- S3 proveedor ---------------------------------------------------------

  describe("proveedor", () => {
    it("reference first: a purchase holding the supplier wins, deactivation is PROVEEDOR_TIENE_COMPRAS", async () => {
      const proveedorId = fixture.proveedores.formalJuridica.id;
      const productoId = await nuevoProducto();
      const { a, b } = await correr(
        (tx) => crearCompraCon(tx, proveedorId, productoId),
        (tx) => desactivarProveedor(tx, ctx, { id: proveedorId }),
        "proveedor reference-first",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "PROVEEDOR_TIENE_COMPRAS" });
      expect(await activoProveedor(proveedorId)).toBe(true);
    });

    it("deactivation first: the purchase is PROVEEDOR_INACTIVO and no purchase row exists", async () => {
      const proveedorId = fixture.proveedores.formalJuridica.id;
      const productoId = await nuevoProducto();
      const { a, b } = await correr(
        (tx) => desactivarProveedor(tx, ctx, { id: proveedorId }),
        (tx) => crearCompraCon(tx, proveedorId, productoId),
        "proveedor deactivation-first",
      );
      expect(a.ok).toBe(true);
      expect(b).toMatchObject({ ok: false, code: "PROVEEDOR_INACTIVO" });
      expect(await getHarnessDb().compra.count({ where: { proveedorId } })).toBe(0);
    });

    it("confirm refuses a draft whose supplier was deactivated (legacy draft): row stays BORRADOR", async () => {
      const proveedorId = fixture.proveedores.formalJuridica.id;
      const productoId = await nuevoProducto();
      const compraId = await withTenantTransaction(ctx, async (tx) => {
        const r = await crearCompraCon(tx, proveedorId, productoId);
        if (!r.ok) throw new Error(r.code);
        return r.data.id;
      });
      await getHarnessDb().proveedor.update({ where: { id: proveedorId }, data: { activo: false } });
      const r = await withTenantTransaction(ctx, (tx) => confirmarCompra(tx, ctx, { id: compraId }));
      expect(r).toMatchObject({ ok: false, code: "PROVEEDOR_INACTIVO" });
      const compra = await getHarnessDb().compra.findUniqueOrThrow({ where: { id: compraId } });
      expect(compra.estado).toBe("BORRADOR");
    });

    it("editing an INACTIVE supplier is refused at the WHERE; deactivation bumps version", async () => {
      const proveedorId = fixture.proveedores.formalJuridica.id;
      const antes = await getHarnessDb().proveedor.findUniqueOrThrow({ where: { id: proveedorId } });
      const d = await withTenantTransaction(ctx, (tx) => desactivarProveedor(tx, ctx, { id: proveedorId }));
      expect(d.ok).toBe(true);
      const despues = await getHarnessDb().proveedor.findUniqueOrThrow({ where: { id: proveedorId } });
      expect(despues.version).toBe(antes.version + 1);
      const edicion = await withTenantTransaction(ctx, (tx) =>
        actualizarProveedorEnTx(tx, ctx.empresaId, proveedorId, despues.version, { nombre: "no debe cambiar" }),
      );
      expect(edicion.updated).toBe(false);
      const final = await getHarnessDb().proveedor.findUniqueOrThrow({ where: { id: proveedorId } });
      expect(final.nombre).toBe(despues.nombre);
    });
  });

  // --- previous behavior pins ------------------------------------------------

  describe("previous behavior is intact", () => {
    it("an unreferenced cliente / producto / proveedor still deactivates once, then is *_YA_INACTIVO", async () => {
      const clienteId = await nuevoCliente();
      const productoId = await nuevoProducto();
      const proveedorId = fixture.proveedores.formalJuridica.id;
      const una = await withTenantTransaction(ctx, async (tx) => ({
        c: await desactivarCliente(tx, ctx, { id: clienteId }),
        p: await desactivarProducto(tx, ctx, { id: productoId }),
        v: await desactivarProveedor(tx, ctx, { id: proveedorId }),
      }));
      expect(una.c.ok && una.p.ok && una.v.ok).toBe(true);
      const dos = await withTenantTransaction(ctx, async (tx) => ({
        c: await desactivarCliente(tx, ctx, { id: clienteId }),
        p: await desactivarProducto(tx, ctx, { id: productoId }),
        v: await desactivarProveedor(tx, ctx, { id: proveedorId }),
      }));
      expect(dos.c).toMatchObject({ ok: false, code: "CLIENTE_YA_INACTIVO" });
      expect(dos.p).toMatchObject({ ok: false, code: "PRODUCTO_YA_INACTIVO" });
      expect(dos.v).toMatchObject({ ok: false, code: "PROVEEDOR_YA_INACTIVO" });
    });

    it("a sale and a purchase with ACTIVE masters are created as before", async () => {
      const clienteId = await nuevoCliente();
      const productoId = await nuevoProducto();
      const res = await withTenantTransaction(ctx, async (tx) => ({
        v: await crearVentaCon(tx, clienteId, productoId),
        c: await crearCompraCon(tx, fixture.proveedores.formalJuridica.id, productoId),
      }));
      expect(res.v.ok).toBe(true);
      expect(res.c.ok).toBe(true);
    });
  });
});
