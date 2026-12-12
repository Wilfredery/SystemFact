/**
 * Integration — Clientes PR4 reactivation (real DB `systemfact_test`, RLS ON,
 * code under test runs as the `systemfact_app` role through
 * `withTenantTransaction`; seeding/assertions use the superuser harness client).
 *
 * Covers design v2: V2-3 (duplicate RNC, pre-probe + race backstop), V2-4
 * (version bump on deactivate, WHERE guards), V2-5 (re-read classification),
 * V2-8 (audit row read FROM THE DATABASE, field names only) and V2-9
 * (non-admin, cross-tenant, Consumidor Final, anonymized COMPLETA/PARCIAL,
 * reactivar-vs-anonimizar races under two connections).
 *
 * The HTTP role gate needs a Supabase session, so it is replicated exactly as
 * `cliente-tenant.integration.test.ts` does: the real `tieneRolPermitidoEnTx`
 * over the real role tables, then the real use case.
 */

import { randomUUID } from "node:crypto";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { crearCliente } from "@/modules/cliente/application/crear-cliente";
import { actualizarCliente } from "@/modules/cliente/application/actualizar-cliente";
import { desactivarCliente } from "@/modules/cliente/application/desactivar-cliente";
import { reactivarCliente } from "@/modules/cliente/application/reactivar-cliente";
import { anonimizarCliente } from "@/modules/cliente/application/anonimizar-cliente";
import {
  actualizarClienteEnTx,
  reactivarClienteEnTx,
  tieneRolPermitidoEnTx,
} from "@/modules/cliente/infrastructure/cliente-repository";
import { seedConsumidorFinalParaEmpresa } from "../../tools/scripts/seed-consumidor-final";
import {
  getHarnessDb,
  nombreUsuarioConCodigo,
  seedTenantFixture,
  type TenantFixture,
} from "./setup/fixtures";

const ROLES_ADMIN_ONLY = ["Administrador"];
// Mod-11-valid 9-digit RNC fixture.
const RNC_OK = "131045677";

describe("cliente reactivar integration (real DB, RLS)", () => {
  let fixture: TenantFixture;
  let ctxA: TenantCtx;
  let ctxB: TenantCtx;

  beforeEach(async () => {
    fixture = await seedTenantFixture();
    ctxA = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: fixture.usuarios.adminA.id,
      esAdmin: true,
    };
    ctxB = {
      empresaId: fixture.empresaB.id,
      sucursalId: fixture.sucursalB1.id,
      usuarioId: fixture.usuarios.adminB.id,
      esAdmin: true,
    };
  });

  async function crear(
    ctx: TenantCtx,
    overrides: Record<string, unknown> = {},
  ): Promise<number> {
    return withTenantTransaction(ctx, async (tx) => {
      const r = await crearCliente(tx, ctx, {
        nombre: `Cliente-${randomUUID()}`,
        telefono: "809-555-0000",
        direccion: "Av. 1",
        identificacionFiscal: RNC_OK,
        tipoCliente: "MAYORISTA",
        ...overrides,
      });
      if (!r.ok) throw new Error(`crear failed: ${r.code}`);
      return r.data.id;
    });
  }

  async function desactivar(ctx: TenantCtx, id: number): Promise<void> {
    const r = await withTenantTransaction(ctx, (tx) => desactivarCliente(tx, ctx, { id }));
    if (!r.ok) throw new Error(`desactivar failed: ${r.code}`);
  }

  /** Active client deactivated through the real use case: version 1 → 2. */
  async function crearInactivo(
    ctx: TenantCtx,
    overrides: Record<string, unknown> = {},
  ): Promise<number> {
    const id = await crear(ctx, overrides);
    await desactivar(ctx, id);
    return id;
  }

  const reactivar = (ctx: TenantCtx, id: number, version: number) =>
    withTenantTransaction(
      ctx,
      (tx) => reactivarCliente(tx, ctx, { id, version }),
      { suscripcion: "verificar" },
    );

  const leer = (id: number) => getHarnessDb().cliente.findUniqueOrThrow({ where: { id } });

  const auditoriasDe = (id: number) =>
    getHarnessDb().movimientoAuditoria.findMany({
      where: { entidad: "Cliente", idEntidad: String(id) },
      orderBy: { id: "asc" },
    });

  const totalAuditoriasCliente = () =>
    getHarnessDb().movimientoAuditoria.count({ where: { entidad: "Cliente" } });

  async function crearVentaCancelada(ctx: TenantCtx, clienteId: number): Promise<void> {
    await getHarnessDb().venta.create({
      data: {
        empresaId: ctx.empresaId,
        sucursalId: ctx.sucursalId,
        usuarioId: ctx.usuarioId,
        clienteId,
        fecha: new Date("2026-01-10T00:00:00.000Z"),
        estado: "CANCELADA",
        subtotal: "100.00",
        descuento: "0.00",
        descuentoTipo: "MONTO",
        itbis: "18.00",
        total: "118.00",
      },
    });
  }

  /** Waits until some other backend is blocked on a lock (the second connection). */
  async function esperarBloqueoDeFila(): Promise<void> {
    const db = getHarnessDb();
    for (let intento = 0; intento < 100; intento += 1) {
      const filas = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()`;
      if (filas[0].n > 0) return;
      await new Promise((resolver) => setTimeout(resolver, 50));
    }
    throw new Error("the second transaction never blocked on the row/index lock");
  }

  // ---------------------------------------------------------------------------
  // Happy path + audit read from the database (V2-8)
  // ---------------------------------------------------------------------------
  it("reactivates a deactivated client: active again, version bumped, one audit row with no PII", async () => {
    const id = await crearInactivo(ctxA);
    expect(await leer(id)).toMatchObject({ activo: false, version: 2 }); // V2-4: deactivate bumps

    const r = await reactivar(ctxA, id, 2);
    expect(r).toMatchObject({ ok: true, data: { id, activo: true, version: 3 } });

    const fila = await leer(id);
    expect(fila.activo).toBe(true);
    expect(fila.version).toBe(3);

    const auditoria = (await auditoriasDe(id)).filter((a) => a.motivo === "cliente.reactivado");
    expect(auditoria).toHaveLength(1);
    const [a] = auditoria;
    expect(a.accion).toBe("ACTUALIZAR");
    expect(a.entidad).toBe("Cliente");
    expect(a.empresaId).toBe(ctxA.empresaId);
    expect(a.valorNuevo).toBe('{"activo":null}');
    expect(a.valorAnterior).toBe('{"activo":null}');
    const crudo = JSON.stringify(a);
    for (const pii of [fila.nombre, "809-555-0000", "Av. 1", RNC_OK]) {
      expect(crudo).not.toContain(pii);
    }
  });

  it("a reactivated client keeps its RNC and can be edited again (activo guard passes)", async () => {
    const id = await crearInactivo(ctxA);
    await reactivar(ctxA, id, 2);
    const editado = await withTenantTransaction(ctxA, (tx) =>
      actualizarCliente(tx, ctxA, { id, version: 3, nombre: "Editado" }),
    );
    expect(editado.ok).toBe(true);
    expect((await leer(id)).identificacionFiscal).toBe(RNC_OK);
  });

  // ---------------------------------------------------------------------------
  // Idempotency + optimistic lock (V2-4, V2-5)
  // ---------------------------------------------------------------------------
  it("an idempotent retry returns CLIENTE_YA_ACTIVO and writes nothing", async () => {
    const id = await crearInactivo(ctxA);
    expect((await reactivar(ctxA, id, 2)).ok).toBe(true);
    const auditorias = await totalAuditoriasCliente();

    const reintento = await reactivar(ctxA, id, 2);
    expect(reintento).toMatchObject({ ok: false, code: "CLIENTE_YA_ACTIVO" });
    expect((await leer(id)).version).toBe(3);
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  it("a stale version on a still-inactive row is CONCURRENCIA_CONFLICTO and changes nothing", async () => {
    const id = await crearInactivo(ctxA);
    expect((await reactivar(ctxA, id, 2)).ok).toBe(true);
    await desactivar(ctxA, id); // version 4
    const auditorias = await totalAuditoriasCliente();

    const r = await reactivar(ctxA, id, 2); // the admin still sees version 2
    expect(r).toMatchObject({ ok: false, code: "CONCURRENCIA_CONFLICTO" });
    expect(await leer(id)).toMatchObject({ activo: false, version: 4 });
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  // ---------------------------------------------------------------------------
  // Tenancy, authorization, protected row
  // ---------------------------------------------------------------------------
  it("a foreign-tenant id is CLIENTE_NO_ENCONTRADO and the row is untouched (use case AND write)", async () => {
    const id = await crearInactivo(ctxA);
    const auditorias = await totalAuditoriasCliente();

    const r = await reactivar(ctxB, id, 2);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_NO_ENCONTRADO" });

    // Defense in depth: even calling the write directly under the other tenant
    // (empresaId filter + RLS) matches no row.
    const directo = await withTenantTransaction(ctxB, (tx) =>
      reactivarClienteEnTx(tx, ctxB.empresaId, id, 2),
    );
    expect(directo).toEqual({ reactivado: false });

    expect(await leer(id)).toMatchObject({ activo: false, version: 2 });
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  it("a non-admin is NO_AUTORIZADO with zero writes and zero audit rows", async () => {
    const db = getHarnessDb();
    const id = await crearInactivo(ctxA);
    let rolOperador = await db.rol.findFirst({ where: { nombre: "Operador" } });
    if (rolOperador === null) {
      rolOperador = await db.rol.create({
        data: { nombre: "Operador", descripcion: "Integration harness operador role" },
      });
    }
    const operador = await db.usuario.create({
      data: {
        empresaId: fixture.empresaA.id,
        sucursalId: fixture.sucursalA1.id,
        nombre: "Operador A",
        nombreUsuario: nombreUsuarioConCodigo(fixture.empresaA.codigo, "intoper-react"),
        passwordHash: "test-hash",
        roles: { create: { rolId: rolOperador.id } },
      },
    });
    const ctxOperador: TenantCtx = {
      empresaId: fixture.empresaA.id,
      sucursalId: fixture.sucursalA1.id,
      usuarioId: operador.id,
      esAdmin: false,
    };
    const auditorias = await totalAuditoriasCliente();

    // Exact body of reactivarClienteAction's transaction block.
    const resultado = await withTenantTransaction(
      ctxOperador,
      async (tx) => {
        const permitido = await tieneRolPermitidoEnTx(
          tx, ctxOperador.usuarioId, ctxOperador.empresaId, ROLES_ADMIN_ONLY,
        );
        if (!permitido) return { ok: false as const, code: "NO_AUTORIZADO" };
        const r = await reactivarCliente(tx, ctxOperador, { id, version: 2 });
        return r.ok ? { ok: true as const } : { ok: false as const, code: r.code };
      },
      { suscripcion: "verificar" },
    );

    expect(resultado).toEqual({ ok: false, code: "NO_AUTORIZADO" });
    expect(await leer(id)).toMatchObject({ activo: false, version: 2 });
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  it("the Consumidor Final is refused by the use case AND by the write's WHERE", async () => {
    const db = getHarnessDb();
    await seedConsumidorFinalParaEmpresa(db, fixture.empresaA.id);
    const cf = await db.cliente.findFirstOrThrow({
      where: { empresaId: fixture.empresaA.id, esConsumidorFinal: true },
    });
    // Forced inactive through the superuser harness (operator CRUD never can).
    await db.cliente.update({ where: { id: cf.id }, data: { activo: false } });
    const auditorias = await totalAuditoriasCliente();

    const r = await reactivar(ctxA, cf.id, cf.version);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO" });

    const directo = await withTenantTransaction(ctxA, (tx) =>
      reactivarClienteEnTx(tx, ctxA.empresaId, cf.id, cf.version),
    );
    expect(directo).toEqual({ reactivado: false });

    expect((await leer(cf.id)).activo).toBe(false);
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  // ---------------------------------------------------------------------------
  // Duplicate RNC (V2-3)
  // ---------------------------------------------------------------------------
  it("reactivating A while an ACTIVE B holds the same RNC is CLIENTE_IDENTIFICACION_DUPLICADA", async () => {
    const a = await crearInactivo(ctxA, { identificacionFiscal: RNC_OK });
    const b = await crear(ctxA, { identificacionFiscal: RNC_OK });
    const auditorias = await totalAuditoriasCliente();

    const r = await reactivar(ctxA, a, 2);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_IDENTIFICACION_DUPLICADA" });
    expect(await leer(a)).toMatchObject({ activo: false, version: 2 });
    expect((await leer(b)).activo).toBe(true);
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  it("two concurrent reactivations of two clients with the same RNC: exactly one wins (P2002 backstop)", async () => {
    const a = await crearInactivo(ctxA, { identificacionFiscal: RNC_OK });
    const b = await crearInactivo(ctxA, { identificacionFiscal: RNC_OK });

    let liberar!: () => void;
    const compuerta = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    let primeraEscribio!: () => void;
    const escribio = new Promise<void>((resolver) => {
      primeraEscribio = resolver;
    });

    // Connection 1 reactivates A and HOLDS the transaction open: its unique-index
    // entry for the RNC is uncommitted.
    const primera = withTenantTransaction(ctxA, async (tx) => {
      const r = await reactivarCliente(tx, ctxA, { id: a, version: 2 });
      primeraEscribio();
      await compuerta;
      return r;
    });
    await escribio;

    // Connection 2: the pre-probe sees no COMMITTED active holder, so the write
    // runs and blocks on the unique index until connection 1 commits.
    const segunda = reactivar(ctxA, b, 2);
    await esperarBloqueoDeFila();
    liberar();

    const [r1, r2] = await Promise.all([primera, segunda]);
    expect(r1.ok).toBe(true);
    expect(r2).toMatchObject({ ok: false, code: "CLIENTE_IDENTIFICACION_DUPLICADA" });

    expect((await leer(a)).activo).toBe(true);
    expect((await leer(b)).activo).toBe(false);
    const activos = await getHarnessDb().cliente.count({
      where: { empresaId: ctxA.empresaId, identificacionFiscal: RNC_OK, activo: true },
    });
    expect(activos).toBe(1);
    // The loser left neither a reactivation audit row nor a version bump.
    expect((await auditoriasDe(b)).some((x) => x.motivo === "cliente.reactivado")).toBe(false);
    expect((await leer(b)).version).toBe(2);
  });

  // ---------------------------------------------------------------------------
  // Anonymized rows are never reactivated (V2-5, V2-9)
  // ---------------------------------------------------------------------------
  it("a COMPLETA-anonymized client is refused with CLIENTE_YA_ANONIMIZADO and stays untouched", async () => {
    const id = await crear(ctxA);
    const anon = await withTenantTransaction(ctxA, (tx) => anonimizarCliente(tx, ctxA, { id }));
    expect(anon).toMatchObject({ ok: true, data: { modo: "COMPLETA" } });
    const antes = await leer(id);
    const auditorias = await totalAuditoriasCliente();

    const r = await reactivar(ctxA, id, antes.version);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_YA_ANONIMIZADO" });
    expect(await leer(id)).toEqual(antes);
    expect(antes).toMatchObject({
      activo: false,
      nombre: "Cliente anonimizado",
      identificacionFiscal: null,
      telefono: "ANONIMIZADO",
      direccion: "ANONIMIZADO",
    });
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  it("a PARCIAL-anonymized client (it has a sale) is refused and nombre/RNC/placeholders stay as they were", async () => {
    const id = await crear(ctxA);
    await crearVentaCancelada(ctxA, id);
    const anon = await withTenantTransaction(ctxA, (tx) => anonimizarCliente(tx, ctxA, { id }));
    expect(anon).toMatchObject({ ok: true, data: { modo: "PARCIAL" } });
    const antes = await leer(id);
    const auditorias = await totalAuditoriasCliente();

    const r = await reactivar(ctxA, id, antes.version);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_YA_ANONIMIZADO" });
    const despues = await leer(id);
    expect(despues).toEqual(antes);
    expect(despues).toMatchObject({
      activo: false,
      identificacionFiscal: RNC_OK,
      telefono: "ANONIMIZADO",
      direccion: "ANONIMIZADO",
    });
    expect(despues.nombre).not.toBe("Cliente anonimizado");
    expect(await totalAuditoriasCliente()).toBe(auditorias);
  });

  it("an anonymized client is refused even with the POST-anonymization version (WHERE guard): still inactive, still anonymized, no reactivation audit", async () => {
    const id = await crear(ctxA);
    const anon = await withTenantTransaction(ctxA, (tx) => anonimizarCliente(tx, ctxA, { id }));
    expect(anon.ok).toBe(true);
    const antes = await leer(id);
    expect(antes.version).toBe(2); // v1 → anonymization bumps to v2
    const auditorias = await totalAuditoriasCliente();

    // The admin's stale screen holds v1 (conflict); a caller that already
    // re-read the row holds v2, the version the write would otherwise match.
    const r = await reactivar(ctxA, id, antes.version);
    expect(r).toMatchObject({ ok: false, code: "CLIENTE_YA_ANONIMIZADO" });

    // Straight at the write: the WHERE itself must match nothing.
    const directo = await withTenantTransaction(ctxA, (tx) =>
      reactivarClienteEnTx(tx, ctxA.empresaId, id, antes.version),
    );
    expect(directo).toEqual({ reactivado: false });

    expect(await leer(id)).toEqual(antes);
    expect(antes).toMatchObject({ activo: false, telefono: "ANONIMIZADO", direccion: "ANONIMIZADO" });
    expect(await totalAuditoriasCliente()).toBe(auditorias);
    expect((await auditoriasDe(id)).some((x) => x.motivo === "cliente.reactivado")).toBe(false);
  });

  it("edit is refused on an inactive row at the WHERE level (activo guard)", async () => {
    const id = await crearInactivo(ctxA);
    const antes = await leer(id);

    const r = await withTenantTransaction(ctxA, (tx) =>
      actualizarClienteEnTx(tx, ctxA.empresaId, id, antes.version, { nombre: "Colado" }),
    );
    expect(r).toEqual({ updated: false, newVersion: antes.version });
    expect(await leer(id)).toEqual(antes);
  });

  // ---------------------------------------------------------------------------
  // Races under two connections (V2-9)
  // ---------------------------------------------------------------------------
  it("race: anonimizar commits first while reactivar waits on the row → reactivar loses, row stays anonymized", async () => {
    const id = await crearInactivo(ctxA);

    let liberar!: () => void;
    const compuerta = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    let anonimizo!: () => void;
    const hecho = new Promise<void>((resolver) => {
      anonimizo = resolver;
    });

    const anonimizacion = withTenantTransaction(ctxA, async (tx) => {
      const r = await anonimizarCliente(tx, ctxA, { id });
      anonimizo();
      await compuerta; // row lock held, anonymization uncommitted
      return r;
    });
    await hecho;

    // The reactivation read the pre-anonymization row; its write blocks on the lock.
    const reactivacion = reactivar(ctxA, id, 2);
    await esperarBloqueoDeFila();
    liberar();

    const [anon, react] = await Promise.all([anonimizacion, reactivacion]);
    expect(anon.ok).toBe(true);
    // V2-5: the matched-nothing write is re-read and classified; the row is now
    // anonymized, so the loser is told so (never revived, never a silent success).
    expect(react).toMatchObject({ ok: false, code: "CLIENTE_YA_ANONIMIZADO" });

    expect(await leer(id)).toMatchObject({
      activo: false,
      telefono: "ANONIMIZADO",
      direccion: "ANONIMIZADO",
      nombre: "Cliente anonimizado",
    });
    expect((await auditoriasDe(id)).some((x) => x.motivo === "cliente.reactivado")).toBe(false);
  });

  it("race: reactivar commits first while anonimizar waits on the row lock → anonimizar is CONCURRENCIA_CONFLICTO, row stays active and intact", async () => {
    const id = await crearInactivo(ctxA);
    const antes = await leer(id);

    let liberar!: () => void;
    const compuerta = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    let reactivo!: () => void;
    const hecho = new Promise<void>((resolver) => {
      reactivo = resolver;
    });

    const reactivacion = withTenantTransaction(ctxA, async (tx) => {
      const r = await reactivarCliente(tx, ctxA, { id, version: 2 });
      reactivo();
      await compuerta;
      return r;
    });
    await hecho;

    const anonimizacion = withTenantTransaction(ctxA, (tx) => anonimizarCliente(tx, ctxA, { id }));
    await esperarBloqueoDeFila();
    liberar();

    const [react, anon] = await Promise.all([reactivacion, anonimizacion]);
    expect(react.ok).toBe(true);
    expect(anon).toMatchObject({ ok: false, code: "CONCURRENCIA_CONFLICTO" });

    const despues = await leer(id);
    expect(despues).toMatchObject({
      activo: true,
      nombre: antes.nombre,
      telefono: antes.telefono,
      direccion: antes.direccion,
      identificacionFiscal: RNC_OK,
      version: 3,
    });
  });
});
