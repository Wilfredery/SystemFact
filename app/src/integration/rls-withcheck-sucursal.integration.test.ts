/**
 * Integration — the branch predicate inside `WITH CHECK` of the four
 * branch-anchored isolation policies (real DB, app role, RLS enforced).
 *
 * Migration `20261223120000_rls_withcheck_sucursal` (hardening slice B1,
 * odd/tasks/hardening-slices-bc.md S2, design D1) mirrors the USING branch
 * disjunct into the WITH CHECK of `inventario_isolation`,
 * `detalleventa_isolation`, `detallemnc_isolation` and
 * `detallecompra_isolation`. Before it, the WITH CHECK bound the EMPRESA only,
 * so a session pinned to branch A1 could INSERT a row of sibling branch A2 of
 * its own company (the exact write the audit flagged) and could re-parent a
 * visible row onto a foreign-branch document.
 *
 * Two layers are asserted, per the design:
 *   (a) policy SHAPE — pg_policy carries, inside `polwithcheck`, the semantic
 *       tokens of the branch disjunct (GUC + branch column), the empresa
 *       anchor, and the permissive FOR ALL command (the rendered expression
 *       is never matched verbatim: Postgres adds `::text` casts);
 *   (b) BEHAVIOUR through the public interface — under a branch-pinned tenant
 *       context, foreign-branch INSERT/UPDATE of each table is refused by RLS
 *       and leaves the stored rows untouched, own-branch INSERT/UPDATE
 *       succeeds, and an empty branch GUC (the company-wide provisioning
 *       context) still allows the write.
 */

import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const RLS_VIOLATION = /row-level security|violates|policy/i;

const D = (v: string) => new Prisma.Decimal(v);

let fx: TenantFixture;
let ctxA1: TenantCtx;

/** Seeded parent documents and base child rows (harness superuser, RLS-free). */
interface Semilla {
  readonly ventaA1: number;
  readonly ventaA2: number;
  readonly ncA1: number;
  readonly ncA2: number;
  readonly compraA1: number;
  readonly compraA2: number;
  readonly dvA1: number;
  readonly dvA2: number;
  readonly dncA1: number;
  readonly dncA2: number;
  readonly dcA1: number;
  readonly dcA2: number;
  /** Empresa-A product with no DETALLE_* or INVENTARIO rows anywhere. */
  readonly prodLibre: number;
}
let s: Semilla;

const uid = () => randomUUID().slice(0, 10);

async function sembrarPadres(): Promise<Semilla> {
  const db = getHarnessDb();
  const adminId = fx.usuarios.adminA.id;
  const fecha = new Date("2026-09-01T15:00:00.000Z");

  const cliente = await db.cliente.create({
    data: {
      empresaId: fx.empresaA.id,
      nombre: `Cliente-${uid()}`,
      telefono: "0",
      direccion: "x",
      tipoCliente: "MINORISTA",
    },
    select: { id: true },
  });

  const crearVenta = (sucursalId: number) =>
    db.venta.create({
      data: {
        empresaId: fx.empresaA.id,
        sucursalId,
        usuarioId: adminId,
        clienteId: cliente.id,
        fecha,
        estado: "CONFIRMADA",
        subtotal: D("0.00"),
        descuento: D("0.00"),
        descuentoTipo: "PORCENTAJE",
        itbis: D("0.00"),
        total: D("0.00"),
      },
      select: { id: true },
    });
  const ventaA1 = await crearVenta(fx.sucursalA1.id);
  const ventaA2 = await crearVenta(fx.sucursalA2.id);

  const factura = await db.factura.create({
    data: {
      ventaId: ventaA1.id,
      empresaId: fx.empresaA.id,
      sucursalId: fx.sucursalA1.id,
      clienteId: cliente.id,
      usuarioId: adminId,
      tipoNcf: "B02",
      ncf: `F-${uid()}`,
      correlativoInterno: `CI-${uid()}`,
      estado: "VIGENTE",
      subtotalGravado: D("0.00"),
      itbis: D("0.00"),
      subtotalExento: D("0.00"),
      descuento: D("0.00"),
      total: D("0.00"),
      fechaEmision: fecha,
    },
    select: { id: true },
  });

  const crearNc = (sucursalId: number) =>
    db.notaCredito.create({
      data: {
        facturaOriginalId: factura.id,
        empresaId: fx.empresaA.id,
        sucursalId,
        clienteId: cliente.id,
        usuarioId: adminId,
        ncf: `NC-${uid()}`,
        estado: "VIGENTE",
        motivo: "rls withcheck sucursal test",
        monto: D("100.00"),
        itbis: D("18.00"),
        fechaEmision: fecha,
      },
      select: { id: true },
    });
  const ncA1 = await crearNc(fx.sucursalA1.id);
  const ncA2 = await crearNc(fx.sucursalA2.id);

  const crearCompra = (sucursalId: number) =>
    db.compra.create({
      data: {
        empresaId: fx.empresaA.id,
        sucursalId,
        proveedorId: fx.proveedores.formalJuridica.id,
        usuarioId: adminId,
        tipoCompra: "MERCANCIA",
        estado: "PENDIENTE",
        correlativoInterno: `CMP-${uid()}`,
        subtotal: D("0.00"),
        subtotalGravado: D("0.00"),
        itbis: D("0.00"),
        subtotalExento: D("0.00"),
        retencionIsr: D("0.00"),
        retencionItbis: D("0.00"),
        total: D("0.00"),
        fecha,
      },
      select: { id: true },
    });
  const compraA1 = await crearCompra(fx.sucursalA1.id);
  const compraA2 = await crearCompra(fx.sucursalA2.id);

  // A product with no child rows anywhere: the "own" inserts and the
  // cross-branch inserts each target a fresh FK, never an existing UK.
  const cat = await db.categoria.findFirstOrThrow({
    where: { empresaId: fx.empresaA.id },
    select: { id: true },
  });
  const prodLibre = await db.producto.create({
    data: {
      empresaId: fx.empresaA.id,
      categoriaId: cat.id,
      nombre: `PL-${uid()}`,
      codigo: `PL-${uid()}`,
      codigoBarras: `BC-PL-${uid()}`,
      unidadMedida: "u",
      unidadEmpaque: "c",
      stockMinimo: 0,
      precioCompra: D("0.00"),
      precioVenta: D("0.00"),
      costoPromedio: D("0.00"),
      tasaItbis: D("18"),
      itbisVigenteDesde: fecha,
    },
    select: { id: true },
  });

  const prodA1 = fx.productos.prodA1.id; // sold/returned/purchased in A1 rows
  const prodA2 = fx.productos.prodA2Only.id; // the A2-branch rows' product

  const dvA1 = await db.detalleVenta.create({
    data: {
      ventaId: ventaA1.id,
      productoId: prodA1,
      cantidad: D("1.000"),
      precioUnitario: D("100.00"),
      descuentoLinea: D("0.00"),
      descuentoTipo: "PORCENTAJE",
      tasaItbis: D("18"),
      itbisLinea: D("18.00"),
      subtotalLinea: D("100.00"),
    },
    select: { id: true },
  });
  const dvA2 = await db.detalleVenta.create({
    data: {
      ventaId: ventaA2.id,
      productoId: prodA2,
      cantidad: D("1.000"),
      precioUnitario: D("100.00"),
      descuentoLinea: D("0.00"),
      descuentoTipo: "PORCENTAJE",
      tasaItbis: D("18"),
      itbisLinea: D("18.00"),
      subtotalLinea: D("100.00"),
    },
    select: { id: true },
  });

  const crearDnc = (notaCreditoId: number, productoId: number) =>
    db.detalleNotaCredito.create({
      data: {
        notaCreditoId,
        productoId,
        cantidad: D("1.000"),
        precioUnitario: D("100.00"),
        tasaItbis: D("18"),
        itbis: D("18.00"),
        subtotalLinea: D("100.00"),
        tipoReposicion: "VENDIBLE",
      },
      select: { id: true },
    });
  const dncA1 = await crearDnc(ncA1.id, prodA1);
  const dncA2 = await crearDnc(ncA2.id, prodA2);

  const crearDc = (compraId: number, productoId: number) =>
    db.detalleCompra.create({
      data: {
        compraId,
        productoId,
        cantidad: D("1.000"),
        costoUnitario: D("50.00"),
        tasaItbis: D("18"),
        itbisLinea: D("9.00"),
        subtotalLinea: D("50.00"),
      },
      select: { id: true },
    });
  const dcA1 = await crearDc(compraA1.id, prodA1);
  const dcA2 = await crearDc(compraA2.id, prodA2);

  return {
    ventaA1: ventaA1.id,
    ventaA2: ventaA2.id,
    ncA1: ncA1.id,
    ncA2: ncA2.id,
    compraA1: compraA1.id,
    compraA2: compraA2.id,
    dvA1: dvA1.id,
    dvA2: dvA2.id,
    dncA1: dncA1.id,
    dncA2: dncA2.id,
    dcA1: dcA1.id,
    dcA2: dcA2.id,
    prodLibre: prodLibre.id,
  };
}

/**
 * Per-table scenarios. `foraneo` = same empresa, sibling branch A2 (the exact
 * row the empresa-only WITH CHECK let a pinned A1 session write); `propio` =
 * the session's own branch A1. Closures read `s`/`fx` at call time, so the
 * descriptors are safe to build before seeding.
 */
interface Escenario {
  readonly tabla: string;
  readonly polname: string;
  /** Branch-column token pg_get_expr must show inside WITH CHECK, bound to the sucursal GUC. */
  readonly sucursalToken: RegExp;
  /** INSERT of a foreign-branch (A2) row — must be refused by RLS. */
  readonly insertForaneo: (tx: PrismaTx) => Promise<unknown>;
  /** INSERT of an own-branch (A1) row — must succeed. */
  readonly insertPropio: (tx: PrismaTx) => Promise<unknown>;
  /** UPDATE moving the session's own row onto the foreign-branch parent — refused by WITH CHECK. */
  readonly repatriar: (tx: PrismaTx) => Promise<unknown>;
  /** UPDATE of the pre-seeded foreign-branch row — zero rows (USING hides it). */
  readonly tocarForaneo: (tx: PrismaTx) => Promise<number>;
  /** Plain UPDATE of a pre-seeded own-branch row — one row. */
  readonly actualizarPropio: (tx: PrismaTx) => Promise<number>;
  /** Count of the foreign-branch rows, read by the superuser harness (unchanged proof). */
  readonly contarForaneo: () => Promise<number>;
}

const ESCENARIOS: readonly Escenario[] = [
  {
    tabla: "INVENTARIO",
    polname: "inventario_isolation",
    sucursalToken: /\bs\.id\s*=\s*\(?\s*COALESCE\(NULLIF\(current_setting\('app\.current_sucursal_id'/,
    insertForaneo: (tx) =>
      tx.inventario.create({
        data: { sucursalId: fx.sucursalA2.id, productoId: s.prodLibre, cantidad: D("1.000") },
      }),
    insertPropio: (tx) =>
      tx.inventario.create({
        data: { sucursalId: fx.sucursalA1.id, productoId: s.prodLibre, cantidad: D("1.000") },
      }),
    repatriar: (tx) =>
      tx.inventario.update({
        where: { id: fx.inventarios.a1ProdA1.id },
        data: { sucursalId: fx.sucursalA2.id },
      }),
    tocarForaneo: (tx) =>
      tx.inventario.updateMany({
        where: { id: fx.inventarios.a2ProdA2Only.id },
        data: { cantidad: D("9.000") },
      }).then((r) => r.count),
    actualizarPropio: (tx) =>
      tx.inventario.updateMany({
        where: { id: fx.inventarios.a1ProdA1.id },
        data: { cantidad: D("9.000") },
      }).then((r) => r.count),
    contarForaneo: () =>
      getHarnessDb().inventario.count({ where: { sucursalId: fx.sucursalA2.id } }),
  },
  {
    tabla: "DETALLE_VENTA",
    polname: "detalleventa_isolation",
    sucursalToken: /\bv\."sucursalId"\s*=\s*\(?\s*COALESCE\(NULLIF\(current_setting\('app\.current_sucursal_id'/,
    insertForaneo: (tx) =>
      tx.detalleVenta.create({
        data: {
          ventaId: s.ventaA2,
          productoId: s.prodLibre,
          cantidad: D("1.000"),
          precioUnitario: D("100.00"),
          descuentoLinea: D("0.00"),
          descuentoTipo: "PORCENTAJE",
          tasaItbis: D("18"),
          itbisLinea: D("18.00"),
          subtotalLinea: D("100.00"),
        },
      }),
    insertPropio: (tx) =>
      tx.detalleVenta.create({
        data: {
          ventaId: s.ventaA1,
          productoId: s.prodLibre,
          cantidad: D("1.000"),
          precioUnitario: D("100.00"),
          descuentoLinea: D("0.00"),
          descuentoTipo: "PORCENTAJE",
          tasaItbis: D("18"),
          itbisLinea: D("18.00"),
          subtotalLinea: D("100.00"),
        },
      }),
    repatriar: (tx) =>
      tx.detalleVenta.update({
        where: { id: s.dvA1 },
        data: { ventaId: s.ventaA2 },
      }),
    tocarForaneo: (tx) =>
      tx.detalleVenta.updateMany({
        where: { id: s.dvA2 },
        data: { cantidad: D("9.000") },
      }).then((r) => r.count),
    actualizarPropio: (tx) =>
      tx.detalleVenta.updateMany({
        where: { id: s.dvA1 },
        data: { cantidad: D("9.000") },
      }).then((r) => r.count),
    contarForaneo: () =>
      getHarnessDb().detalleVenta.count({ where: { ventaId: s.ventaA2 } }),
  },
  {
    tabla: "DETALLE_NOTA_CREDITO",
    polname: "detallemnc_isolation",
    sucursalToken: /\bnc\."sucursalId"\s*=\s*\(?\s*COALESCE\(NULLIF\(current_setting\('app\.current_sucursal_id'/,
    insertForaneo: (tx) =>
      tx.detalleNotaCredito.create({
        data: {
          notaCreditoId: s.ncA2,
          productoId: s.prodLibre,
          cantidad: D("1.000"),
          precioUnitario: D("100.00"),
          tasaItbis: D("18"),
          itbis: D("18.00"),
          subtotalLinea: D("100.00"),
          tipoReposicion: "VENDIBLE",
        },
      }),
    insertPropio: (tx) =>
      tx.detalleNotaCredito.create({
        data: {
          notaCreditoId: s.ncA1,
          productoId: s.prodLibre,
          cantidad: D("1.000"),
          precioUnitario: D("100.00"),
          tasaItbis: D("18"),
          itbis: D("18.00"),
          subtotalLinea: D("100.00"),
          tipoReposicion: "VENDIBLE",
        },
      }),
    repatriar: (tx) =>
      tx.detalleNotaCredito.update({
        where: { id: s.dncA1 },
        data: { notaCreditoId: s.ncA2 },
      }),
    tocarForaneo: (tx) =>
      tx.detalleNotaCredito.updateMany({
        where: { id: s.dncA2 },
        data: { cantidad: D("9.000") },
      }).then((r) => r.count),
    actualizarPropio: (tx) =>
      tx.detalleNotaCredito.updateMany({
        where: { id: s.dncA1 },
        data: { cantidad: D("9.000") },
      }).then((r) => r.count),
    contarForaneo: () =>
      getHarnessDb().detalleNotaCredito.count({ where: { notaCreditoId: s.ncA2 } }),
  },
  {
    tabla: "DETALLE_COMPRA",
    polname: "detallecompra_isolation",
    sucursalToken: /\bc\."sucursalId"\s*=\s*\(?\s*COALESCE\(NULLIF\(current_setting\('app\.current_sucursal_id'/,
    insertForaneo: (tx) =>
      tx.detalleCompra.create({
        data: {
          compraId: s.compraA2,
          productoId: s.prodLibre,
          cantidad: D("1.000"),
          costoUnitario: D("50.00"),
          tasaItbis: D("18"),
          itbisLinea: D("9.00"),
          subtotalLinea: D("50.00"),
        },
      }),
    insertPropio: (tx) =>
      tx.detalleCompra.create({
        data: {
          compraId: s.compraA1,
          productoId: s.prodLibre,
          cantidad: D("1.000"),
          costoUnitario: D("50.00"),
          tasaItbis: D("18"),
          itbisLinea: D("9.00"),
          subtotalLinea: D("50.00"),
        },
      }),
    repatriar: (tx) =>
      tx.detalleCompra.update({
        where: { id: s.dcA1 },
        data: { compraId: s.compraA2 },
      }),
    tocarForaneo: (tx) =>
      tx.detalleCompra.updateMany({
        where: { id: s.dcA2 },
        data: { cantidad: D("9.000") },
      }).then((r) => r.count),
    actualizarPropio: (tx) =>
      tx.detalleCompra.updateMany({
        where: { id: s.dcA1 },
        data: { cantidad: D("9.000") },
      }).then((r) => r.count),
    contarForaneo: () =>
      getHarnessDb().detalleCompra.count({ where: { compraId: s.compraA2 } }),
  },
];

type PoliticaShapeRow = {
  polname: string;
  polpermissive: boolean;
  cmd: string;
  qual: string;
  with_check: string;
};

beforeEach(async () => {
  fx = await seedTenantFixture();
  ctxA1 = {
    empresaId: fx.empresaA.id,
    sucursalId: fx.sucursalA1.id,
    usuarioId: fx.usuarios.adminA.id,
    esAdmin: true,
  };
  s = await sembrarPadres();
});

describe("WITH CHECK branch predicate — policy shape (real DB)", () => {
  it.each(ESCENARIOS.map((e) => [e.tabla, e.polname, e.sucursalToken] as const))(
    "%s / %s: permissive FOR ALL whose WITH CHECK carries empresa + sucursal tokens",
    async (tabla, polname, sucursalToken) => {
      const filas = await prisma.$queryRawUnsafe<PoliticaShapeRow[]>(
        `SELECT p.polname,
                p.polpermissive,
                p.polcmd::text AS cmd,
                COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS qual,
                COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS with_check
           FROM pg_policy p
          WHERE p.polrelid = 'public."${tabla}"'::regclass
            AND p.polname = '${polname}'`,
      );
      expect(filas).toHaveLength(1);
      const p = filas[0]!;
      expect(p.polpermissive).toBe(true);
      expect(p.cmd).toBe("*");
      // The empresa anchor survived the rewrite in BOTH clauses.
      expect(p.with_check).toMatch(/app\.current_empresa_id/);
      expect(p.qual).toMatch(/app\.current_empresa_id/);
      // The regression this migration closes: WITH CHECK without the branch
      // disjunct. Semantic tokens only — never the rendered expression.
      expect(p.with_check).toMatch(/app\.current_sucursal_id/);
      expect(p.with_check).toMatch(sucursalToken);
      expect(p.qual).toMatch(/app\.current_sucursal_id/);
    },
  );
});

describe("WITH CHECK branch predicate — pinned tenant context (branch A1)", () => {
  it.each(ESCENARIOS.map((e) => [e.tabla, e] as const))(
    "%s: INSERT of a foreign-branch row is refused and stores nothing",
    async (_tabla, e) => {
      const before = await e.contarForaneo();
      await expect(withTenantTransaction(ctxA1, e.insertForaneo)).rejects.toThrow(RLS_VIOLATION);
      expect(await e.contarForaneo()).toBe(before);
    },
  );

  it.each(ESCENARIOS.map((e) => [e.tabla, e] as const))(
    "%s: UPDATE reparenting an own row onto the foreign branch is refused, row unchanged",
    async (_tabla, e) => {
      await expect(withTenantTransaction(ctxA1, e.repatriar)).rejects.toThrow(RLS_VIOLATION);
    },
  );

  it.each(ESCENARIOS.map((e) => [e.tabla, e] as const))(
    "%s: UPDATE of the foreign-branch row touches zero rows (USING) and the row stays",
    async (_tabla, e) => {
      const res = await withTenantTransaction(ctxA1, e.tocarForaneo);
      expect(res).toBe(0);
    },
  );

  it.each(ESCENARIOS.map((e) => [e.tabla, e] as const))(
    "%s: own-branch INSERT and UPDATE still succeed (no write regression)",
    async (_tabla, e) => {
      await expect(withTenantTransaction(ctxA1, e.insertPropio)).resolves.toBeDefined();
      expect(await withTenantTransaction(ctxA1, e.actualizarPropio)).toBe(1);
    },
  );

  it("INVENTARIO: a foreign-EMPRESA branch (B1) is still refused (empresa anchor unchanged)", async () => {
    const before = await getHarnessDb().inventario.count();
    await expect(
      withTenantTransaction(ctxA1, (tx) =>
        tx.inventario.create({
          data: { sucursalId: fx.sucursalB1.id, productoId: s.prodLibre, cantidad: D("1.000") },
        }),
      ),
    ).rejects.toThrow(RLS_VIOLATION);
    expect(await getHarnessDb().inventario.count()).toBe(before);
  });
});

describe("WITH CHECK branch predicate — empty branch GUC (company-wide)", () => {
  /**
   * Mirrors the provisioning context (`provision-empresa.ts` leaves the branch
   * GUC empty): empresa pinned, branch GUC cleared. The empty-GUC escape in
   * the mirrored WITH CHECK must keep any branch of the pinned empresa
   * writable; the empresa anchor must still deny another company's branch.
   */
  const conSucursalVacia = <T>(fn: (tx: PrismaTx) => Promise<T>): Promise<T> =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_empresa_id', ${String(fx.empresaA.id)}, true)`;
      await tx.$executeRaw`SELECT set_config('app.current_sucursal_id', '', true)`;
      await tx.$executeRaw`SELECT set_config('app.current_usuario_id', ${String(fx.usuarios.adminA.id)}, true)`;
      await tx.$executeRaw`SELECT set_config('app.current_es_admin', 'false', true)`;
      return fn(tx as PrismaTx);
    });

  it.each(ESCENARIOS.map((e) => [e.tabla, e] as const))(
    "%s: company-wide context still writes the sibling branch (escape hatch intact)",
    async (_tabla, e) => {
      await expect(conSucursalVacia(e.insertForaneo)).resolves.toBeDefined();
    },
  );

  it("INVENTARIO: company-wide context of A cannot write branch B1 (empresa still pinned)", async () => {
    const before = await getHarnessDb().inventario.count();
    await expect(
      conSucursalVacia((tx) =>
        tx.inventario.create({
          data: { sucursalId: fx.sucursalB1.id, productoId: s.prodLibre, cantidad: D("1.000") },
        }),
      ),
    ).rejects.toThrow(RLS_VIOLATION);
    expect(await getHarnessDb().inventario.count()).toBe(before);
  });
});
