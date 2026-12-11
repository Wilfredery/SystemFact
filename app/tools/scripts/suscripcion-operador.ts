/**
 * suscripcion-operador.ts — the operator bootstrap CLI for the subscription lifecycle
 * (odd/tasks/billing-feature.md v4 D4, billing PR2). Runs OUTSIDE the app, as the
 * operator context (DIRECT_URL, privileged role), in transactions with the bootstrap GUC
 * set explicitly.
 *
 * Usage (DIRECT_URL required; DRY-RUN by default, pass --confirmar to write):
 *   npx tsx tools/scripts/suscripcion-operador.ts listar
 *   npx tsx tools/scripts/suscripcion-operador.ts fecha-inicio --fecha 2027-01-01 [--confirmar]
 *   npx tsx tools/scripts/suscripcion-operador.ts extender-prueba --empresa DEMO --dias 30 [--confirmar]
 *   npx tsx tools/scripts/suscripcion-operador.ts feriado --fecha 2027-01-01 --nombre "Año Nuevo" [--confirmar]
 *   npx tsx tools/scripts/suscripcion-operador.ts param --clave URL_CHECKOUT_MENSUAL --valor "https://buy.paddle.com/..." [--confirmar]
 *
 * What each action does:
 *   listar            every empresa with its open subscription state (read-only).
 *   fecha-inicio      sets FECHA_INICIO_FACTURACION and anchors every open PRUEBA row's
 *                     trialFin to that date + DIAS_PRUEBA (close + new ledger row) — this
 *                     is the moment the billing gate ACTIVATES. Reversible by re-running
 *                     with another date (new ledger rows, never edits).
 *   extender-prueba   closes the open PRUEBA row and opens a new one with
 *                     trialFin = now + dias (per-empresa grandfathering).
 *   feriado           adds one day to FERIADO_RD (the purge job is fail-closed without
 *                     calendar coverage).
 *   param             sets/updates a platform parameter (e.g. the Paddle checkout URLs).
 */

import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { calcularFinPrueba } from "@/modules/suscripciones/domain/fechas-suscripcion";

const DIRECT_URL = process.env.DIRECT_URL;
if (DIRECT_URL === undefined || DIRECT_URL === "") {
  console.error("DIRECT_URL is required (the privileged operator connection).");
  process.exit(1);
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: DIRECT_URL }) });
const CONFIRMAR = process.argv.includes("--confirmar");

function arg(valor: string): string {
  const indice = process.argv.indexOf(`--${valor}`);
  if (indice === -1 || process.argv[indice + 1] === undefined) {
    console.error(`Missing --${valor} <value>.`);
    process.exit(1);
  }
  return process.argv[indice + 1] as string;
}

const accion = process.argv[2];

async function principal(): Promise<void> {
  if (accion === "listar") {
    const empresas = await db.empresa.findMany({
      select: {
        codigo: true,
        nombreComercial: true,
        suscripciones: {
          where: { closedAt: null },
          select: { estado: true, plan: true, trialFin: true, fin: true },
        },
      },
    });
    for (const empresa of empresas) {
      const abierta = empresa.suscripciones[0];
      const estado = abierta === undefined
        ? "SIN FILA (provisioning bug — run the backfill)"
        : `${abierta.estado}${abierta.trialFin !== null ? ` (prueba hasta ${abierta.trialFin.toISOString()})` : ""}${abierta.fin !== null ? ` (fin ${abierta.fin.toISOString()})` : ""}`;
      console.log(`${empresa.codigo}\t${empresa.nombreComercial}\t${estado}`);
    }
    return;
  }

  if (accion === "fecha-inicio") {
    const fecha = arg("fecha");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      console.error("--fecha must be an ISO calendar date (yyyy-MM-dd).");
      process.exit(1);
    }
    const dias = Number(
      (await db.configuracionPlataforma.findFirstOrThrow({
        where: { clave: "DIAS_PRUEBA", vigenciaHasta: null },
      })).valor,
    );
    const trialFin = calcularFinPrueba({ fechaInicioFacturacion: fecha, diasPrueba: dias });
    console.log(`Activando facturación: FECHA_INICIO_FACTURACION=${fecha}, trialFin=${trialFin.toISOString()}`);

    if (!CONFIRMAR) {
      console.log("DRY-RUN: re-run with --confirmar to apply.");
      return;
    }
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
      const previa = await tx.configuracionPlataforma.findFirst({
        where: { clave: "FECHA_INICIO_FACTURACION", vigenciaHasta: null },
      });
      if (previa !== null) {
        await tx.configuracionPlataforma.update({
          where: { id: previa.id },
          data: { vigenciaHasta: new Date() },
        });
      }
      await tx.configuracionPlataforma.create({
        data: { clave: "FECHA_INICIO_FACTURACION", valor: fecha, tipo: "FECHA" },
      });

      const abiertas = await tx.suscripcion.findMany({ where: { closedAt: null, estado: "PRUEBA" } });
      for (const abierta of abiertas) {
        await tx.suscripcion.update({ where: { id: abierta.id }, data: { closedAt: new Date() } });
        await tx.suscripcion.create({
          data: {
            empresaId: abierta.empresaId,
            estado: "PRUEBA",
            inicio: new Date(),
            trialFin,
          },
        });
      }
      console.log(`Aplicado: ${abiertas.length} prueba(s) re-anclada(s) a ${trialFin.toISOString()}.`);
    });
    return;
  }

  if (accion === "extender-prueba") {
    const empresaCodigo = arg("empresa");
    const dias = Number(arg("dias"));
    if (!Number.isFinite(dias) || dias < 1) {
      console.error("--dias must be a positive number.");
      process.exit(1);
    }
    const empresa = await db.empresa.findUnique({ where: { codigo: empresaCodigo } });
    if (empresa === null) {
      console.error(`Empresa ${empresaCodigo} not found.`);
      process.exit(1);
    }
    const trialFin = calcularFinPrueba({
      fechaInicioFacturacion: new Date(),
      diasPrueba: dias,
    });
    console.log(`Extendiendo prueba de ${empresaCodigo}: trialFin=${trialFin.toISOString()}`);
    if (!CONFIRMAR) {
      console.log("DRY-RUN: re-run with --confirmar to apply.");
      return;
    }
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
      const abierta = await tx.suscripcion.findFirst({
        where: { empresaId: empresa.id, closedAt: null },
      });
      if (abierta === null) {
        console.error("No open subscription row (provisioning bug). Nothing done.");
        process.exit(1);
      }
      await tx.suscripcion.update({ where: { id: abierta.id }, data: { closedAt: new Date() } });
      await tx.suscripcion.create({
        data: {
          empresaId: empresa.id,
          estado: "PRUEBA",
          inicio: new Date(),
          trialFin,
        },
      });
    });
    console.log("Aplicado.");
    return;
  }

  if (accion === "feriado") {
    const fecha = arg("fecha");
    const nombre = arg("nombre");
    console.log(`Feriado ${fecha} — ${nombre}`);
    if (!CONFIRMAR) {
      console.log("DRY-RUN: re-run with --confirmar to apply.");
      return;
    }
    await db.feriadoRd.create({ data: { fecha: new Date(`${fecha}T12:00:00Z`), nombre } });
    console.log("Aplicado.");
    return;
  }

  if (accion === "param") {
    const clave = arg("clave");
    const valor = arg("valor");
    console.log(`Parámetro ${clave} = ${valor}`);
    if (!CONFIRMAR) {
      console.log("DRY-RUN: re-run with --confirmar to apply.");
      return;
    }
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;
      const previa = await tx.configuracionPlataforma.findFirst({
        where: { clave, vigenciaHasta: null },
      });
      if (previa !== null) {
        await tx.configuracionPlataforma.update({
          where: { id: previa.id },
          data: { vigenciaHasta: new Date() },
        });
      }
      const tipo = clave.startsWith("URL_") ? "TEXTO" : "DECIMAL";
      await tx.configuracionPlataforma.create({
        data: { clave, valor, tipo },
      });
    });
    console.log("Aplicado.");
    return;
  }

  console.error(
    "Unknown action. Use: listar | fecha-inicio | extender-prueba | feriado | param",
  );
  process.exit(1);
}

principal()
  .then(() => db.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await db.$disconnect();
    process.exit(1);
  });
