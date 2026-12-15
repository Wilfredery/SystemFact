/**
 * Integration — categoria deactivation race (run-5 F-bdcb13f91a).
 *
 * Desactivating a categoria used to be a check-then-act pair (active-product
 * count then updateMany) with no row lock under READ COMMITTED, so a concurrent
 * product creation could land an active product under a deactivated category.
 * The fix serializes both sides on the CATEGORIA row (deactivation =
 * `FOR UPDATE` first; product category check = `FOR SHARE` of an active row).
 *
 * Both races are parked deterministically: one real use case holds its
 * transaction open behind a gate, the other real use case is observed waiting
 * in `pg_stat_activity`, then the gate opens. No sleeps decide an outcome.
 * Both orders are covered through the public use cases only.
 */

import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { withTenantTransaction, type PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { desactivarCategoria } from "@/modules/categoria/application/desactivar-categoria";
import { crearProducto } from "@/modules/producto/application/crear-producto";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const TASAS = ["18", "16", "0"] as const;

describe("categoria deactivation race (real DB, RLS)", () => {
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

  async function nuevaCategoria(): Promise<number> {
    const cat = await getHarnessDb().categoria.create({
      data: {
        empresaId: ctx.empresaId,
        nombre: `cat-race-${randomUUID().slice(0, 8)}`,
      },
      select: { id: true },
    });
    return cat.id;
  }

  function comandoProducto(categoriaId: number, codigo: string) {
    return {
      categoriaId,
      codigo,
      nombre: `prod-${codigo}`,
      precioVenta: new Prisma.Decimal("100.00"),
      itbisTasa: "18",
      itbisVigenteDesde: new Date("2020-01-01T00:00:00.000Z"),
      itbisVigenteHasta: null,
      itbisAplicaRetencionITBIS: false,
    };
  }

  async function activaCategoria(id: number): Promise<boolean> {
    return (
      await getHarnessDb().categoria.findUniqueOrThrow({ where: { id } })
    ).activa;
  }

  async function productosEnCategoria(categoriaId: number): Promise<number> {
    return getHarnessDb().producto.count({ where: { categoriaId } });
  }

  // --- race orders ----------------------------------------------------------

  it("reference first: product creation wins, deactivation waits then is CATEGORIA_TIENE_PRODUCTOS", async () => {
    const categoriaId = await nuevaCategoria();
    const codigo = `RACE-${randomUUID().slice(0, 8)}`;

    const { a, b } = await correr(
      (tx) => crearProducto(tx, ctx, comandoProducto(categoriaId, codigo), TASAS),
      (tx) => desactivarCategoria(tx, ctx, { id: categoriaId }),
      "categoria reference-first",
    );

    expect(a.ok).toBe(true);
    expect(b).toMatchObject({ ok: false, code: "CATEGORIA_TIENE_PRODUCTOS" });
    expect(await activaCategoria(categoriaId)).toBe(true);
    expect(await productosEnCategoria(categoriaId)).toBe(1);
  });

  it("deactivation first: product creation waits then observes activa=false and is refused", async () => {
    const categoriaId = await nuevaCategoria();
    const codigo = `RACE-${randomUUID().slice(0, 8)}`;

    const { a, b } = await correr(
      (tx) => desactivarCategoria(tx, ctx, { id: categoriaId }),
      (tx) => crearProducto(tx, ctx, comandoProducto(categoriaId, codigo), TASAS),
      "categoria deactivation-first",
    );

    expect(a.ok).toBe(true);
    expect(b).toMatchObject({ ok: false, code: "CATEGORIA_INVALIDA" });
    expect(await activaCategoria(categoriaId)).toBe(false);
    expect(await productosEnCategoria(categoriaId)).toBe(0);
    expect(
      await getHarnessDb().producto.count({
        where: { empresaId: ctx.empresaId, codigo },
      }),
    ).toBe(0);
  });

  // --- previous behavior pins ------------------------------------------------

  it("an unreferenced categoria still deactivates once, then is CATEGORIA_YA_INACTIVA", async () => {
    const categoriaId = await nuevaCategoria();

    const una = await withTenantTransaction(ctx, (tx) =>
      desactivarCategoria(tx, ctx, { id: categoriaId }),
    );
    expect(una.ok).toBe(true);
    expect(await activaCategoria(categoriaId)).toBe(false);

    const dos = await withTenantTransaction(ctx, (tx) =>
      desactivarCategoria(tx, ctx, { id: categoriaId }),
    );
    expect(dos).toMatchObject({ ok: false, code: "CATEGORIA_YA_INACTIVA" });
  });
});
