import {
  guardarTemaUsuario,
  guardarColorEmpresa,
  restaurarColorEmpresa,
  leerAjustes,
} from "./actions";
import {
  AJUSTES_CONFLICTO_VERSION,
  AJUSTES_CONTRASTE_INSUFICIENTE,
  AJUSTES_HEX_INVALIDO,
  AJUSTES_NO_AUTORIZADO,
  AJUSTES_SESION_INVALIDA,
  AJUSTES_VALIDACION,
} from "../domain/errores";
import { NOMBRE_COOKIE_TEMA } from "../domain/tema";

const setCookie = jest.fn();
const getHeader = jest.fn((name: string) =>
  name === "x-forwarded-proto" ? "https" : null,
);

jest.mock("next/headers", () => ({
  cookies: jest.fn(async () => ({ set: setCookie })),
  headers: jest.fn(async () => ({ get: getHeader })),
}));

jest.mock("@/lib/supabase/client", () => ({
  createClient: jest.fn(async () => ({})),
}));

jest.mock("@/modules/tenant/infrastructure/tenant-runtime", () => ({
  getCurrentTenantContext: jest.fn(),
}));

jest.mock("@/modules/tenant/infrastructure/withTenantTransaction", () => ({
  withTenantTransaction: jest.fn(
    (_ctx: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({}),
  ),
}));

jest.mock("../infrastructure/preferencias", () => ({
  leerTemaUsuarioEnTx: jest.fn(),
  guardarTemaUsuarioEnTx: jest.fn(),
  leerPersonalizacionEmpresaEnTx: jest.fn(),
  guardarPersonalizacionEmpresaEnTx: jest.fn(),
  restaurarPersonalizacionEmpresaEnTx: jest.fn(),
  leerPerfilUsuarioEnTx: jest.fn(),
}));

import { getCurrentTenantContext } from "@/modules/tenant/infrastructure/tenant-runtime";
import { withTenantTransaction } from "@/modules/tenant/infrastructure/withTenantTransaction";
import {
  leerTemaUsuarioEnTx,
  guardarTemaUsuarioEnTx,
  leerPersonalizacionEmpresaEnTx,
  guardarPersonalizacionEmpresaEnTx,
  restaurarPersonalizacionEmpresaEnTx,
  leerPerfilUsuarioEnTx,
} from "../infrastructure/preferencias";
import { derivarAcentoOscuro, derivarZonaOscura } from "../domain/personalizacion";

const ctxUsuario = {
  empresaId: 1,
  sucursalId: 2,
  usuarioId: 7,
  esAdmin: false,
};
const ctxAdmin = { ...ctxUsuario, esAdmin: true };

beforeEach(() => {
  jest.clearAllMocks();
  (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxUsuario);
  (getHeader as jest.Mock).mockImplementation((name: string) =>
    name === "x-forwarded-proto" ? "https" : null,
  );
});

describe("guardarTemaUsuario (S2, per-user, any authenticated role)", () => {
  it("persists the caller's own pref and sets the sf-tema cookie httpOnly/SameSite=Lax", async () => {
    const res = await guardarTemaUsuario("OSCURO");
    expect(res).toEqual({ ok: true, data: { tema: "OSCURO" } });
    expect(withTenantTransaction).toHaveBeenCalledWith(
      ctxUsuario,
      expect.any(Function),
      { suscripcion: "omitir" },
    );
    expect(guardarTemaUsuarioEnTx).toHaveBeenCalledWith({}, 7, "OSCURO");
    expect(setCookie).toHaveBeenCalledWith(
      NOMBRE_COOKIE_TEMA,
      "OSCURO",
      expect.objectContaining({
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: true,
      }),
    );
  });

  it("normalizes case and accepts an Operador (non-admin) saving their own theme", async () => {
    const res = await guardarTemaUsuario("claro");
    expect(res).toEqual({ ok: true, data: { tema: "CLARO" } });
    expect(guardarTemaUsuarioEnTx).toHaveBeenCalledWith({}, 7, "CLARO");
  });

  it("rejects an invalid theme with AJUSTES_VALIDACION and writes nothing", async () => {
    const res = await guardarTemaUsuario("AZUL");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_VALIDACION);
    expect(guardarTemaUsuarioEnTx).not.toHaveBeenCalled();
    expect(setCookie).not.toHaveBeenCalled();
  });

  it("returns AJUSTES_SESION_INVALIDA when there is no session", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);
    const res = await guardarTemaUsuario("OSCURO");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_SESION_INVALIDA);
    expect(guardarTemaUsuarioEnTx).not.toHaveBeenCalled();
  });
});

describe("guardarColorEmpresa (S3, admin-only, server-side)", () => {
  it("denies a non-admin BEFORE any validation or write (hiding UI is not security)", async () => {
    const res = await guardarColorEmpresa({
      accentHex: "#2e7d32",
      zonaHeaderHex: null,
      zonaBodyHex: null,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_NO_AUTORIZADO);
    expect(guardarPersonalizacionEmpresaEnTx).not.toHaveBeenCalled();
  });

  it("admin: saves canonical accent + computed fg + derived dark accent and zone counterparts", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    (guardarPersonalizacionEmpresaEnTx as jest.Mock).mockResolvedValue({
      ok: true,
      version: 3,
    });

    const res = await guardarColorEmpresa({
      accentHex: "#1a6fb5",
      zonaHeaderHex: "#e8f5e9",
      zonaBodyHex: "",
      zonaSidebarHex: "#e3f2fd",
      version: null,
    });

    const oscuro = derivarAcentoOscuro("#1A6FB5");
    const headerOscuro = derivarZonaOscura("#E8F5E9", "cabecera");
    const sidebarOscuro = derivarZonaOscura("#E3F2FD", "sidebar");
    expect(oscuro.ok).toBe(true);
    expect(headerOscuro.ok).toBe(true);
    expect(sidebarOscuro.ok).toBe(true);

    expect(guardarPersonalizacionEmpresaEnTx).toHaveBeenCalledWith(
      {},
      1,
      {
        accentHex: "#1A6FB5",
        accentFgHex: "#FFFFFF",
        accentOscuroHex: oscuro.ok ? oscuro.valor.hex : "",
        zonaHeaderHex: "#E8F5E9",
        zonaBodyHex: null,
        zonaSidebarHex: "#E3F2FD",
        zonaHeaderHexOscuro: headerOscuro.ok ? headerOscuro.valor.hex : "",
        zonaBodyHexOscuro: null,
        zonaSidebarHexOscuro: sidebarOscuro.ok ? sidebarOscuro.valor.hex : "",
      },
      null,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.ajustado).toBe(false);
      expect(res.data.personalizacion.accentHex).toBe("#1A6FB5");
      expect(res.data.personalizacion.version).toBe(3);
    }
  });

  it("admin: a dead-band accent (#858585) is minimally shifted by the domain and flagged ajustado", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    (guardarPersonalizacionEmpresaEnTx as jest.Mock).mockResolvedValue({
      ok: true,
      version: 1,
    });
    const res = await guardarColorEmpresa({
      accentHex: "#858585",
      zonaHeaderHex: null,
      zonaBodyHex: null,
      version: null,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.ajustado).toBe(true);
      expect(res.data.personalizacion.accentHex).not.toBe("#858585");
    }
    const guardado = (guardarPersonalizacionEmpresaEnTx as jest.Mock).mock.calls[0][2];
    expect(guardado.accentHex).toMatch(/^#[0-9A-F]{6}$/);
  });

  it("rejects an invalid accent hex with AJUSTES_HEX_INVALIDO and writes nothing", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    const res = await guardarColorEmpresa({
      accentHex: "#GGGGGG",
      zonaHeaderHex: null,
      zonaBodyHex: null,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_HEX_INVALIDO);
    expect(guardarPersonalizacionEmpresaEnTx).not.toHaveBeenCalled();
  });

  it("rejects a light zone that fails the header contrast floor (direction-neutral message)", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    const res = await guardarColorEmpresa({
      accentHex: "#2e7d32",
      zonaHeaderHex: "#9e9e9e",
      zonaBodyHex: null,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(AJUSTES_CONTRASTE_INSUFICIENTE);
      expect(res.error.message).toContain("4.5:1");
    }
    expect(guardarPersonalizacionEmpresaEnTx).not.toHaveBeenCalled();
  });

  it("maps a repository optimistic-lock conflict to AJUSTES_CONFLICTO_VERSION", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    (guardarPersonalizacionEmpresaEnTx as jest.Mock).mockResolvedValue({
      ok: false,
      conflicto: true,
    });
    const res = await guardarColorEmpresa({
      accentHex: "#2e7d32",
      zonaHeaderHex: null,
      zonaBodyHex: null,
      version: 1,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_CONFLICTO_VERSION);
  });

  it("returns AJUSTES_VALIDACION on a malformed payload (missing accentHex)", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    const res = await guardarColorEmpresa({ zonaHeaderHex: "#e8f5e9" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_VALIDACION);
  });
});

describe("restaurarColorEmpresa (S3, admin-only)", () => {
  it("denies a non-admin", async () => {
    const res = await restaurarColorEmpresa();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_NO_AUTORIZADO);
    expect(restaurarPersonalizacionEmpresaEnTx).not.toHaveBeenCalled();
  });

  it("admin: restores the saved row to the ratified defaults", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    (restaurarPersonalizacionEmpresaEnTx as jest.Mock).mockResolvedValue({
      ok: true,
      version: 2,
    });
    const res = await restaurarColorEmpresa();
    expect(res).toEqual({ ok: true, data: { restaurado: true, version: 2 } });
    expect(restaurarPersonalizacionEmpresaEnTx).toHaveBeenCalledWith({}, 1);
  });

  it("maps a restore conflict to AJUSTES_CONFLICTO_VERSION", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    (restaurarPersonalizacionEmpresaEnTx as jest.Mock).mockResolvedValue({
      ok: false,
      conflicto: true,
    });
    const res = await restaurarColorEmpresa();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_CONFLICTO_VERSION);
  });
});

describe("leerAjustes", () => {
  it("non-admin: reads username + role + theme, never the empresa personalization", async () => {
    (leerPerfilUsuarioEnTx as jest.Mock).mockResolvedValue({
      nombreUsuario: "operador1",
      roles: ["Operador"],
    });
    (leerTemaUsuarioEnTx as jest.Mock).mockResolvedValue("OSCURO");
    const res = await leerAjustes();
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.usuario).toEqual({
        nombreUsuario: "operador1",
        rol: "Operador",
        esAdmin: false,
      });
      expect(res.data.tema).toBe("OSCURO");
      expect(res.data.personalizacion).toBeNull();
    }
    expect(leerPersonalizacionEmpresaEnTx).not.toHaveBeenCalled();
  });

  it("admin: also returns the stored personalization row", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(ctxAdmin);
    (leerPerfilUsuarioEnTx as jest.Mock).mockResolvedValue({
      nombreUsuario: "admin1",
      roles: ["Administrador", "Operador"],
    });
    (leerTemaUsuarioEnTx as jest.Mock).mockResolvedValue("CLARO");
    (leerPersonalizacionEmpresaEnTx as jest.Mock).mockResolvedValue({
      empresaId: 1,
      accentHex: "#1A6FB5",
      accentFgHex: "#FFFFFF",
      accentOscuroHex: "#5AA9E6",
      zonaHeaderHex: null,
      zonaBodyHex: null,
      zonaHeaderHexOscuro: null,
      zonaBodyHexOscuro: null,
      version: 4,
    });
    const res = await leerAjustes();
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.usuario.rol).toBe("Administrador");
      expect(res.data.personalizacion).toMatchObject({
        accentHex: "#1A6FB5",
        version: 4,
      });
    }
  });

  it("returns AJUSTES_SESION_INVALIDA without a session", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue(null);
    const res = await leerAjustes();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_SESION_INVALIDA);
  });

  // Sondas de regresión (verificación independiente, PR-2): el orden de los
  // controles es parte del contrato de seguridad.
  it("denies a non-admin BEFORE parsing (malformed payload still yields NO_AUTORIZADO)", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue({
      usuarioId: 7,
      empresaId: 1,
      esAdmin: false,
    });
    const res = await guardarColorEmpresa({ accentHex: 123 as unknown as string });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(AJUSTES_NO_AUTORIZADO);
    expect(guardarPersonalizacionEmpresaEnTx).not.toHaveBeenCalled();
  });

  it("sets the theme cookie with the v0.73.20 contract and WITHOUT secure over plain HTTP", async () => {
    (getCurrentTenantContext as jest.Mock).mockResolvedValue({
      usuarioId: 7,
      empresaId: 1,
      esAdmin: false,
    });
    (getHeader as jest.Mock).mockImplementation((name: string) =>
      name === "x-forwarded-proto" ? "http" : null,
    );
    const res = await guardarTemaUsuario("OSCURO");
    expect(res.ok).toBe(true);
    expect(setCookie).toHaveBeenCalledWith(
      NOMBRE_COOKIE_TEMA,
      "OSCURO",
      expect.objectContaining({ httpOnly: true, sameSite: "lax" }),
    );
    expect(setCookie.mock.calls[0][2].secure).toBeUndefined();
  });

  it("does NOT set the cookie when the persistence fails (cookie only after success)", async () => {
    // La catalogación deliberada: los errores de DB no son códigos del catálogo
    // y no cruzan la frontera — burbujean al boundary del framework (sin stack
    // al cliente). El invariant de seguridad es que la cookie solo se emite
    // tras persistir con éxito.
    (getCurrentTenantContext as jest.Mock).mockResolvedValue({
      usuarioId: 7,
      empresaId: 1,
      esAdmin: false,
    });
    (guardarTemaUsuarioEnTx as jest.Mock).mockRejectedValue(new Error("db down"));
    await expect(guardarTemaUsuario("OSCURO")).rejects.toThrow("db down");
    expect(setCookie).not.toHaveBeenCalled();
  });
});
