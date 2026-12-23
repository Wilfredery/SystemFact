/**
 * Application use case — save the empresa's allowed ITBIS rate list
 * (feature itbis-tasas-edit, S2/S3).
 *
 * History-preserving save: the CURRENT active `TASA_ITBIS` row's window is
 * CLOSED at the change instant and a NEW row opens from that instant
 * (`vigenciaFin` far-future). Nothing retroactive: documents frozen before the
 * change keep their stored rates, and past windows remain readable.
 * Idempotent: saving the same set again is a no-op (no new row, no audit).
 *
 * Concurrency: the EMPRESA row lock (shared tenant-infrastructure helper,
 * hardening slice C3 design D12) is taken at the TOP of the use case, BEFORE
 * the current-row read: the only unique is `(empresaId, clave,
 * vigenciaInicio)` — there is no single-open-window constraint — so without
 * the pre-read lock two concurrent FIRST saves could both read `null` and
 * insert two open windows at different instants. The blocked writer
 * re-evaluates the committed state after the lock and takes the normal
 * close-and-reopen path. The close is a version-checked `updateMany`
 * (optimistic locking); a lost race returns `TEN_CONCURRENCIA_CONFLICTO` so
 * the UI reloads and the user retries explicitly. The new row's
 * `vigenciaInicio` steps forward 1 ms past any existing row with the same
 * instant (two edits in the same millisecond), so the compound unique never
 * fires for this path.
 *
 * Authorization: Administrador only, enforced by the HTTP action (role check
 * inside the tenant transaction) and independently by the RLS policy
 * `configempresa_insert/update` (migration
 * 20261116100000_configempresa_writes_admin_only).
 */

import { Decimal } from "decimal.js";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "../domain/tenant";
import {
  TEN_CONCURRENCIA_CONFLICTO,
  TEN_OPS_NO_AUTORIZADO,
  TEN_TASA_ITBIS_EN_USO,
  TEN_TASA_ITBIS_INVALIDA,
  mensajeTasaItbisEnUso,
  messageFor,
  type TenantErrorCode,
} from "../domain/errors";
import { registrarEventoAuditoriaEnTx } from "@/modules/auditoria/application/auditoria-write-port";
import {
  ACCION_AUDITORIA,
} from "@/modules/auditoria/domain/auditoria";
import { parsearListaTasasItbis } from "@/shared/domain/tasas-itbis";
import {
  cerrarVentanaTasaItbisEnTx,
  crearFilaTasaItbisEnTx,
  leerTasaItbisConfigEnTx,
  leerTasasItbisEnUsoEnTx,
  vigenciaInicioLibreTasaItbisEnTx,
  type FilaTasaItbisConfig,
} from "../infrastructure/administracion-config-repository";
import { bloquearEmpresaEnTx } from "../infrastructure/empresa-lock";

export interface TasaItbisGuardada {
  readonly valor: string;
  readonly vigenciaInicio: string;
  readonly cambioAplicado: boolean;
}

export type GuardarTasasItbisResultado =
  | { readonly ok: true; readonly data: TasaItbisGuardada }
  | { readonly ok: false; readonly code: TenantErrorCode; readonly message: string };

/**
 * Save the submitted rate list for the session empresa. `valor` is the RAW
 * comma string (the UI sends what the accountant confirmed); it must parse
 * through the SHARED parser (`parsearListaTasasItbis`) — the same grammar the
 * validators consume — and it is stored in the parser's canonical spelling.
 */
export async function guardarTasasItbis(
  tx: PrismaTx,
  ctx: TenantCtx,
  valor: string,
  ahora: Date = new Date(),
): Promise<GuardarTasasItbisResultado> {
  const parseo = parsearListaTasasItbis(valor);
  if (!parseo.ok) {
    return {
      ok: false,
      code: TEN_TASA_ITBIS_INVALIDA,
      message: messageFor(TEN_TASA_ITBIS_INVALIDA),
    };
  }
  const valorNuevo = parseo.tasas.join(",");

  // Serialize BEFORE the read (design D12): the FIRST save has no row to
  // lock, so the empresa row is the anchor; the loser's `actual` read below
  // runs after the winner committed and sees exactly one open window. A pure
  // parse failure never reaches the lock (zero writes, zero waiting).
  await bloquearEmpresaEnTx(tx, ctx.empresaId);

  const actual: FilaTasaItbisConfig | null = await leerTasaItbisConfigEnTx(
    tx,
    ctx.empresaId,
    ahora,
  );

  // Idempotent no-op: the same SET is already active (order-insensitive —
  // the stored order is display/config order; membership is what matters).
  const claveDe = (tasas: readonly string[]) =>
    [...tasas].sort((a, b) => new Decimal(a).comparedTo(new Decimal(b))).join(",");
  if (actual !== null) {
    const parseoActual = parsearListaTasasItbis(actual.valor);
    if (parseoActual.ok && claveDe(parseoActual.tasas) === claveDe(parseo.tasas)) {
      return {
        ok: true,
        data: {
          valor: valorNuevo,
          vigenciaInicio: actual.vigenciaInicio.toISOString(),
          cambioAplicado: false,
        },
      };
    }
  }

  // Removing a rate: blocked while ACTIVE products still use it (audit PR-7 S2).
  // Nothing is written; the product rate must be changed first.
  if (actual !== null) {
    const parseoActual = parsearListaTasasItbis(actual.valor);
    const quitadas = parseoActual.ok
      ? parseoActual.tasas.filter((t) => !parseo.tasas.some((n) => new Decimal(n).eq(t)))
      : [];
    if (quitadas.length > 0) {
      const enUso = await leerTasasItbisEnUsoEnTx(tx, ctx.empresaId);
      const mensajes: string[] = [];
      for (const tasa of quitadas) {
        const productos = enUso
          .filter((g) => new Decimal(g.tasaItbis).eq(tasa))
          .reduce((suma, g) => suma + g.productos, 0);
        if (productos > 0) {
          mensajes.push(mensajeTasaItbisEnUso(productos, new Decimal(tasa).toString()));
        }
      }
      if (mensajes.length > 0) {
        return {
          ok: false,
          code: TEN_TASA_ITBIS_EN_USO,
          message: mensajes.join("; "),
        };
      }
    }
  }

  // 1. Close the current row's window at the change instant (optimistic lock).
  // Prisma access stays in the repository (ADR-013); a zero-row update is
  // either a lost race or an authorization denial, and the repository result
  // distinguishes them (row still there UNCHANGED = RLS hid it: permission).
  if (actual !== null) {
    const cierre = await cerrarVentanaTasaItbisEnTx(tx, ctx.empresaId, actual, ahora);
    if (cierre === "no_autorizado") {
      return {
        ok: false,
        code: TEN_OPS_NO_AUTORIZADO,
        message: messageFor(TEN_OPS_NO_AUTORIZADO),
      };
    }
    if (cierre === "conflicto") {
      return {
        ok: false,
        code: TEN_CONCURRENCIA_CONFLICTO,
        message: messageFor(TEN_CONCURRENCIA_CONFLICTO),
      };
    }
  }

  // 2. Open the new row from the change instant (never collides with history);
  // the free-instant pick is ONE query in the repository (no loop).
  const vigenciaInicio = await vigenciaInicioLibreTasaItbisEnTx(tx, ctx.empresaId, ahora);
  let creada: { id: number };
  try {
    creada = await crearFilaTasaItbisEnTx(tx, ctx.empresaId, valorNuevo, vigenciaInicio);
  } catch (err) {
    // Defensive: the +1 ms stepping makes a collision practically
    // impossible, but a raw P2002 must never reach the client as an
    // internal Prisma error.
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      return {
        ok: false,
        code: TEN_CONCURRENCIA_CONFLICTO,
        message: messageFor(TEN_CONCURRENCIA_CONFLICTO),
      };
    }
    throw err;
  }

  // 3. One audit row for the change (company-wide, per the Sucursal pattern).
  await registrarEventoAuditoriaEnTx(tx, ctx, {
    accion: ACCION_AUDITORIA.ACTUALIZAR,
    entidad: "ConfiguracionEmpresa",
    idEntidad: String(creada.id),
    sucursalId: null,
    valorAnterior: actual === null ? null : actual.valor,
    valorNuevo: valorNuevo,
  });

  return {
    ok: true,
    data: {
      valor: valorNuevo,
      vigenciaInicio: vigenciaInicio.toISOString(),
      cambioAplicado: true,
    },
  };
}
