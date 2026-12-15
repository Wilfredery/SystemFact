/**
 * Seed fixtures for the REAL-DB integration harness.
 *
 * All seeding runs on a PRIVATE superuser client (process.env.DIRECT_URL →
 * `systemfact_test`). The superuser bypasses RLS, which is fine here: the
 * harness is trusted seed/truncate tooling. The code under test never touches
 * this client — it always goes through `@/lib/prisma` (app role, RLS enforced)
 * via `withTenantTransaction`.
 *
 * Money/quantities use `Prisma.Decimal` per AGENTS.md (never number/float).
 */

import { PrismaPg } from "@prisma/adapter-pg";
import { supabaseDatabaseSsl } from "@/lib/supabase-ssl";
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { RETROACTIVO_FECHA_VENTA_CLAVE } from "../../../tools/scripts/seed-venta-config";

/**
 * Deliberately WIDE retroactive horizon for the shared harness. See the
 * `seedTenantFixture` block that uses it: the harness pins historical sale
 * dates, and the 7-day production band is proven where it matters (the focused
 * `venta-retroactivo` suite overrides the row to 7).
 */
const HORIZONTE_LARGO_FIXTURE = "999";

let harnessClient: PrismaClient | null = null;
let harnessSsl: ReturnType<typeof supabaseDatabaseSsl>;

/**
 * Unique, valid company code (`^[A-Z0-9]{3,6}$`, odd/tasks/multi-company-codigo.md C1)
 * for fixture companies: a fixed letter `T` plus 5 hex chars of a UUID, upper-cased.
 * The letter guarantees the code is never all digits, so its lower-cased form always
 * differs (tests that assert a lower-case prefix is refused would otherwise be flaky
 * about 6% of the time). EMPRESA.codigo is UNIQUE and the harness truncates between
 * tests, so collisions are negligible.
 */
export function codigoEmpresaUnico(): string {
  return `T${randomUUID().replace(/-/g, "").slice(0, 5).toUpperCase()}`;
}

/**
 * Canonical fixture username `<CODIGO>-<resto>` (C2): `resto` is the lower-cased,
 * charset-sanitised label (max 40 chars) plus an 8-char random tail so it is
 * globally unique; total length is always <= 56 (limit 64).
 */
export function nombreUsuarioConCodigo(codigo: string, etiqueta: string): string {
  const limpia = etiqueta
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 40);
  const cola = randomUUID().slice(0, 8);
  const resto = limpia === "" ? cola : `${limpia}-${cola}`;
  return `${codigo}-${resto}`;
}

/** Same as {@link nombreUsuarioConCodigo}, looking the code up from the empresa row. */
export async function nombreUsuarioFixture(empresaId: number, etiqueta: string): Promise<string> {
  const empresa = await getHarnessDb().empresa.findUniqueOrThrow({
    where: { id: empresaId },
    select: { codigo: true },
  });
  return nombreUsuarioConCodigo(empresa.codigo, etiqueta);
}

/** Lazily-created superuser client pointed at DIRECT_URL (systemfact_test). */
export function getHarnessDb(): PrismaClient {
  if (harnessClient === null) {
    const directUrl = process.env.DIRECT_URL;
    if (directUrl === undefined || directUrl === "") {
      throw new Error(
        "DIRECT_URL is not set. jest.integration.config.js must load .env.integration via globalSetup.",
      );
    }
    harnessSsl = supabaseDatabaseSsl(directUrl);
    harnessClient = new PrismaClient({
      adapter: new PrismaPg({ connectionString: directUrl, ...(harnessSsl ? { ssl: harnessSsl } : {}) }),
    });
  }
  return harnessClient;
}

export async function closeHarnessDb(): Promise<void> {
  if (harnessClient !== null) {
    await harnessClient.$disconnect();
    harnessClient = null;
  }
}

/** System tables that must survive a truncate (migration history bookkeeping). */
const EXCLUDED_TABLES = new Set(["_prisma_migrations"]);

/**
 * Truncate every public table and reset identities. Called before each test so
 * every test is order-independent and starts from an empty database.
 */
export async function truncateAll(): Promise<void> {
  const db = getHarnessDb();
  const rows = await db.$queryRaw<{ tablename: string }[]>`
    SELECT "tablename" FROM "pg_tables" WHERE "schemaname" = 'public'`;
  const tables = rows.map((r) => `"${r.tablename}"`).filter((q) => {
    const name = q.slice(1, -1);
    return !EXCLUDED_TABLES.has(name);
  });
  if (tables.length === 0) return;
  await db.$executeRawUnsafe(
    `TRUNCATE TABLE ${tables.join(", ")} RESTART IDENTITY CASCADE`,
  );
}

/** Per-empresa product inventory quantities, seeded as Decimal(12,3). */
export interface SeedInventorySpec {
  readonly sucursalId: number;
  readonly productoId: number;
  readonly cantidad: string;
}

export interface TenantFixtureUsuarios {
  readonly adminA: { readonly id: number; readonly nombreUsuario: string };
  readonly adminB: { readonly id: number; readonly nombreUsuario: string };
}

export interface TenantFixtureProductos {
  /** Producto of empresa A seeded in sucursal A1 with 10.000 units. */
  readonly prodA1: { readonly id: number; readonly codigo: string };
  /** Producto of empresa A seeded ONLY in sucursal A2 (not A1). */
  readonly prodA2Only: { readonly id: number; readonly codigo: string };
  /** Producto of empresa B seeded in sucursal B1. */
  readonly prodB1: { readonly id: number; readonly codigo: string };
}

export interface TenantFixtureInventarios {
  readonly a1ProdA1: { readonly id: number };
  readonly a2ProdA2Only: { readonly id: number };
  readonly b1ProdB1: { readonly id: number };
}

/**
 * Active suppliers for the purchase scenarios, covering the retention matrix
 * (tipoProveedor × tipoPersona) for empresa A plus one empresa-B supplier for
 * cross-tenant tests.
 */
export interface TenantFixtureProveedores {
  readonly formalFisica: { readonly id: number };
  readonly formalJuridica: { readonly id: number };
  readonly informalFisica: { readonly id: number };
  readonly informalJuridica: { readonly id: number };
  readonly proveedorB: { readonly id: number };
}

/** Retention rate keys seeded for empresa A (percent-form values). */
export interface TenantFixtureRetencion {
  readonly empresaAIds: {
    readonly RET_ISR_15: number;
    readonly RET_ISR_2: number;
    readonly RET_ITBIS_100: number;
    readonly RET_ITBIS_30: number;
  };
}

/** The F5 sale-date band rows created per empresa by the shared fixture. */
export interface TenantFixtureRetroactivoFechaVenta {
  /** Config row of empresa A — override `valor` to re-band a suite. */
  readonly empresaAId: number;
  /** Config row of empresa B — override `valor` to re-band a suite. */
  readonly empresaBId: number;
}

export interface TenantFixture {
  readonly empresaA: { readonly id: number; readonly codigo: string };
  readonly empresaB: { readonly id: number; readonly codigo: string };
  readonly sucursalA1: { readonly id: number };
  readonly sucursalA2: { readonly id: number };
  readonly sucursalB1: { readonly id: number };
  readonly usuarios: TenantFixtureUsuarios;
  readonly productos: TenantFixtureProductos;
  readonly inventarios: TenantFixtureInventarios;
  readonly proveedores: TenantFixtureProveedores;
  readonly retencion: TenantFixtureRetencion;
  readonly retroactivoFechaVenta: TenantFixtureRetroactivoFechaVenta;
}

const UNIQUE_SUFFIX = (): string => randomUUID();

/**
 * Full two-company fixture:
 *   Empresa A → Sucursal A1, A2; Empresa B → Sucursal B1.
 * Each empresa gets its own categoria + productos; each sucursal its own
 * INVENTARIO rows; the "Administrador" role (the role name buildTenantContext
 * maps to esAdmin) is linked to the A admin user.
 */
export async function seedTenantFixture(): Promise<TenantFixture> {
  const db = getHarnessDb();
  const suffix = UNIQUE_SUFFIX();

  // Role needed by buildTenantContext (roles.includes("Administrador")).
  // ROL.nombre is NOT unique in the schema, so find-or-create (not upsert).
  let rolAdmin = await db.rol.findFirst({ where: { nombre: "Administrador" } });
  if (rolAdmin === null) {
    rolAdmin = await db.rol.create({
      data: { nombre: "Administrador", descripcion: "Integration harness admin role" },
    });
  }

  const empresaA = await db.empresa.create({
    data: {
      nombreComercial: `IntA-${suffix}`,
      rnc: `RNC-A-${suffix}`,
      codigo: codigoEmpresaUnico(),
      razonSocial: `IntA-${suffix}`,
      direccionFiscal: "x",
      telefono: "0",
      correo: "a@integration.test",
      logo: "",
      regimenFiscal: "NORMAL",
    },
  });
  const empresaB = await db.empresa.create({
    data: {
      nombreComercial: `IntB-${suffix}`,
      rnc: `RNC-B-${suffix}`,
      codigo: codigoEmpresaUnico(),
      razonSocial: `IntB-${suffix}`,
      direccionFiscal: "x",
      telefono: "0",
      correo: "b@integration.test",
      logo: "",
      regimenFiscal: "NORMAL",
    },
  });

  const sucursalA1 = await db.sucursal.create({
    data: { empresaId: empresaA.id, nombre: "A1", direccion: "x", telefono: "0" },
  });
  const sucursalA2 = await db.sucursal.create({
    data: { empresaId: empresaA.id, nombre: "A2", direccion: "x", telefono: "0" },
  });
  const sucursalB1 = await db.sucursal.create({
    data: { empresaId: empresaB.id, nombre: "B1", direccion: "x", telefono: "0" },
  });

  const adminA = await db.usuario.create({
    data: {
      empresaId: empresaA.id,
      sucursalId: sucursalA1.id,
      nombre: "Admin A",
      nombreUsuario: `${empresaA.codigo}-intadmin-a-${suffix}`,
      passwordHash: "test-hash",
      roles: { create: { rolId: rolAdmin.id } },
    },
  });
  const adminB = await db.usuario.create({
    data: {
      empresaId: empresaB.id,
      sucursalId: sucursalB1.id,
      nombre: "Admin B",
      nombreUsuario: `${empresaB.codigo}-intadmin-b-${suffix}`,
      passwordHash: "test-hash",
    },
  });

  const catA = await db.categoria.create({
    data: { empresaId: empresaA.id, nombre: `catA-${suffix}` },
  });
  const catB = await db.categoria.create({
    data: { empresaId: empresaB.id, nombre: `catB-${suffix}` },
  });

  const itbisDesde = new Date();
  const productoData = (empresaId: number, categoriaId: number, codigo: string) => ({
    empresaId,
    categoriaId,
    nombre: codigo,
    codigo,
    codigoBarras: `BC-${codigo}`,
    unidadMedida: "u",
    unidadEmpaque: "c",
    stockMinimo: 0,
    precioCompra: new Prisma.Decimal(0),
    precioVenta: new Prisma.Decimal(0),
    costoPromedio: new Prisma.Decimal(0),
    tasaItbis: new Prisma.Decimal(18),
    itbisVigenteDesde: itbisDesde,
  });

  const prodA1 = await db.producto.create({
    data: productoData(empresaA.id, catA.id, `PA1-${suffix}`),
  });
  const prodA2Only = await db.producto.create({
    data: productoData(empresaA.id, catA.id, `PA2-${suffix}`),
  });
  const prodB1 = await db.producto.create({
    data: productoData(empresaB.id, catB.id, `PB1-${suffix}`),
  });

  const inventarioA1 = await db.inventario.create({
    data: {
      sucursalId: sucursalA1.id,
      productoId: prodA1.id,
      cantidad: new Prisma.Decimal("10.000"),
    },
  });
  const inventarioA2 = await db.inventario.create({
    data: {
      sucursalId: sucursalA2.id,
      productoId: prodA2Only.id,
      cantidad: new Prisma.Decimal("5.000"),
    },
  });
  const inventarioB1 = await db.inventario.create({
    data: {
      sucursalId: sucursalB1.id,
      productoId: prodB1.id,
      cantidad: new Prisma.Decimal("7.000"),
    },
  });

  // --- Active suppliers covering the retention matrix (empresa A) + one for B ---
  const crearProveedor = (
    empresaId: number,
    nombre: string,
    tipoProveedor: "FORMAL" | "INFORMAL",
    tipoPersona: "FISICA" | "JURIDICA",
  ) =>
    db.proveedor.create({
      data: {
        empresaId,
        nombre,
        contacto: nombre,
        telefono: "0",
        tipoProveedor,
        tipoPersona,
      },
    });

  const formalFisica = await crearProveedor(
    empresaA.id,
    `formal-fisica-${suffix}`,
    "FORMAL",
    "FISICA",
  );
  const formalJuridica = await crearProveedor(
    empresaA.id,
    `formal-juridica-${suffix}`,
    "FORMAL",
    "JURIDICA",
  );
  const informalFisica = await crearProveedor(
    empresaA.id,
    `informal-fisica-${suffix}`,
    "INFORMAL",
    "FISICA",
  );
  const informalJuridica = await crearProveedor(
    empresaA.id,
    `informal-juridica-${suffix}`,
    "INFORMAL",
    "JURIDICA",
  );
  const proveedorB = await crearProveedor(
    empresaB.id,
    `prov-b-${suffix}`,
    "FORMAL",
    "JURIDICA",
  );

  // --- Retention configuration for empresa A (wide validity window, percent) ---
  const vigInicio = new Date("2000-01-01T00:00:00.000Z");
  const vigFin = new Date("2099-12-31T23:59:59.000Z");
  const crearConfig = (
    empresaId: number,
    clave: string,
    valor: string,
  ) =>
    db.configuracionEmpresa.create({
      data: {
        empresaId,
        clave,
        valor,
        vigenciaInicio: vigInicio,
        vigenciaFin: vigFin,
        activa: true,
      },
    });

  const cfgIsr15 = await crearConfig(empresaA.id, "RET_ISR_15", "15");
  const cfgIsr2 = await crearConfig(empresaA.id, "RET_ISR_2", "2");
  const cfgItbis100 = await crearConfig(empresaA.id, "RET_ITBIS_100", "100");
  const cfgItbis30 = await crearConfig(empresaA.id, "RET_ITBIS_30", "30");

  // --- F5 sale-date band (audit v2r-11) for empresas A and B ----------------
  // `leerRetroactivoFechaVentaEnTx` hard-fails
  // `RETROACTIVO_FECHA_VENTA_FALTANTE` when this row is absent, so ANY
  // use-case-driven suite in this harness needs it. The VALUE is deliberately
  // WIDE (999) rather than the production default (7): many suites here pin
  // historical sale dates to assert report/margin/retention windows, and the
  // 7-day band is exactly what would break them for no added signal. The real
  // default, the inclusive edges and the B04 regression are proven in
  // `venta-retroactivo.integration.test.ts`, which overrides this row to 7.
  const cfgRetroactivoA = await crearConfig(
    empresaA.id,
    RETROACTIVO_FECHA_VENTA_CLAVE,
    HORIZONTE_LARGO_FIXTURE,
  );
  const cfgRetroactivoB = await crearConfig(
    empresaB.id,
    RETROACTIVO_FECHA_VENTA_CLAVE,
    HORIZONTE_LARGO_FIXTURE,
  );

  // --- ITBIS rate list (feature itbis-tasas-config) for empresas A and B ----
  // Same value the production migration seeds; read by `leerTasasItbisEnTx`.
  await crearConfig(empresaA.id, "TASA_ITBIS", "18,16,0");
  await crearConfig(empresaB.id, "TASA_ITBIS", "18,16,0");

  return {
    empresaA: { id: empresaA.id, codigo: empresaA.codigo },
    empresaB: { id: empresaB.id, codigo: empresaB.codigo },
    sucursalA1: { id: sucursalA1.id },
    sucursalA2: { id: sucursalA2.id },
    sucursalB1: { id: sucursalB1.id },
    usuarios: {
      adminA: { id: adminA.id, nombreUsuario: adminA.nombreUsuario },
      adminB: { id: adminB.id, nombreUsuario: adminB.nombreUsuario },
    },
    productos: {
      prodA1: { id: prodA1.id, codigo: prodA1.codigo },
      prodA2Only: { id: prodA2Only.id, codigo: prodA2Only.codigo },
      prodB1: { id: prodB1.id, codigo: prodB1.codigo },
    },
    inventarios: {
      a1ProdA1: { id: inventarioA1.id },
      a2ProdA2Only: { id: inventarioA2.id },
      b1ProdB1: { id: inventarioB1.id },
    },
    proveedores: {
      formalFisica: { id: formalFisica.id },
      formalJuridica: { id: formalJuridica.id },
      informalFisica: { id: informalFisica.id },
      informalJuridica: { id: informalJuridica.id },
      proveedorB: { id: proveedorB.id },
    },
    retencion: {
      empresaAIds: {
        RET_ISR_15: cfgIsr15.id,
        RET_ISR_2: cfgIsr2.id,
        RET_ITBIS_100: cfgItbis100.id,
        RET_ITBIS_30: cfgItbis30.id,
      },
    },
    retroactivoFechaVenta: {
      empresaAId: cfgRetroactivoA.id,
      empresaBId: cfgRetroactivoB.id,
    },
  };
}
