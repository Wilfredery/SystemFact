import { consultarCantidadArchivosTxtDgiiAction } from "./actions.lectura";
import { generarTxtReporte } from "../application/fiscal";
import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn(async () => ({})) }));
jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({ getCurrentTenantContext: jest.fn() }));
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(async (_ctx: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({})),
}));
jest.mock("../application/fiscal", () => ({
  ...jest.requireActual("../application/fiscal"),
  generarTxtReporte: jest.fn(),
}));

const ctx = { empresaId: 1, sucursalId: 1, usuarioId: 1, esAdmin: true };
const generar = generarTxtReporte as jest.MockedFunction<typeof generarTxtReporte>;
const sesion = getCurrentTenantContext as jest.MockedFunction<typeof getCurrentTenantContext>;

beforeEach(() => {
  jest.clearAllMocks();
  sesion.mockResolvedValue(ctx as never);
});

describe("consultarCantidadArchivosTxtDgiiAction", () => {
  it("returns the part count from the same dispatcher the download uses", async () => {
    generar.mockResolvedValue({ ok: true, data: { codigo: "608", cantidadArchivos: 3, partes: [] } } as never);
    const r = await consultarCantidadArchivosTxtDgiiAction("dgii-608", { desde: "2026-11-01", hasta: "2026-11-30" });
    expect(r).toEqual({ ok: true, data: { cantidadArchivos: 3 } });
    expect(generar).toHaveBeenCalledTimes(1);
    expect(generar.mock.calls[0][2]).toBe("dgii-608");
  });

  it("denies a non-TXT report id before any session or database read", async () => {
    const r = await consultarCantidadArchivosTxtDgiiAction("itbis");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("REPORTE_NO_AUTORIZADO");
    expect(sesion).not.toHaveBeenCalled();
    expect(generar).not.toHaveBeenCalled();
  });

  it("refuses without a session", async () => {
    sesion.mockResolvedValue(null as never);
    const r = await consultarCantidadArchivosTxtDgiiAction("dgii-607");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("SESION_INVALIDA");
    expect(generar).not.toHaveBeenCalled();
  });

  it("forwards the gate refusal unchanged (a non-admin gets no count)", async () => {
    generar.mockResolvedValue({ ok: false, code: "REPORTE_NO_AUTORIZADO", message: "no" } as never);
    const r = await consultarCantidadArchivosTxtDgiiAction("dgii-606");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("REPORTE_NO_AUTORIZADO");
  });
});
