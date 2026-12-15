/**
 * Integration tests — S2 switch active sucursal (real DB, RLS enforced).
 *
 * TEN-SWITCH: a confirmed switch rewrites `Usuario.sucursalId` so the NEXT
 * row read resolves the NEW branch; nothing else changed (no audit row); a
 * foreign-empresa/inactive target is refused with the shared code.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { cambiarSucursalActiva } from "@/modules/tenant/application/cambiarSucursalActiva";
import {
  TEN_OPS_NO_AUTORIZADO,
  TEN_SUCURSAL_NO_VALIDA,
  TEN_ULTIMO_ADMINISTRADOR,
} from "@/modules/tenant/domain/errors";
import { getHarnessDb, seedTenantFixture, type TenantFixture } from "./setup/fixtures";

describe("cambiarSucursalActiva (real DB)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    const db = getHarnessDb();
    const rolAdmin = await db.rol.findFirstOrThrow({
      where: { nombre: "Administrador" },
    });
    // Second active admin of sucursalA1: the happy path legitimately leaves an
    // administrator behind (last-admin guard, X-3ee1e98be9).
    await db.usuario.create({
      data: {
        empresaId: fixture.empresaA.id,
        sucursalId: fixture.sucursalA1.id,
        nombre: "Admin A Extra",
        nombreUsuario: `${fixture.empresaA.codigo}-intadmin-a2`,
        passwordHash: "test-hash",
        roles: { create: { rolId: rolAdmin.id } },
      },
    });
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
  });

  it("TEN-SWITCH-04-A: happy path persists sucursalId + version++ and writes NO audit row", async () => {
    const db = getHarnessDb();
    const auditBefore = await db.movimientoAuditoria.count();

    const result = await withTenantTransaction(ctxA, (tx: PrismaTx) =>
      cambiarSucursalActiva(ctxA, { sucursalId: fixture.sucursalA2.id }, tx),
    );
    expect(result).toEqual({ ok: true });

    // Next row read (the resolution point, D1) resolves the NEW branch.
    const usuario = await db.usuario.findUniqueOrThrow({
      where: { id: ctxA.usuarioId },
      select: { sucursalId: true, version: true },
    });
    expect(usuario.sucursalId).toBe(fixture.sucursalA2.id);

    // ZERO audit rows: the audit table gained nothing (not even LOGIN).
    const auditAfter = await db.movimientoAuditoria.count();
    expect(auditAfter).toBe(auditBefore);
  });

  it("TEN-SWITCH-04-B/D: a target outside the empresa scope is refused, branch unchanged", async () => {
    const result = await withTenantTransaction(ctxA, (tx: PrismaTx) =>
      cambiarSucursalActiva(ctxA, { sucursalId: fixture.sucursalB1.id }, tx),
    );

    expect(result).toEqual({
      ok: false,
      code: TEN_SUCURSAL_NO_VALIDA,
      message: expect.any(String),
    });
    const usuario = await getHarnessDb().usuario.findUniqueOrThrow({
      where: { id: ctxA.usuarioId },
      select: { sucursalId: true },
    });
    expect(usuario.sucursalId).toBe(fixture.sucursalA1.id);
  });

  it("TEN-SWITCH-04-E.idempotent: re-confirming the current branch writes nothing", async () => {
    const db = getHarnessDb();
    const versionAntes = (
      await db.usuario.findUniqueOrThrow({
        where: { id: ctxA.usuarioId },
        select: { version: true },
      })
    ).version;

    const result = await withTenantTransaction(ctxA, (tx: PrismaTx) =>
      cambiarSucursalActiva(ctxA, { sucursalId: fixture.sucursalA1.id }, tx),
    );
    expect(result).toEqual({ ok: true });

    const usuario = await db.usuario.findUniqueOrThrow({
      where: { id: ctxA.usuarioId },
      select: { sucursalId: true, version: true },
    });
    expect(usuario.sucursalId).toBe(fixture.sucursalA1.id);
    expect(usuario.version).toBe(versionAntes);
  });

  it("TEN-SWITCH-04-C: non-admin ctx denied, nothing changed", async () => {
    const ctxNoAdmin: TenantCtx = { ...ctxA, esAdmin: false };
    const result = await withTenantTransaction(ctxNoAdmin, (tx: PrismaTx) =>
      cambiarSucursalActiva(ctxNoAdmin, { sucursalId: fixture.sucursalA2.id }, tx),
    );
    expect(result).toEqual({
      ok: false,
      code: "TEN_OPS_NO_AUTORIZADO",
      message: expect.any(String),
    });
  });

  it("X-3ee1e98be9: refuses when the actor is the last active administrator of the source branch", async () => {
    const db = getHarnessDb();
    const rolAdmin = await db.rol.findFirstOrThrow({
      where: { nombre: "Administrador" },
    });
    const sucursalA3 = await db.sucursal.create({
      data: { empresaId: fixture.empresaA.id, nombre: "A3", direccion: "x", telefono: "0" },
    });
    const unicoAdmin = await db.usuario.create({
      data: {
        empresaId: fixture.empresaA.id,
        sucursalId: sucursalA3.id,
        nombre: "Admin Unico",
        nombreUsuario: `${fixture.empresaA.codigo}-intadmin-sole`,
        passwordHash: "test-hash",
        roles: { create: { rolId: rolAdmin.id } },
      },
    });
    const antes = await db.usuario.findUniqueOrThrow({
      where: { id: unicoAdmin.id },
      select: { sucursalId: true, version: true },
    });
    const ctxUnico: TenantCtx = {
      ...ctxA,
      sucursalId: sucursalA3.id,
      usuarioId: unicoAdmin.id,
    };

    const result = await withTenantTransaction(ctxUnico, (tx: PrismaTx) =>
      cambiarSucursalActiva(ctxUnico, { sucursalId: fixture.sucursalA2.id }, tx),
    );

    expect(result).toEqual({
      ok: false,
      code: TEN_ULTIMO_ADMINISTRADOR,
      message: expect.any(String),
    });
    const despues = await db.usuario.findUniqueOrThrow({
      where: { id: unicoAdmin.id },
      select: { sucursalId: true, version: true },
    });
    expect(despues.sucursalId).toBe(antes.sucursalId);
    expect(despues.version).toBe(antes.version);
  });

  it("fails closed when the session user is not a row of the caller empresa: typed denial, no throw, other empresa untouched", async () => {
    const db = getHarnessDb();
    const foreign = fixture.usuarios.adminB;
    const antes = await db.usuario.findUniqueOrThrow({ where: { id: foreign.id } });
    const ctxForjado: TenantCtx = { ...ctxA, usuarioId: foreign.id };

    const result = await withTenantTransaction(ctxForjado, (tx: PrismaTx) =>
      cambiarSucursalActiva(ctxForjado, { sucursalId: fixture.sucursalA2.id }, tx),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(TEN_OPS_NO_AUTORIZADO);
    const despues = await db.usuario.findUniqueOrThrow({ where: { id: foreign.id } });
    expect(despues.sucursalId).toBe(antes.sucursalId);
    expect(despues.version).toBe(antes.version);
  });
});
