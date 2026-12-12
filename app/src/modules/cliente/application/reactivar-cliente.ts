import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import {
  validarLimitesCredito,
  validarReglasCredito,
  type Cliente,
  type ClienteResult,
} from "../domain/cliente";
import { estaAnonimizado } from "../domain/anonimizacion";
import {
  CLIENTE_IDENTIFICACION_DUPLICADA,
  ClienteDomainError,
  messageFor,
  type ClienteErrorCode,
} from "../domain/errors";
import {
  clienteByIdEnEmpresa,
  existeIdentificacionFiscalEnEmpresa,
  reactivarClienteEnTx,
  registrarAuditClienteEnTx,
} from "../infrastructure/cliente-repository";

export interface ReactivarClienteInput {
  readonly id: number;
  /** Row version the admin saw (from the DTO); the write is locked on it. */
  readonly version: number;
}

export type ReactivarClienteResult = ClienteResult<Cliente>;

/** Fixed audit reason (no enum migration, V2-8); never carries personal data. */
export const MOTIVO_AUDITORIA_REACTIVACION = "cliente.reactivado";

function buildError(
  code: ClienteErrorCode,
): { ok: false; code: ClienteErrorCode; message: string } {
  return { ok: false, code, message: messageFor(code) };
}

/**
 * Credit invariants were enforced at every write, so a failure here can only
 * come from legacy data: refuse with the specific code and change nothing (V2-2,
 * no silent reset of credit settings). Only known domain violations are mapped;
 * anything else is a defect and propagates.
 */
function validarCreditoParaReactivar(actual: Cliente): ClienteErrorCode | null {
  try {
    validarLimitesCredito({
      limiteCredito: actual.limiteCredito,
      plazoCreditoDias: actual.plazoCreditoDias,
    });
    validarReglasCredito({
      creditoHabilitado: actual.creditoHabilitado,
      limiteCredito: actual.limiteCredito,
      tipoCliente: actual.tipoCliente,
      identificacionFiscal: actual.identificacionFiscal,
    });
    return null;
  } catch (err) {
    if (err instanceof ClienteDomainError) return err.code;
    throw err;
  }
}

/**
 * Reactivation of a deactivated client (PR4 design v2, V2-2…V2-5). Order
 * guarantees zero mutation and zero audit on every failure:
 *   1. tenant row load (foreign id → CLIENTE_NO_ENCONTRADO);
 *   2. Consumidor Final is protected;
 *   3. already active → CLIENTE_YA_ACTIVO (idempotent, the UI treats it as done);
 *   4. anonymized → CLIENTE_YA_ANONIMIZADO (Ley 172-13, irreversible);
 *   5. credit rules on the reactivated state (legacy data only);
 *   6. duplicate active fiscal-ID pre-probe, self excluded;
 *   7. optimistic write `{id, empresaId, activo:false, version, !CF}` bumping
 *      version. A matched-nothing write is re-read and classified (already
 *      active / anonymized / conflict). The partial-unique P2002 is only a race
 *      backstop and returns immediately: the transaction is aborted, so no
 *      query and no audit may follow it;
 *   8. one ACTUALIZAR audit row, motivo `cliente.reactivado`, field names only.
 * Admin-only authorization is enforced by the action inside the same transaction.
 */
export async function reactivarCliente(
  tx: PrismaTx,
  ctx: TenantCtx,
  input: ReactivarClienteInput,
): Promise<ReactivarClienteResult> {
  const actual = await clienteByIdEnEmpresa(tx, ctx.empresaId, input.id);
  if (actual === null) return buildError("CLIENTE_NO_ENCONTRADO");
  if (actual.esConsumidorFinal) {
    return buildError("CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO");
  }
  if (actual.activo) return buildError("CLIENTE_YA_ACTIVO");
  if (estaAnonimizado(actual)) return buildError("CLIENTE_YA_ANONIMIZADO");

  const errorCredito = validarCreditoParaReactivar(actual);
  if (errorCredito !== null) return buildError(errorCredito);

  if (actual.identificacionFiscal !== null) {
    const duplicado = await existeIdentificacionFiscalEnEmpresa(
      tx,
      ctx.empresaId,
      actual.identificacionFiscal,
      input.id,
    );
    if (duplicado) return buildError(CLIENTE_IDENTIFICACION_DUPLICADA);
  }

  let escritura: { reactivado: boolean };
  try {
    escritura = await reactivarClienteEnTx(
      tx,
      ctx.empresaId,
      input.id,
      input.version,
    );
  } catch (err) {
    if (
      err instanceof ClienteDomainError &&
      err.code === CLIENTE_IDENTIFICACION_DUPLICADA
    ) {
      return buildError(CLIENTE_IDENTIFICACION_DUPLICADA);
    }
    throw err;
  }

  if (!escritura.reactivado) {
    const actualizado = await clienteByIdEnEmpresa(tx, ctx.empresaId, input.id);
    if (actualizado !== null && actualizado.activo) {
      return buildError("CLIENTE_YA_ACTIVO");
    }
    if (actualizado !== null && estaAnonimizado(actualizado)) {
      return buildError("CLIENTE_YA_ANONIMIZADO");
    }
    return buildError("CONCURRENCIA_CONFLICTO");
  }

  const reactivado = await clienteByIdEnEmpresa(tx, ctx.empresaId, input.id);
  if (reactivado === null) return buildError("CLIENTE_NO_ENCONTRADO");

  // ACTUALIZAR + fixed motivo: no enum migration (V2-8). The repository keeps
  // only the field NAMES, so the stored payload is {"activo":null}.
  await registrarAuditClienteEnTx(
    tx,
    ctx,
    "ACTUALIZAR",
    input.id,
    { activo: false },
    { activo: true },
    MOTIVO_AUDITORIA_REACTIVACION,
  );

  return { ok: true, data: reactivado };
}
