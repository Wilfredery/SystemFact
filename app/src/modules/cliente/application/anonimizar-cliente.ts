import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { conSucursalAmpliadaEnTx } from "@/modules/tenant/infrastructure/widen-sucursal-guc";
import {
  saldoClientePort,
  type SaldoClientePort,
} from "@/modules/cobros/application/saldo-cliente-port";
import type { ClienteResult } from "../domain/cliente";
import {
  MOTIVO_AUDITORIA_ANONIMIZACION,
  esAnonimizable,
  estaAnonimizado,
  planificarAnonimizacion,
  type ModoAnonimizacion,
} from "../domain/anonimizacion";
import { messageFor, type ClienteErrorCode } from "../domain/errors";
import {
  anonimizarClienteEnTx,
  bloquearClienteParaAnonimizarEnTx,
  clienteByIdEnEmpresa,
  registrarAuditClienteEnTx,
  tieneDocumentosFiscalesEnTx,
} from "../infrastructure/cliente-repository";

export interface AnonimizarClienteInput {
  readonly id: number;
}

export type AnonimizarClienteOutput = {
  readonly id: number;
  readonly modo: ModoAnonimizacion;
  /** Personal fields kept because fiscal documents read them live. */
  readonly conservados: readonly string[];
};

export type AnonimizarClienteResult = ClienteResult<AnonimizarClienteOutput>;

function buildError(
  code: ClienteErrorCode,
): { ok: false; code: ClienteErrorCode; message: string } {
  return { ok: false, code, message: messageFor(code) };
}

/**
 * Ley 172-13 anonymization (data-lifecycle S2/S7). Order guarantees zero
 * mutation and zero audit on failure:
 *   1. tenant row load (foreign id → CLIENTE_NO_ENCONTRADO);
 *   2. Consumidor Final is protected (CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO);
 *   3. already anonymized → CLIENTE_YA_ANONIMIZADO (no write, no audit);
 *   4. row lock (FOR UPDATE), then the fiscal-document probe decides COMPLETA vs PARCIAL (pure domain plan);
 *      both probes (documents + balance) read COMPANY-WIDE in one widen scope (L8: another
 *      branch's documents must count), restored before the write and the audit;
 *   5. PARCIAL only (V2-7): a pending derived balance, read through the cobros
 *      `SaldoClientePort` (canonical ADR-017 query), refuses with
 *      CLIENTE_TIENE_SALDO_PENDIENTE; a client with no fiscal document cannot
 *      owe anything, so COMPLETA never reads a balance;
 *   6. optimistic `version` write; a lost race → CONCURRENCIA_CONFLICTO;
 *   7. one audit row with field NAMES only and a fixed reason (S3).
 * Admin-only authorization is enforced by the action inside the same transaction.
 */
export async function anonimizarCliente(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: AnonimizarClienteInput,
  saldoPort: SaldoClientePort = saldoClientePort,
): Promise<AnonimizarClienteResult> {
  const actual = await clienteByIdEnEmpresa(tx, ctx.empresaId, input.id);
  if (actual === null) return buildError("CLIENTE_NO_ENCONTRADO");
  if (!esAnonimizable(actual)) {
    return buildError("CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO");
  }
  if (estaAnonimizado(actual)) return buildError("CLIENTE_YA_ANONIMIZADO");

  // Lock the row BEFORE counting documents: a concurrent sale holds FOR SHARE
  // on it, so the count below cannot miss a just-saved sale.
  if (!(await bloquearClienteParaAnonimizarEnTx(tx, ctx.empresaId, input.id))) {
    return buildError("CLIENTE_NO_ENCONTRADO");
  }
  // L8: documents of the client can live in ANOTHER branch. ONE company-wide read scope
  // covers BOTH probes (documents + derived balance); nothing else runs on the tx while it
  // is widened. The write and the audit below run AFTER the restore, under the acting branch.
  const { conDocumentos, conSaldo } = await conSucursalAmpliadaEnTx(
    tx,
    ctx,
    async (txAmplia) => {
      const hayDocumentos = await tieneDocumentosFiscalesEnTx(
        txAmplia,
        ctx.empresaId,
        input.id,
      );
      const hayDeuda =
        hayDocumentos &&
        (await saldoPort.tieneSaldoPendiente(txAmplia, ctx, input.id));
      return { conDocumentos: hayDocumentos, conSaldo: hayDeuda };
    },
  );
  if (conSaldo) return buildError("CLIENTE_TIENE_SALDO_PENDIENTE");
  const plan = planificarAnonimizacion(conDocumentos);

  const { anonimizado } = await anonimizarClienteEnTx(
    tx,
    ctx.empresaId,
    input.id,
    actual.version,
    plan.patch,
  );
  if (!anonimizado) return buildError("CONCURRENCIA_CONFLICTO");

  const campos: Record<string, null> = {};
  for (const campo of plan.campos) campos[campo] = null;
  await registrarAuditClienteEnTx(
    tx,
    ctx,
    "ACTUALIZAR",
    input.id,
    campos,
    campos,
    MOTIVO_AUDITORIA_ANONIMIZACION,
  );

  return {
    ok: true,
    data: { id: input.id, modo: plan.modo, conservados: plan.conservados },
  };
}
