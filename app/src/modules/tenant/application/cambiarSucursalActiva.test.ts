import { readFileSync } from "node:fs";
import path from "node:path";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { cambiarSucursalActiva } from "./cambiarSucursalActiva";
import {
  TEN_OPS_NO_AUTORIZADO,
  TEN_SUCURSAL_NO_VALIDA,
  TEN_ULTIMO_ADMINISTRADOR,
  messageFor,
} from "../domain/errors";

jest.mock("../infrastructure/repo-sucursal", () => ({
  liberarSucursalActivaEnTx: jest.fn(),
  activarSucursalEnTx: jest.fn(),
  leerSucursalActivaConBloqueoEnTx: jest.fn(),
  reescribirSucursalUsuarioEnTx: jest.fn(),
}));
jest.mock("../infrastructure/usuario-gestion-repository", () => ({
  contarAdministradoresActivosDeSucursalEnTx: jest.fn(),
}));

import {
  activarSucursalEnTx,
  liberarSucursalActivaEnTx,
  leerSucursalActivaConBloqueoEnTx,
  reescribirSucursalUsuarioEnTx,
} from "../infrastructure/repo-sucursal";
import { contarAdministradoresActivosDeSucursalEnTx } from "../infrastructure/usuario-gestion-repository";

const ctx: TenantCtx = {
  empresaId: 1,
  sucursalId: 100,
  usuarioId: 7,
  esAdmin: true,
};

const ports = {
  liberar: liberarSucursalActivaEnTx as jest.Mock,
  activar: activarSucursalEnTx as jest.Mock,
  leer: leerSucursalActivaConBloqueoEnTx as jest.Mock,
  reescribir: reescribirSucursalUsuarioEnTx as jest.Mock,
  contar: contarAdministradoresActivosDeSucursalEnTx as jest.Mock,
};

function makeTx(): PrismaTx {
  return {} as unknown as PrismaTx;
}

describe("cambiarSucursalActiva", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    ports.contar.mockResolvedValue(2);
  });

  it("TEN-SWITCH-04-C: non-admin denied before any read or write", async () => {
    const result = await cambiarSucursalActiva(
      { ...ctx, esAdmin: false },
      { sucursalId: 101 },
      makeTx(),
    );

    expect(result).toEqual({
      ok: false,
      code: TEN_OPS_NO_AUTORIZADO,
      message: messageFor(TEN_OPS_NO_AUTORIZADO),
    });
    expect(ports.leer).not.toHaveBeenCalled();
    expect(ports.reescribir).not.toHaveBeenCalled();
  });

  it("TEN-SWITCH-04-E: re-confirming the current branch is a no-op success — no write, no read", async () => {
    const result = await cambiarSucursalActiva(
      ctx,
      { sucursalId: ctx.sucursalId },
      makeTx(),
    );

    expect(result).toEqual({ ok: true });
    expect(ports.leer).not.toHaveBeenCalled();
    expect(ports.reescribir).not.toHaveBeenCalled();
  });

  it("TEN-SWITCH-04-B/D: foreign-empresa AND inactive targets share ONE stable code", async () => {
    ports.leer.mockResolvedValue(null);

    const result = await cambiarSucursalActiva(ctx, { sucursalId: 999 }, makeTx());

    expect(result).toEqual({
      ok: false,
      code: TEN_SUCURSAL_NO_VALIDA,
      message: messageFor(TEN_SUCURSAL_NO_VALIDA),
    });
    expect(ports.reescribir).not.toHaveBeenCalled();
  });

  it("TEN-SWITCH-04-A: happy path validates target then rewrites Usuario.sucursalId (version++, D1)", async () => {
    ports.leer.mockResolvedValue({ id: 101 });
    ports.reescribir.mockResolvedValue(true);
    const tx = makeTx();

    const result = await cambiarSucursalActiva(ctx, { sucursalId: 101 }, tx);

    expect(result).toEqual({ ok: true });
    expect(ports.leer).toHaveBeenCalledWith(tx, ctx.empresaId, 101);
    // One row, one rewrite; the version bump lives INSIDE the port.
    expect(ports.reescribir).toHaveBeenCalledTimes(1);
    // empresaId is pinned in the write itself (defense in depth), not only by RLS.
    expect(ports.reescribir).toHaveBeenCalledWith(tx, ctx.empresaId, ctx.usuarioId, 101);
  });

  it("TEN-SWITCH-04-A: GUC blank → rewrite → re-pin target, all inside the wrapper's tx", async () => {
    ports.leer.mockResolvedValue({ id: 101 });
    ports.reescribir.mockResolvedValue(true);
    const tx = makeTx();

    await cambiarSucursalActiva(ctx, { sucursalId: 101 }, tx);

    const order = [
      ports.liberar.mock.invocationCallOrder[0],
      ports.reescribir.mock.invocationCallOrder[0],
      ports.activar.mock.invocationCallOrder[0],
    ];
    expect(order[0]).toBeLessThan(order[1]);
    expect(order[1]).toBeLessThan(order[2]);
    expect(ports.activar).toHaveBeenCalledWith(tx, 101);
  });

  it.each([0, 1])(
    "X-3ee1e98be9: refuses to leave the source branch with %i active administrators (TEN_ULTIMO_ADMINISTRADOR)",
    async (administradoresOrigen) => {
      ports.leer.mockResolvedValue({ id: 101 });
      ports.contar.mockResolvedValue(administradoresOrigen);
      const tx = makeTx();

      const result = await cambiarSucursalActiva(ctx, { sucursalId: 101 }, tx);

      expect(result).toEqual({
        ok: false,
        code: TEN_ULTIMO_ADMINISTRADOR,
        message: messageFor(TEN_ULTIMO_ADMINISTRADOR),
      });
      expect(ports.contar).toHaveBeenCalledWith(
        tx,
        ctx.empresaId,
        ctx.sucursalId,
        ["Administrador"],
      );
      expect(ports.reescribir).not.toHaveBeenCalled();
      expect(ports.activar).not.toHaveBeenCalled();
    },
  );

  it("allows the switch when another active administrator remains on the source branch", async () => {
    ports.leer.mockResolvedValue({ id: 101 });
    ports.contar.mockResolvedValue(2);
    ports.reescribir.mockResolvedValue(true);
    const tx = makeTx();

    const result = await cambiarSucursalActiva(ctx, { sucursalId: 101 }, tx);

    expect(result).toEqual({ ok: true });
    expect(ports.contar).toHaveBeenCalledWith(tx, ctx.empresaId, ctx.sucursalId, [
      "Administrador",
    ]);
    expect(ports.reescribir).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the verified rewrite touches no row: typed denial, target branch never pinned", async () => {
    ports.leer.mockResolvedValue({ id: 101 });
    ports.reescribir.mockResolvedValue(false);

    const result = await cambiarSucursalActiva(ctx, { sucursalId: 101 }, makeTx());

    expect(result).toEqual({
      ok: false,
      code: TEN_OPS_NO_AUTORIZADO,
      message: messageFor(TEN_OPS_NO_AUTORIZADO),
    });
    expect(ports.activar).not.toHaveBeenCalled();
  });

  it("the switch path performs ZERO audit writes (no auditoria port referenced)", async () => {
    // Contract guard: the use case source must not reference the auditoria
    // write port — the branch change is NOT re-authentication (REQ-AUTH-AUD-001).
    const source = readFileSync(
      path.join(__dirname, "cambiarSucursalActiva.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/auditoria|registrarEvento/i);
  });
});
