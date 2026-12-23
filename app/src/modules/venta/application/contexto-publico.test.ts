import { crearContextoPublico, USUARIO_PUBLICO_SENTINELA } from "./contexto-publico";

describe("crearContextoPublico", () => {
  it("pins empresa and sucursal from the verified link and impersonates nobody", () => {
    const ctx = crearContextoPublico(7, 9);
    expect(ctx).toEqual({ empresaId: 7, sucursalId: 9, usuarioId: 0, esAdmin: false });
    expect(ctx.roles).toBeUndefined();
  });

  it("uses a sentinel that no autoincrement USUARIO id can equal", () => {
    expect(USUARIO_PUBLICO_SENTINELA).toBe(0);
    expect(crearContextoPublico(1, 1).usuarioId).toBeLessThan(1);
  });

  it("never grants admin", () => {
    expect(crearContextoPublico(1, 1).esAdmin).toBe(false);
  });
});
