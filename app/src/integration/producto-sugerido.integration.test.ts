/**
 * Integration — the suggested sale price on the single-product READ (feature
 * `pricing-margin`, T4: S1, S2, S3, S5, S6), on real Postgres with RLS on. The
 * REAL read action runs with the real tenant wrapper; only the Supabase session
 * lookup is replaced by a fixed tenant context. Products are created through the
 * real create action; cost, margin and the global margin row are seeded with the
 * superuser harness client.
 */

import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { crearProductoAction } from "@/modules/producto/http/actions.escritura";
import { obtenerProductoPorIdAction } from "@/modules/producto/http/actions.lectura";
import {
  getHarnessDb,
  nombreUsuarioFixture,
  seedTenantFixture,
  type TenantFixture,
} from "./setup/fixtures";

let ctxActual: TenantCtx | null = null;

jest.mock("@/lib/supabase/client", () => ({
  createClient: jest.fn(async () => ({})),
}));

jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  ...jest.requireActual("@/modules/tenant/infrastructure/tenant-runtime"),
  getCurrentTenantContext: jest.fn(async () => ctxActual),
}));

const INICIO_VIEJO = new Date("2000-01-01T00:00:00.000Z");
const FIN_LEJANO = new Date("2099-12-31T23:59:59.000Z");

let fixture: TenantFixture;
let ctxAdminA: TenantCtx;
let productoId: number;

/** Creates a rate-18 product through the real action, then seeds cost and margin. */
async function crearProducto(
  costoPromedio: string,
  margenPorcentaje: string | null,
): Promise<number> {
  const db = getHarnessDb();
  const categoria = await db.categoria.findFirstOrThrow({
    where: { empresaId: fixture.empresaA.id },
  });
  const r = await crearProductoAction({
    categoriaId: categoria.id,
    codigo: "SUG-18",
    nombre: "Sugerido tasa 18",
    precioVenta: "100.00",
    itbisTasa: "18",
    itbisAplicaRetencionITBIS: false,
  });
  if (!r.ok) throw new Error(`no se pudo crear el producto: ${r.error.code}`);
  await db.producto.update({
    where: { id: r.data.id },
    data: { costoPromedio, margenPorcentaje },
  });
  return r.data.id;
}

async function sembrarMargenGlobal(empresaId: number, valor: string): Promise<void> {
  await getHarnessDb().configuracionEmpresa.create({
    data: {
      empresaId,
      clave: "MARGEN_GLOBAL_PCT",
      valor,
      activa: true,
      vigenciaInicio: INICIO_VIEJO,
      vigenciaFin: FIN_LEJANO,
    },
  });
}

async function crearOperadorA(): Promise<number> {
  const db = getHarnessDb();
  let rol = await db.rol.findFirst({ where: { nombre: "Operador" } });
  if (rol === null) {
    rol = await db.rol.create({
      data: { nombre: "Operador", descripcion: "Suggested price integration Operador" },
    });
  }
  const u = await db.usuario.create({
    data: {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      nombre: "OperadorA",
      nombreUsuario: await nombreUsuarioFixture(fixture.empresaA.id, "sug-operador"),
      passwordHash: "test-hash",
      roles: { create: { rolId: rol.id } },
    },
    select: { id: true },
  });
  return u.id;
}

describe("suggested price on the single-product read (real DB)", () => {
  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctxAdminA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
    ctxActual = ctxAdminA;
  });

  it("(a) an Administrador gets the net suggestion from the own margin (cost 100.00, 30%, rate 18)", async () => {
    productoId = await crearProducto("100.00", "30");

    const r = await obtenerProductoPorIdAction({ id: productoId });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.precioSugerido).toEqual({
      ok: true,
      margenAplicado: "30.00",
      origenMargen: "PRODUCTO",
      precioVentaSugerido: "130.00",
      itbisUnitario: "23.40",
      precioConItbis: "153.40",
    });
    // Reading the suggestion never writes the price (S4).
    expect(r.data.precioVenta).toBe("100.00");
  });

  it("(b) with no own margin the active global margin applies (40 -> 140.00)", async () => {
    productoId = await crearProducto("100.00", null);
    await sembrarMargenGlobal(fixture.empresaA.id, "40");

    const r = await obtenerProductoPorIdAction({ id: productoId });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.precioSugerido).toMatchObject({
      ok: true,
      origenMargen: "GLOBAL",
      precioVentaSugerido: "140.00",
    });
  });

  it("(c) a view-only Operador gets precioSugerido null and no cost in the response", async () => {
    productoId = await crearProducto("100.00", "30");
    const operadorId = await crearOperadorA();
    ctxActual = { ...ctxAdminA, usuarioId: operadorId, esAdmin: false };

    const r = await obtenerProductoPorIdAction({ id: productoId });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.precioSugerido).toBeNull();
    expect(JSON.stringify(r)).not.toContain("costoPromedio");
  });

  it("(d) the Administrador of another empresa asking for this product gets PRODUCTO_NO_ENCONTRADO", async () => {
    productoId = await crearProducto("100.00", "30");
    const db = getHarnessDb();
    const rolAdmin = await db.rol.findFirstOrThrow({ where: { nombre: "Administrador" } });
    await db.usuario.update({
      where: { id: fixture.usuarios.adminB.id },
      data: { roles: { create: { rolId: rolAdmin.id } } },
    });
    ctxActual = {
      empresaId: fixture.empresaB.id,
      sucursalId: fixture.sucursalB1.id,
      usuarioId: fixture.usuarios.adminB.id,
      esAdmin: true,
    };

    const r = await obtenerProductoPorIdAction({ id: productoId });

    expect(r.ok === false && r.error.code).toBe("PRODUCTO_NO_ENCONTRADO");
  });

  it("(e) a product with cost 0 gets SIN_COSTO", async () => {
    productoId = await crearProducto("0.00", "30");

    const r = await obtenerProductoPorIdAction({ id: productoId });

    expect(r.ok && r.data.precioSugerido).toEqual({ ok: false, motivo: "SIN_COSTO" });
  });

  it("(f) no own margin and no global margin gets SIN_MARGEN", async () => {
    productoId = await crearProducto("100.00", null);

    const r = await obtenerProductoPorIdAction({ id: productoId });

    expect(r.ok && r.data.precioSugerido).toEqual({ ok: false, motivo: "SIN_MARGEN" });
  });
});
