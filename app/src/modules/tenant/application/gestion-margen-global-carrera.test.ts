/**
 * Race regression — first saves of the global margin where the LOSER of the
 * advisory lock has the EARLIER `ahora` (captured before the lock wait). The
 * repository is an in-memory fake with the real read semantics: the validity
 * read is bounded by `ahora`, the write-path read is not.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "../domain/tenant";
import { guardarMargenGlobal } from "./gestion-margen-global";

interface FilaFake {
  id: number;
  valor: string;
  vigenciaInicio: Date;
  vigenciaFin: Date;
  activa: boolean;
  version: number;
}

const mockEstado: { filas: FilaFake[]; seq: number } = { filas: [], seq: 0 };

jest.mock("../infrastructure/administracion-config-repository", () => {
  const nuevaPrimero = () =>
    [...mockEstado.filas].sort((a, b) => b.vigenciaInicio.getTime() - a.vigenciaInicio.getTime());
  const vista = (f: FilaFake | undefined) => (f === undefined ? null : { ...f });
  return {
    bloquearMargenGlobalEnTx: jest.fn(async () => undefined),
    leerMargenGlobalConfigEnTx: jest.fn(async (_tx: unknown, _e: number, ahora: Date) =>
      vista(
        nuevaPrimero().find(
          (f) => f.activa && f.vigenciaInicio <= ahora && f.vigenciaFin >= ahora,
        ),
      ),
    ),
    leerMargenGlobalVigenteParaEscrituraEnTx: jest.fn(async () =>
      vista(nuevaPrimero().find((f) => f.activa)),
    ),
    cerrarVentanaMargenGlobalEnTx: jest.fn(
      async (_tx: unknown, _e: number, fila: { id: number; version: number }, ahora: Date, inactivar: boolean) => {
        const f = mockEstado.filas.find((x) => x.id === fila.id && x.version === fila.version);
        if (f === undefined) return "conflicto";
        f.vigenciaFin = ahora;
        if (inactivar) f.activa = false;
        f.version += 1;
        return "cerrada";
      },
    ),
    vigenciaInicioLibreMargenGlobalEnTx: jest.fn(async (_tx: unknown, _e: number, deseado: Date) => {
      const mayor = mockEstado.filas
        .filter((f) => f.vigenciaInicio >= deseado)
        .sort((a, b) => b.vigenciaInicio.getTime() - a.vigenciaInicio.getTime())[0];
      return mayor === undefined ? deseado : new Date(mayor.vigenciaInicio.getTime() + 1);
    }),
    siguienteVersionMargenGlobalEnTx: jest.fn(async () =>
      mockEstado.filas.reduce((m, f) => Math.max(m, f.version), 0) + 1,
    ),
    crearFilaMargenGlobalEnTx: jest.fn(
      async (_tx: unknown, _e: number, valor: string, vigenciaInicio: Date, version: number) => {
        const f = {
          id: ++mockEstado.seq,
          valor,
          vigenciaInicio,
          vigenciaFin: new Date("2099-12-31T23:59:59.000Z"),
          activa: true,
          version,
        };
        mockEstado.filas.push(f);
        return { id: f.id };
      },
    ),
  };
});
jest.mock("@/modules/auditoria/application/auditoria-write-port", () => ({
  registrarEventoAuditoriaEnTx: jest.fn(),
}));

const ctx: TenantCtx = { empresaId: 1, sucursalId: 2, usuarioId: 3, esAdmin: true };
const tx = {} as unknown as PrismaTx;
const TEMPRANO = new Date("2026-12-06T12:00:00.000Z");
const TARDE = new Date("2026-12-06T12:00:00.500Z");
const FIN = new Date("2099-12-31T23:59:59.000Z");
const abiertas = () => mockEstado.filas.filter((f) => f.activa && f.vigenciaFin.getTime() === FIN.getTime());

beforeEach(() => {
  mockEstado.filas = [];
  mockEstado.seq = 0;
});

describe("guardarMargenGlobal — lock loser with the EARLIER ahora", () => {
  it("first save: the later writer wins the lock, the earlier one conflicts; one open row", async () => {
    const ganador = await guardarMargenGlobal(tx, ctx, "40", null, TARDE);
    const perdedor = await guardarMargenGlobal(tx, ctx, "30", null, TEMPRANO);
    expect(ganador.ok).toBe(true);
    expect(!perdedor.ok && perdedor.code).toBe("TEN_MARGEN_GLOBAL_CONFLICTO");
    expect(abiertas()).toHaveLength(1);
    expect(abiertas()[0]!.valor).toBe("40");
  });

  it("a writer holding the right version but an earlier ahora still leaves exactly one open row", async () => {
    await guardarMargenGlobal(tx, ctx, "40", null, TARDE);
    const r = await guardarMargenGlobal(tx, ctx, "50", 1, TEMPRANO);
    expect(r.ok).toBe(true);
    expect(abiertas()).toHaveLength(1);
    expect(abiertas()[0]!.valor).toBe("50");
    const cerrada = mockEstado.filas.find((f) => f.valor === "40")!;
    expect(cerrada.vigenciaFin.getTime()).toBeGreaterThanOrEqual(TARDE.getTime());
  });

  it("clearing with an earlier ahora closes the newest row (never leaves an older one active)", async () => {
    await guardarMargenGlobal(tx, ctx, "40", null, TARDE);
    const r = await guardarMargenGlobal(tx, ctx, null, 1, TEMPRANO);
    expect(r.ok).toBe(true);
    expect(mockEstado.filas.filter((f) => f.activa)).toHaveLength(0);
  });
});
