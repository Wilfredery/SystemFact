/**
 * Integration — the D14a tenant pin of `reemplazarRolesEnTx` (hardening slice
 * C3) against the real `systemfact_test` DB (app role, RLS on).
 *
 * `ROL` is a GLOBAL catalog (no `empresaId`, policy `rol_global_read`), so the
 * only tenant bound a role assignment has is the target user. Before the fix
 * the function received `empresaId` and used it only in the delete — the
 * `createMany` was unpinned. Now NOTHING is written unless the target
 * `usuarioId` is a USUARIO of `empresaId` and every `rolId` exists AND is
 * `activo` in the catalog; the `usuariorol_isolation` RLS policy stays the DB
 * backstop, never the only wall.
 *
 * The repository is exercised directly inside `withTenantTransaction` (its
 * sole application caller pre-validates the same facts, which is exactly the
 * "unreachable via its sole caller" note of audit S18) — here the typed
 * refusals and the zero-write outcomes are the contract.
 */

import { randomUUID } from "node:crypto";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { reemplazarRolesEnTx } from "@/modules/tenant/infrastructure/usuario-gestion-repository";
import {
  getHarnessDb,
  nombreUsuarioFixture,
  seedTenantFixture,
  type TenantFixture,
} from "./setup/fixtures";

const db = () => getHarnessDb();

describe("reemplazarRolesEnTx: pin + catalog validation (D14a, real DB)", () => {
  let fx: TenantFixture;
  let rolAdminId: number;
  let rolOperadorId: number;
  let rolInactivoId: number;
  let objetivoAId: number; // Operador of A1 (empresa A)
  let usuarioBId: number; // user of empresa B
  let ctxAdmin: TenantCtx;

  const rolesDe = async (usuarioId: number) =>
    (
      await db().usuarioRol.findMany({
        where: { usuarioId },
        orderBy: { rolId: "asc" },
      })
    ).map((r) => r.rolId);

  const reemplazar = (usuarioId: number, rolIds: number[], empresaId: number) =>
    withTenantTransaction(ctxAdmin, (tx) =>
      reemplazarRolesEnTx(tx, usuarioId, rolIds, empresaId),
    );

  beforeEach(async () => {
    fx = await seedTenantFixture();
    let rolAdmin = await db().rol.findFirst({ where: { nombre: "Administrador" } });
    if (rolAdmin === null) {
      rolAdmin = await db().rol.create({ data: { nombre: "Administrador", descripcion: "d14a" } });
    }
    let rolOperador = await db().rol.findFirst({ where: { nombre: "Operador" } });
    if (rolOperador === null) {
      rolOperador = await db().rol.create({ data: { nombre: "Operador", descripcion: "d14a" } });
    }
    rolAdminId = rolAdmin.id;
    rolOperadorId = rolOperador.id;
    rolInactivoId = (
      await db().rol.create({
        data: {
          nombre: `Inactivo-${randomUUID().slice(0, 8)}`,
          descripcion: "d14a inactivo",
          activo: false,
        },
      })
    ).id;

    objetivoAId = (
      await db().usuario.create({
        data: {
          empresaId: fx.empresaA.id,
          sucursalId: fx.sucursalA1.id,
          nombre: "objetivo-a",
          nombreUsuario: await nombreUsuarioFixture(fx.empresaA.id, "d14a-obj"),
          passwordHash: "test-hash",
          roles: { create: { rolId: rolOperadorId } },
        },
        select: { id: true },
      })
    ).id;
    usuarioBId = (
      await db().usuario.create({
        data: {
          empresaId: fx.empresaB.id,
          sucursalId: fx.sucursalB1.id,
          nombre: "usuario-b",
          nombreUsuario: await nombreUsuarioFixture(fx.empresaB.id, "d14a-b"),
          passwordHash: "test-hash",
          roles: { create: { rolId: rolOperadorId } },
        },
        select: { id: true },
      })
    ).id;

    ctxAdmin = {
      empresaId: fx.empresaA.id,
      sucursalId: fx.sucursalA1.id,
      usuarioId: fx.usuarios.adminA.id,
      esAdmin: true,
    };
  });

  it("happy path: the owner empresa + active catalog ids are APLICADO and the set is replaced", async () => {
    const resultado = await reemplazar(objetivoAId, [rolAdminId, rolOperadorId], fx.empresaA.id);
    expect(resultado).toBe("APLICADO");
    expect(await rolesDe(objetivoAId)).toEqual(
      [rolAdminId, rolOperadorId].sort((a, b) => a - b),
    );
  });

  it("a USUARIO of ANOTHER empresa is refused with USUARIO_FORANEO and its roles stay untouched", async () => {
    const antes = await rolesDe(usuarioBId);
    const resultado = await reemplazar(usuarioBId, [rolOperadorId], fx.empresaA.id);
    expect(resultado).toBe("USUARIO_FORANEO");
    expect(await rolesDe(usuarioBId)).toEqual(antes);
  });

  it("an INACTIVE rolId in the global catalog is refused with ROL_NO_VALIDO before any write", async () => {
    const antes = await rolesDe(objetivoAId);
    const resultado = await reemplazar(objetivoAId, [rolOperadorId, rolInactivoId], fx.empresaA.id);
    expect(resultado).toBe("ROL_NO_VALIDO");
    expect(await rolesDe(objetivoAId)).toEqual(antes);
  });

  it("an UNKNOWN rolId is refused with ROL_NO_VALIDO (never silently dropped)", async () => {
    const antes = await rolesDe(objetivoAId);
    const resultado = await reemplazar(objetivoAId, [999_999], fx.empresaA.id);
    expect(resultado).toBe("ROL_NO_VALIDO");
    expect(await rolesDe(objetivoAId)).toEqual(antes);
  });
});
