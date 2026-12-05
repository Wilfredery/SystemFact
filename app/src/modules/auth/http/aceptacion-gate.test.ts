const mockWithTenantTransaction = jest.fn();
jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: (...args: unknown[]) => mockWithTenantTransaction(...args),
}));

import type { TenantCtx } from "@/modules/tenant/domain/tenant";
import { documentosVigentes } from "../domain/aceptacion-legal";
import { decidirRedireccionServidor, leerAceptacionPendiente } from "./aceptacion-gate";

const ctx = { empresaId: 1, usuarioId: 2 } as unknown as TenantCtx;

describe("leerAceptacionPendiente", () => {
  afterEach(() => jest.restoreAllMocks());

  it("returns the pending documents from the use case", async () => {
    mockWithTenantTransaction.mockResolvedValue({
      ok: true,
      data: { pendientes: [{ documento: "terminos", version: "1.0" }] },
    });
    await expect(leerAceptacionPendiente(ctx)).resolves.toStrictEqual({
      ok: true,
      pendientes: [{ documento: "terminos", version: "1.0" }],
    });
  });

  it("does NOT fail open when the table is missing: logs and returns a typed error", async () => {
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
    mockWithTenantTransaction.mockRejectedValue(
      new Error('relation "USUARIO_ACEPTACION" does not exist'),
    );
    const r = await leerAceptacionPendiente(ctx);
    expect(r).toMatchObject({ ok: false, code: "AUTH_ACEPTACION_NO_DISPONIBLE" });
    expect(log).toHaveBeenCalledTimes(1);
    // the log carries the error name only, never the message
    expect(JSON.stringify(log.mock.calls)).not.toContain("USUARIO_ACEPTACION");
  });
});

it("keeps the stable code when the use case returns a typed failure", async () => {
  mockWithTenantTransaction.mockResolvedValue({
    ok: false,
    code: "AUTH_ACEPTACION_NO_DISPONIBLE",
    message: "x",
  });
  await expect(leerAceptacionPendiente(ctx)).resolves.toStrictEqual({
    ok: false,
    code: "AUTH_ACEPTACION_NO_DISPONIBLE",
    message: "x",
  });
});

describe("decidirRedireccionServidor", () => {
  const pendientes = documentosVigentes();

  it("redirects a gated path with its search, encoded in next", () => {
    expect(decidirRedireccionServidor("/clientes?q=ana", pendientes)).toBe(
      "/aceptar-terminos?next=%2Fclientes%3Fq%3Dana",
    );
  });

  // The (app) layout only sees /login as the RESPONSE of the login Server Action (the login page
  // is not under it), so the first protected page must be gated, not let through.
  it.each(["/login", "/login?x=1", "/login/"])(
    "gates the first page after login when the request path is %s",
    (ruta) => {
      expect(decidirRedireccionServidor(ruta, pendientes)).toBe(
        "/aceptar-terminos?next=%2Fdashboard",
      );
    },
  );

  it("lets the login response through when nothing is pending", () => {
    expect(decidirRedireccionServidor("/login", [])).toBeNull();
  });

  it.each(["/privacidad", "/terminos", "/aceptar-terminos", "/aceptar-terminos?next=%2Fx"])(
    "never redirects the exempt path %s (no loop)",
    (ruta) => {
      expect(decidirRedireccionServidor(ruta, pendientes)).toBeNull();
    },
  );

  it("lets everything through when nothing is pending", () => {
    expect(decidirRedireccionServidor("/clientes", [])).toBeNull();
  });

  it.each([null, "", "clientes", "//evil.test/x", "https://evil.test/"])(
    "does not trust a missing or malformed header (%p)",
    (valor) => {
      expect(decidirRedireccionServidor(valor, pendientes)).toBeNull();
    },
  );

  it("sanitizes next: a hostile path falls back to the dashboard", () => {
    expect(decidirRedireccionServidor("/a\\b", pendientes)).toBe(
      "/aceptar-terminos?next=%2Fdashboard",
    );
  });
});
