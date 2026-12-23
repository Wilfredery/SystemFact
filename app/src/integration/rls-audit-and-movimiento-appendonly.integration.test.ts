/**
 * Integration — the audit NULL-sucursal gate and the MOVIMIENTO_INVENTARIO
 * append-only wall (real DB, app role, RLS enforced).
 *
 * Migration `20261223130000_audit_select_and_movinventario_appendonly`
 * (hardening slice B2, odd/tasks/hardening-slices-bc.md S2/S3/S4, design D3 +
 * D4 + the MOVIMIENTO_INVENTARIO part of D1) changes two live read/write
 * behaviours:
 *   (a) `audit_select` — NULL-sucursal MOVIMIENTO_AUDITORIA rows (LOGIN/LOGOUT
 *       and other company-level actions) were readable by EVERY session of the
 *       empresa. Now a branch-pinned session sees them only when
 *       `app.current_es_admin = 'true'`; the empty-branch-GUC (company-wide)
 *       context keeps seeing all of them, and no context ever sees another
 *       empresa's rows.
 *   (b) MOVIMIENTO_INVENTARIO — the `FOR ALL` `movinventario_isolation` policy
 *       is replaced by `movinventario_select` + `movinventario_insert` (WITH
 *       CHECK branch-bound, slice B1 semantics), and the statement-level
 *       `movimiento_inventario_appendonly` trigger raises
 *       MOVIMIENTO_INVENTARIO_INMUTABLE on any UPDATE/DELETE — as the app role
 *       and even as a privileged one.
 *
 * Layer (a) of the B1 suite's split applies here too: the policy SHAPE is read
 * from pg_policy/pg_trigger (semantic tokens, never the rendered expression),
 * and the BEHAVIOUR is exercised through the public interface
 * (`withTenantTransaction`, app role), with the superuser harness proving the
 * stored rows stayed untouched.
 */

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

const RLS_VIOLATION = /row-level security|violates|policy/i;
const INMUTABLE = /MOVIMIENTO_INVENTARIO_INMUTABLE/;

const D = (v: string) => new Prisma.Decimal(v);

let fx: TenantFixture;

/** A branch-pinned ADMIN context (ctx.esAdmin=true → app.current_es_admin='true'). */
function ctxAdminA1(): TenantCtx {
  return {
    empresaId: fx.empresaA.id,
    sucursalId: fx.sucursalA1.id,
    usuarioId: fx.usuarios.adminA.id,
    esAdmin: true,
  };
}

/** Same physical session shape, NON-admin: the GUC is what the policy reads. */
function ctxEmpleadoA1(): TenantCtx {
  return { ...ctxAdminA1(), esAdmin: false };
}

/** Empresa B, branch B1 — the foreign tenant in every audit case. */
function ctxAdminB1(): TenantCtx {
  return {
    empresaId: fx.empresaB.id,
    sucursalId: fx.sucursalB1.id,
    usuarioId: fx.usuarios.adminB.id,
    esAdmin: true,
  };
}

interface AuditoriaSeed {
  readonly aNull: number; // empresa A, sucursalId NULL (LOGIN)
  readonly a1: number; // empresa A, branch A1
  readonly a2: number; // empresa A, branch A2
  readonly bNull: number; // empresa B, sucursalId NULL
}
let aud: AuditoriaSeed;

/** Seed audit rows as the superuser harness (append-only allows INSERT). */
async function sembrarAuditoria(): Promise<AuditoriaSeed> {
  const db = getHarnessDb();
  const crear = (empresaId: number, sucursalId: number | null, usuarioId: number, accion: "LOGIN" | "CREAR") =>
    db.movimientoAuditoria.create({
      data: {
        empresaId,
        sucursalId,
        usuarioId,
        fechaHora: new Date("2026-12-23T10:00:00.000Z"),
        accion,
        entidad: "USUARIO",
        idEntidad: String(usuarioId),
      },
      select: { id: true },
    });
  const aNull = await crear(fx.empresaA.id, null, fx.usuarios.adminA.id, "LOGIN");
  const a1 = await crear(fx.empresaA.id, fx.sucursalA1.id, fx.usuarios.adminA.id, "CREAR");
  const a2 = await crear(fx.empresaA.id, fx.sucursalA2.id, fx.usuarios.adminA.id, "CREAR");
  const bNull = await crear(fx.empresaB.id, null, fx.usuarios.adminB.id, "LOGIN");
  return { aNull: aNull.id, a1: a1.id, a2: a2.id, bNull: bNull.id };
}

/** Ids of our seeded audit rows, as the app role sees them under `ctx`. */
function leerAuditoria(ctx: TenantCtx): Promise<number[]> {
  return withTenantTransaction(ctx, (tx) =>
    tx.movimientoAuditoria
      .findMany({
        where: { id: { in: [aud.aNull, aud.a1, aud.a2, aud.bNull] } },
        select: { id: true },
        orderBy: { id: "asc" },
      })
      .then((rows) => rows.map((r) => r.id)),
  );
}

/**
 * Mirrors the provisioning/company-wide context (B1 suite's helper): empresa
 * pinned, branch GUC cleared. The empty-GUC escape must keep every NULL row of
 * the empresa visible, admin flag irrelevant.
 */
const conSucursalVacia = <T>(fn: (tx: PrismaTx) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_empresa_id', ${String(fx.empresaA.id)}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_sucursal_id', '', true)`;
    await tx.$executeRaw`SELECT set_config('app.current_usuario_id', ${String(fx.usuarios.adminA.id)}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_es_admin', 'false', true)`;
    return fn(tx as PrismaTx);
  });

beforeEach(async () => {
  fx = await seedTenantFixture();
  aud = await sembrarAuditoria();
});

describe("audit_select — NULL-sucursal rows gated by app.current_es_admin", () => {
  it("branch-pinned NON-admin sees only its own branch's rows", async () => {
    const ids = await leerAuditoria(ctxEmpleadoA1());
    expect(ids).toEqual([aud.a1]);
  });

  it("branch-pinned ADMIN sees its branch rows plus the NULL company-level rows", async () => {
    const ids = await leerAuditoria(ctxAdminA1());
    // id-asc: aNull is seeded before a1.
    expect(ids).toEqual([aud.aNull, aud.a1]);
  });

  it("company-wide context (empty branch GUC) sees every row of the empresa", async () => {
    const ids = await conSucursalVacia((tx) =>
      tx.movimientoAuditoria
        .findMany({
          where: { id: { in: [aud.aNull, aud.a1, aud.a2] } },
          select: { id: true },
          orderBy: { id: "asc" },
        })
        .then((rows) => rows.map((r) => r.id)),
    );
    expect(ids).toEqual([aud.aNull, aud.a1, aud.a2]);
  });

  it("a foreign-empresa NULL-sucursal row is never visible, even to an admin", async () => {
    expect(await leerAuditoria(ctxAdminA1())).not.toContain(aud.bNull);
    expect(await leerAuditoria(ctxEmpleadoA1())).not.toContain(aud.bNull);
    expect(await conSucursalVacia((tx) => tx.movimientoAuditoria.count({ where: { id: aud.bNull } }))).toBe(0);
    // ... and empresa B's admin sees exactly its own NULL row.
    expect(await leerAuditoria(ctxAdminB1())).toEqual([aud.bNull]);
  });
});

describe("MOVIMIENTO_INVENTARIO — policy shape (pg_policy / pg_trigger)", () => {
  type PoliticaRow = {
    polname: string;
    polpermissive: boolean;
    cmd: string;
    with_check: string;
  };

  it("has exactly movinventario_select + movinventario_insert, no FOR ALL left", async () => {
    const filas = await prisma.$queryRawUnsafe<PoliticaRow[]>(
      `SELECT p.polname,
              p.polpermissive,
              p.polcmd::text AS cmd,
              COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS with_check
         FROM pg_policy p
        WHERE p.polrelid = 'public."MOVIMIENTO_INVENTARIO"'::regclass`,
    );
    expect(filas.map((f) => f.polname).sort()).toEqual(["movinventario_insert", "movinventario_select"]);
    expect(filas.every((f) => f.polpermissive)).toBe(true);
    expect(filas.some((f) => f.cmd === "*")).toBe(false);
    const select = filas.find((f) => f.polname === "movinventario_select")!;
    const insert = filas.find((f) => f.polname === "movinventario_insert")!;
    expect(select.cmd).toBe("r");
    expect(insert.cmd).toBe("a");
    // Slice B1 semantics inside the INSERT WITH CHECK: empresa + branch tokens.
    expect(insert.with_check).toMatch(/app\.current_empresa_id/);
    expect(insert.with_check).toMatch(/app\.current_sucursal_id/);
    expect(insert.with_check).toMatch(
      /\bs\.id\s*=\s*\(?\s*COALESCE\(NULLIF\(current_setting\('app\.current_sucursal_id'/,
    );
  });

  it("the statement-level append-only trigger exists on MOVIMIENTO_INVENTARIO", async () => {
    const filas = await prisma.$queryRawUnsafe<{ tgname: string; type: string }[]>(
      `SELECT t.tgname::text AS tgname,
              CASE t.tgtype::int & 2 WHEN 2 THEN 'statement' ELSE 'row' END AS type
         FROM pg_trigger t
        WHERE t.tgrelid = 'public."MOVIMIENTO_INVENTARIO"'::regclass
          AND NOT t.tgisinternal`,
    );
    const trig = filas.find((t) => t.tgname === "movimiento_inventario_appendonly");
    expect(trig).toBeDefined();
    expect(trig!.type).toBe("statement");
  });
});

describe("MOVIMIENTO_INVENTARIO — append-only through the app role", () => {
  /** INSERT one own-branch movement via the harness (superuser) for the mutation cases. */
  async function sembrarMovimientoA1(): Promise<{ id: number; cantidadMovida: Prisma.Decimal }> {
    const m = await getHarnessDb().movimientoInventario.create({
      data: {
        inventarioId: fx.inventarios.a1ProdA1.id,
        usuarioId: fx.usuarios.adminA.id,
        tipoMovimiento: "AJUSTE",
        motivo: "append-only baseline",
        cantidadAnterior: D("10.000"),
        cantidadMovida: D("1.000"),
        cantidadNueva: D("11.000"),
        fecha: new Date("2026-12-23T10:00:00.000Z"),
      },
      select: { id: true, cantidadMovida: true },
    });
    return m;
  }

  it("UPDATE of an own-branch row raises MOVIMIENTO_INVENTARIO_INMUTABLE and changes nothing", async () => {
    const mov = await sembrarMovimientoA1();
    await expect(
      withTenantTransaction(ctxEmpleadoA1(), (tx) =>
        tx.movimientoInventario.update({
          where: { id: mov.id },
          data: { cantidadMovida: D("99.000") },
        }),
      ),
    ).rejects.toThrow(INMUTABLE);
    const tras = await getHarnessDb().movimientoInventario.findUniqueOrThrow({
      where: { id: mov.id },
      select: { cantidadMovida: true },
    });
    expect(tras.cantidadMovida.equals(mov.cantidadMovida)).toBe(true);
  });

  it("DELETE of an own-branch row raises MOVIMIENTO_INVENTARIO_INMUTABLE and keeps the row", async () => {
    const mov = await sembrarMovimientoA1();
    await expect(
      withTenantTransaction(ctxEmpleadoA1(), (tx) => tx.movimientoInventario.delete({ where: { id: mov.id } })),
    ).rejects.toThrow(INMUTABLE);
    expect(await getHarnessDb().movimientoInventario.count({ where: { id: mov.id } })).toBe(1);
  });

  it("INSERT of an own-branch movement through the app role still works and reads back", async () => {
    const creado = await withTenantTransaction(ctxEmpleadoA1(), (tx) =>
      tx.movimientoInventario.create({
        data: {
          inventarioId: fx.inventarios.a1ProdA1.id,
          usuarioId: fx.usuarios.adminA.id,
          tipoMovimiento: "SALIDA_MERMA",
          motivo: "append-only slice B2: own insert",
          cantidadAnterior: D("10.000"),
          cantidadMovida: D("-1.000"),
          cantidadNueva: D("9.000"),
          fecha: new Date("2026-12-23T10:30:00.000Z"),
        },
        select: { id: true },
      }),
    );
    expect(creado.id).toBeGreaterThan(0);
    const visible = await withTenantTransaction(ctxEmpleadoA1(), (tx) =>
      tx.movimientoInventario.count({ where: { id: creado.id } }),
    );
    expect(visible).toBe(1);
  });

  it("INSERT onto the sibling branch (A2) is refused by the pinned context; nothing stored", async () => {
    const antes = await getHarnessDb().movimientoInventario.count({
      where: { inventarioId: fx.inventarios.a2ProdA2Only.id },
    });
    await expect(
      withTenantTransaction(ctxEmpleadoA1(), (tx) =>
        tx.movimientoInventario.create({
          data: {
            inventarioId: fx.inventarios.a2ProdA2Only.id,
            usuarioId: fx.usuarios.adminA.id,
            tipoMovimiento: "AJUSTE",
            motivo: "append-only slice B2: sibling insert",
            cantidadAnterior: D("5.000"),
            cantidadMovida: D("1.000"),
            cantidadNueva: D("6.000"),
            fecha: new Date("2026-12-23T10:45:00.000Z"),
          },
        }),
      ),
    ).rejects.toThrow(RLS_VIOLATION);
    expect(
      await getHarnessDb().movimientoInventario.count({ where: { inventarioId: fx.inventarios.a2ProdA2Only.id } }),
    ).toBe(antes);
  });
});
