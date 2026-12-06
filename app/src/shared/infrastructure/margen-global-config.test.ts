/**
 * Reader of the global margin (feature pricing-margin, S3): goes through the
 * shared active-window seam; absence and malformed values read as null.
 */

import type { PrismaTx } from "@/modules/tenant/infrastructure/withTenantTransaction";
import { leerConfigActivaEnTx } from "./configuracion-empresa";
import { leerMargenGlobalEnTx } from "./margen-global-config";

jest.mock("./configuracion-empresa", () => ({ leerConfigActivaEnTx: jest.fn() }));

const tx = {} as unknown as PrismaTx;
const FECHA = new Date("2026-12-06T12:00:00.000Z");

describe("leerMargenGlobalEnTx", () => {
  beforeEach(() => jest.clearAllMocks());

  it("reads MARGEN_GLOBAL_PCT of the empresa at the given instant", async () => {
    (leerConfigActivaEnTx as jest.Mock).mockResolvedValue({ clave: "MARGEN_GLOBAL_PCT", valor: "30" });
    await expect(leerMargenGlobalEnTx(tx, 7, FECHA)).resolves.toBe("30");
    expect(leerConfigActivaEnTx).toHaveBeenCalledWith(tx, 7, "MARGEN_GLOBAL_PCT", FECHA);
  });

  it("returns null when no active row exists", async () => {
    (leerConfigActivaEnTx as jest.Mock).mockResolvedValue(null);
    await expect(leerMargenGlobalEnTx(tx, 7, FECHA)).resolves.toBeNull();
  });

  it("returns the canonical string for a valid stored value", async () => {
    (leerConfigActivaEnTx as jest.Mock).mockResolvedValue({ clave: "MARGEN_GLOBAL_PCT", valor: "30.50" });
    await expect(leerMargenGlobalEnTx(tx, 7, FECHA)).resolves.toBe("30.5");
  });

  it.each(["abc", "-5", "1000", ""])("returns null (never throws) for malformed %j", async (valor) => {
    (leerConfigActivaEnTx as jest.Mock).mockResolvedValue({ clave: "MARGEN_GLOBAL_PCT", valor });
    await expect(leerMargenGlobalEnTx(tx, 7, FECHA)).resolves.toBeNull();
  });

  it("defaults the instant to now", async () => {
    (leerConfigActivaEnTx as jest.Mock).mockResolvedValue(null);
    await leerMargenGlobalEnTx(tx, 7);
    expect((leerConfigActivaEnTx as jest.Mock).mock.calls[0][3]).toBeInstanceOf(Date);
  });
});
