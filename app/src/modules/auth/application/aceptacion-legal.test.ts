import { LEGAL_DOCUMENTS } from "@/modules/legal/domain/legal-documents";
import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import type { TenantCtx } from "@/modules/tenant/domain/tenant";
const mockCalcularPendientes = jest.fn();
jest.mock("../domain/aceptacion-legal", () => {
  const actual = jest.requireActual("../domain/aceptacion-legal");
  mockCalcularPendientes.mockImplementation(actual.calcularPendientes);
  return { ...actual, calcularPendientes: (...a: unknown[]) => mockCalcularPendientes(...a) };
});

import {
  aceptarDocumentosPendientes,
  aceptacionLegalPendiente,
  registrarAceptacionLegal,
} from "./aceptacion-legal";

const ctx = { empresaId: 7, usuarioId: 42, sucursalId: 3 } as unknown as TenantCtx;

function crearTx(existentes: { documento: string; version: string }[] = []) {
  const findMany = jest.fn().mockResolvedValue(existentes);
  const createMany = jest.fn().mockImplementation(async ({ data }: { data: { documento: string; version: string }[] }) => {
    let count = 0;
    for (const nueva of data) {
      const repetida = existentes.some((e) => e.documento === nueva.documento && e.version === nueva.version);
      if (!repetida) {
        existentes.push({ documento: nueva.documento, version: nueva.version });
        count += 1;
      }
    }
    return { count };
  });
  const tx = { usuarioAceptacion: { findMany, createMany } } as unknown as PrismaTx;
  return { tx, findMany, createMany };
}

describe("registrarAceptacionLegal", () => {
  it("records the acceptance for the caller's own empresa and user", async () => {
    const { tx, createMany } = crearTx();
    const r = await registrarAceptacionLegal(tx, ctx, {
      documento: "terminos",
      version: LEGAL_DOCUMENTS.terminos.version,
    });
    expect(r).toStrictEqual({
      ok: true,
      data: { documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version, yaAceptado: false },
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [{ empresaId: 7, usuarioId: 42, documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version }],
      skipDuplicates: true,
    });
  });

  it("is idempotent: accepting the same document and version twice is a no-op", async () => {
    const { tx, createMany } = crearTx();
    const entrada = { documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version };
    const primera = await registrarAceptacionLegal(tx, ctx, entrada);
    const segunda = await registrarAceptacionLegal(tx, ctx, entrada);
    expect(primera).toMatchObject({ ok: true, data: { yaAceptado: false } });
    expect(segunda).toMatchObject({ ok: true, data: { yaAceptado: true } });
    expect(createMany).toHaveBeenCalledTimes(2);
  });

  it("rejects an unknown document without touching the database", async () => {
    const { tx, createMany } = crearTx();
    const r = await registrarAceptacionLegal(tx, ctx, { documento: "constructor", version: "1.0" });
    expect(r).toMatchObject({ ok: false, code: "AUTH_ACEPTACION_DOCUMENTO_INVALIDO" });
    expect(createMany).not.toHaveBeenCalled();
  });

  it("rejects an outdated version without touching the database", async () => {
    const { tx, createMany } = crearTx();
    const r = await registrarAceptacionLegal(tx, ctx, { documento: "terminos", version: "0.1" });
    expect(r).toMatchObject({ ok: false, code: "AUTH_ACEPTACION_VERSION_DESACTUALIZADA" });
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe("aceptacionLegalPendiente", () => {
  it("filters by empresaId and usuarioId and returns both documents for a new user", async () => {
    const { tx, findMany } = crearTx();
    const r = await aceptacionLegalPendiente(tx, ctx);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { empresaId: 7, usuarioId: 42 } }),
    );
    expect(r).toMatchObject({ ok: true, data: { pendientes: [{ documento: "privacidad" }, { documento: "terminos" }] } });
  });

  it("is empty once everything current is accepted, and asks again for a new version", async () => {
    const { tx } = crearTx([
      { documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version },
      { documento: "terminos", version: "0.9" },
    ]);
    const r = await aceptacionLegalPendiente(tx, ctx);
    expect(r).toStrictEqual({
      ok: true,
      data: { pendientes: [{ documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version }] },
    });
  });

  it("ignores stored rows whose document key is not a known document", async () => {
    const { tx } = crearTx([{ documento: "otro", version: "1.0" }]);
    const r = await aceptacionLegalPendiente(tx, ctx);
    expect(r).toMatchObject({ ok: true, data: { pendientes: [{}, {}] } });
  });
});

describe("aceptarDocumentosPendientes", () => {
  it("records every pending document at its current version for the caller", async () => {
    const { tx, createMany } = crearTx();
    const r = await aceptarDocumentosPendientes(tx, ctx);
    expect(r).toStrictEqual({ ok: true, data: { registrados: 2 } });
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledWith({
      data: [
        { empresaId: 7, usuarioId: 42, documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version },
        { empresaId: 7, usuarioId: 42, documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version },
      ],
      skipDuplicates: true,
    });
  });

  it("only records what is still owed (a new version of one document)", async () => {
    const { tx, createMany } = crearTx([
      { documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version },
    ]);
    const r = await aceptarDocumentosPendientes(tx, ctx);
    expect(r).toStrictEqual({ ok: true, data: { registrados: 1 } });
    expect(createMany).toHaveBeenCalledTimes(1);
  });

  it("is idempotent: with nothing pending it writes nothing", async () => {
    const { tx, createMany } = crearTx([
      { documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version },
      { documento: "terminos", version: LEGAL_DOCUMENTS.terminos.version },
    ]);
    const r = await aceptarDocumentosPendientes(tx, ctx);
    expect(r).toStrictEqual({ ok: true, data: { registrados: 0 } });
    expect(createMany).not.toHaveBeenCalled();
  });

  it("reports registrados from the returned count (a concurrent duplicate is not counted)", async () => {
    const { tx, createMany } = crearTx();
    createMany.mockResolvedValueOnce({ count: 1 });
    const r = await aceptarDocumentosPendientes(tx, ctx);
    expect(r).toStrictEqual({ ok: true, data: { registrados: 1 } });
  });

  it("writes nothing and returns the typed error if any pending document is invalid", async () => {
    const { tx, createMany } = crearTx();
    mockCalcularPendientes.mockReturnValueOnce([
      { documento: "privacidad", version: LEGAL_DOCUMENTS.privacidad.version },
      { documento: "terminos", version: "0.1" },
    ]);
    const r = await aceptarDocumentosPendientes(tx, ctx);
    expect(r).toMatchObject({ ok: false, code: "AUTH_ACEPTACION_VERSION_DESACTUALIZADA" });
    expect(createMany).not.toHaveBeenCalled();
  });

  it("propagates a database failure after a single write attempt", async () => {
    const { tx, createMany } = crearTx();
    createMany.mockRejectedValueOnce(new Error("boom"));
    await expect(aceptarDocumentosPendientes(tx, ctx)).rejects.toThrow("boom");
    expect(createMany).toHaveBeenCalledTimes(1);
  });
});
