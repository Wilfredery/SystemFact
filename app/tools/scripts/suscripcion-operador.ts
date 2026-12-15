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
 *   purgar            per-company purge/anonymize (billing PR4, D7): derives the
 *                     access-end instant from the ledger dates (never a stored flag),
 *                     adds the 30-business-day export window (FAIL-CLOSED without
 *                     FERIADO_RD coverage), then anonymizes the company's clients
 *                     through the Ley 172-13 machinery (idempotent, audited; fiscal
 *                     documents, audit/login rows and the provider's own copies are
 *                     NEVER touched). DRY-RUN lists what would be anonymized.
 */

import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { supabaseDatabaseSsl } from "@/lib/supabase-ssl";
import {
  calcularFinPrueba,
  calcularFinVentanaDiasHabiles,
  feriadosCubrenVentana,
} from "@/modules/suscripciones/domain/fechas-suscripcion";
import { derivarFinAccesoParaPurga } from "@/modules/suscripciones/domain/fin-acceso-suscripcion";
import { anonimizarCliente } from "@/modules/cliente/application/anonimizar-cliente";
import { estaAnonimizado } from "@/modules/cliente/domain/anonimizacion";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/infrastructure/registrar-evento.repository";
import { ACCION_AUDITORIA } from "@/modules/auditoria/domain/auditoria";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";

const DIRECT_URL = process.env.DIRECT_URL;
if (DIRECT_URL === undefined || DIRECT_URL === "") {
  console.error("DIRECT_URL is required (the privileged operator connection).");
  process.exit(1);
}

const ssl = supabaseDatabaseSsl(DIRECT_URL);
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: DIRECT_URL, ...(ssl ? { ssl } : {}) }),
});
const CONFIRMAR = process.argv.includes("--confirmar");

/** Render control characters as visible literals so tenant text cannot drive the terminal. */
function textoVisible(valor: string): string {
  return valor.replace(/[\u0000-\u001f\u007f-\u009f]/g, (c) =>
    `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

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
      console.log(`${textoVisible(empresa.codigo)}\t${textoVisible(empresa.nombreComercial)}\t${estado}`);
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

  if (accion === "purgar") {
    const empresaCodigo = arg("empresa");
    const empresa = await db.empresa.findUnique({ where: { codigo: empresaCodigo } });
    if (empresa === null) {
      console.error(`Empresa ${textoVisible(empresaCodigo)} not found.`);
      process.exit(1);
    }

    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_bootstrap', 'true', true)`;

      const abierta = await tx.suscripcion.findFirst({
        where: { empresaId: empresa.id, closedAt: null },
        select: { estado: true, fin: true, trialFin: true, inicio: true },
      });
      // Latest ledger row of ANY type: a RETIRO (withdrawal) nullifies the pending
      // request — the same "open request" semantics the gate reads. A request also
      // governs only within the CURRENT ledger row's lifetime: a renewal supersedes
      // any request made during the previous row (Judgment Day round-2 NEW-1).
      const ultima = await tx.solicitudCancelacion.findFirst({
        where: { empresaId: empresa.id },
        select: { tipo: true, efectivoDesde: true, fechaSolicitada: true },
        orderBy: [{ fechaSolicitada: "desc" }, { id: "desc" }],
      });
      const solicitudPendiente =
        ultima !== null &&
        ultima.tipo === "SOLICITUD" &&
        abierta !== null &&
        ultima.fechaSolicitada.getTime() >= abierta.inicio.getTime()
          ? ultima
          : null;

      const finAcceso = derivarFinAccesoParaPurga({
        solicitudPendiente,
        abierta,
        ahora: new Date(),
      });
      if (finAcceso === null) {
        console.error(
          "Fin de acceso no derivable (sin fechas en la fila abierta, o sin fila — provisioning bug). No se purga nada.",
        );
        process.exit(1);
      }

      const ventanaDias = Number(
        (
          await tx.configuracionPlataforma.findFirstOrThrow({
            where: { clave: "VENTANA_EXPORTACION_DIAS_HABILES", vigenciaHasta: null },
          })
        ).valor,
      );
      const feriados = (
        await tx.feriadoRd.findMany({ select: { fecha: true, nombre: true }, orderBy: { fecha: "asc" } })
      ).map((f) => ({ fecha: f.fecha.toISOString().slice(0, 10), nombre: f.nombre }));

      let finVentana: Date;
      try {
        finVentana = calcularFinVentanaDiasHabiles({
          desde: finAcceso,
          diasHabiles: ventanaDias,
          feriados,
        });
      } catch (error) {
        // Fail-closed (D7): without full holiday-calendar coverage the job never runs.
        console.error(
          `FAIL-CLOSED: calendario sin cobertura para la ventana (${error instanceof Error ? error.message : String(error)}). No se purga nada.`,
        );
        process.exit(1);
      }
      if (!feriadosCubrenVentana(feriados, finVentana)) {
        console.error(
          `FAIL-CLOSED: FERIADO_RD no cubre hasta la ventana (fin de la ventana ${finVentana.toISOString()}). Ejecutá la acción feriado para cargar el calendario del año. No se purga nada.`,
        );
        process.exit(1);
      }

      const ahora = new Date();
      if (ahora < finVentana) {
        console.log(
          `Ventana de exportación abierta hasta ${finVentana.toISOString()} (fin de acceso ${finAcceso.toISOString()}). No se purga nada.`,
        );
        return;
      }

      // Audit rows borrow the target empresa's admin identity — the documented
      // operator-CLI limitation (billing PR2); the motive is the fixed Ley 172-13 one.
      const admin = await tx.usuarioRol.findFirst({
        where: {
          rol: { nombre: "Administrador" },
          usuario: { empresaId: empresa.id, activo: true },
        },
        orderBy: { usuarioId: "asc" },
        select: { usuario: { select: { id: true, sucursalId: true } } },
      });
      if (admin === null) {
        console.error("La empresa no tiene un Administrador activo (audit rows need one). No se purga nada.");
        process.exit(1);
      }
      const ctxPurga = {
        empresaId: empresa.id,
        sucursalId: admin.usuario.sucursalId,
        usuarioId: admin.usuario.id,
        esAdmin: true,
      } as TenantCtx;

      // Unbounded on purpose: the company's own client list IS the unit of work — a
      // cap would silently leave the job half-purged, which is worse than a long
      // operator-run transaction (DRY-RUN first shows the count before --confirmar).
      const clientes = await tx.cliente.findMany({
        where: { empresaId: empresa.id },
        select: {
          id: true,
          nombre: true,
          telefono: true,
          direccion: true,
          activo: true,
          esConsumidorFinal: true,
        },
        orderBy: { id: "asc" },
      });
      const pendientes = clientes.filter(
        (c) => !c.esConsumidorFinal && !estaAnonimizado(c),
      );

      if (!CONFIRMAR) {
        console.log(
          `DRY-RUN: ${pendientes.length} cliente(s) a anonimizar (ventana cerrada el ${finVentana.toISOString()}). Re-run with --confirmar.`,
        );
        for (const c of pendientes) console.log(`  #${c.id} ${textoVisible(c.nombre)}`);
        return;
      }

      let anonimizados = 0;
      let yaAnonimizados = 0;
      const errores: string[] = [];
      for (const c of pendientes) {
        const r = await anonimizarCliente(tx, ctxPurga, { id: c.id });
        if (r.ok) {
          anonimizados += 1;
        } else if (r.code === "CLIENTE_YA_ANONIMIZADO") {
          yaAnonimizados += 1; // idempotency: already anonymized is a no-op, not an error
        } else {
          errores.push(`#${c.id}: ${r.code} — ${textoVisible(r.message)}`);
        }
      }
      // Audit the RUN itself so the log explains the per-client anonymization rows
      // that borrow the target admin identity (documented operator limitation): the
      // empresa-level row names the operator CLI as the actor's context and motive.
      await registrarEventoAuditoriaEnTx(
        tx,
        ctxPurga,
        {
          accion: ACCION_AUDITORIA.ACTUALIZAR,
          entidad: "Empresa",
          idEntidad: empresa.codigo,
          valorAnterior: null,
          valorNuevo: null,
          motivo: `purga-suscripcion.operador: ${anonimizados} anonimizado(s), ${yaAnonimizados} ya estaban`,
        },
      );
      console.log(
        `Purga de ${textoVisible(empresa.codigo)}: ${anonimizados} anonimizado(s), ${yaAnonimizados} ya estaban, ${errores.length} error(es).`,
      );
      for (const e of errores) console.error(e);
      if (errores.length > 0) process.exitCode = 1;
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
      console.error(`Empresa ${textoVisible(empresaCodigo)} not found.`);
      process.exit(1);
    }
    const trialFin = calcularFinPrueba({
      fechaInicioFacturacion: new Date(),
      diasPrueba: dias,
    });
    console.log(`Extendiendo prueba de ${textoVisible(empresaCodigo)}: trialFin=${trialFin.toISOString()}`);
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
    "Unknown action. Use: listar | fecha-inicio | extender-prueba | feriado | param | purgar",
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
