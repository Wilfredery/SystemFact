/**
 * @jest-environment node
 */
import * as dns from "node:dns";
import * as net from "node:net";
import { enviarReciboEscposTcp, rangoBloqueado } from "./recibo80-tcp";

interface ServidorCaptura {
  readonly puerto: number;
  readonly recibido: () => Buffer;
  readonly conexiones: () => number;
  readonly cerrar: () => Promise<void>;
}

async function abrirServidor(): Promise<ServidorCaptura> {
  const chunks: Buffer[] = [];
  let conexiones = 0;
  const sockets = new Set<net.Socket>();
  const server = net.createServer((s) => {
    conexiones += 1;
    sockets.add(s);
    s.on("data", (d) => chunks.push(d));
    s.on("close", () => sockets.delete(s));
  });
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address() as net.AddressInfo;
  return {
    puerto: addr.port,
    recibido: () => Buffer.concat(chunks),
    conexiones: () => conexiones,
    cerrar: () =>
      new Promise<void>((res) => {
        sockets.forEach((s) => s.destroy());
        server.close(() => res());
      }),
  };
}

const bytes = new Uint8Array([0x1b, 0x40, 0x48, 0x6f, 0x6c, 0x61, 0x0a, 0x1d, 0x56, 0x00]);

describe("enviarReciboEscposTcp", () => {
  let srv: ServidorCaptura | null = null;
  afterEach(async () => {
    if (srv) await srv.cerrar();
    srv = null;
  });

  it("envia los bytes exactos al servidor loopback permitido", async () => {
    srv = await abrirServidor();
    const r = await enviarReciboEscposTcp(bytes, {
      host: "127.0.0.1",
      puerto: srv.puerto,
      permitirLoopback: true,
      puertosPermitidos: [srv.puerto],
    });
    expect(r).toEqual({ ok: true, bytesEscritos: bytes.length });
    // el servidor puede tardar un tick en drenar tras el fin de la conexion
    await new Promise((res) => setTimeout(res, 50));
    expect(Uint8Array.from(srv.recibido())).toEqual(bytes);
  });

  it("bloquea el endpoint de metadata 169.254.169.254", async () => {
    const r = await enviarReciboEscposTcp(bytes, { host: "169.254.169.254", puerto: 9100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TARGET_BLOQUEADO");
  });

  it("bloquea link-local IPv6 fe80::1", async () => {
    const r = await enviarReciboEscposTcp(bytes, { host: "fe80::1", puerto: 9100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TARGET_BLOQUEADO");
  });

  it("bloquea loopback sin permitirLoopback sin abrir conexion", async () => {
    srv = await abrirServidor();
    const r = await enviarReciboEscposTcp(bytes, {
      host: "127.0.0.1",
      puerto: srv.puerto,
      puertosPermitidos: [srv.puerto],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TARGET_BLOQUEADO");
    await new Promise((res) => setTimeout(res, 50));
    expect(srv.conexiones()).toBe(0);
  });

  it("bloquea ::1 y ::ffff:127.0.0.1 sin permitirLoopback", async () => {
    for (const host of ["::1", "::ffff:127.0.0.1"]) {
      const r = await enviarReciboEscposTcp(bytes, { host, puerto: 9100 });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("TARGET_BLOQUEADO");
    }
  });

  it("puerto fuera de la lista permitida -> TARGET_BLOQUEADO (22 y 9101)", async () => {
    for (const puerto of [22, 9101]) {
      const r = await enviarReciboEscposTcp(bytes, { host: "127.0.0.1", puerto, permitirLoopback: true });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("TARGET_BLOQUEADO");
    }
  });

  it("lista ampliada acepta otro puerto", async () => {
    srv = await abrirServidor();
    const r = await enviarReciboEscposTcp(bytes, {
      host: "127.0.0.1",
      puerto: srv.puerto,
      permitirLoopback: true,
      puertosPermitidos: [9100, srv.puerto],
    });
    expect(r.ok).toBe(true);
  });

  it.each([
    ["scheme", { host: "http://x", puerto: 9100 }],
    ["userinfo", { host: "a@b", puerto: 9100 }],
    ["vacio", { host: "", puerto: 9100 }],
    ["espacio", { host: "a b", puerto: 9100 }],
    ["254 chars", { host: "a".repeat(254), puerto: 9100 }],
    ["puerto 0", { host: "127.0.0.1", puerto: 0, permitirLoopback: true }],
    ["puerto 70000", { host: "127.0.0.1", puerto: 70000, permitirLoopback: true }],
    ["puerto no entero", { host: "127.0.0.1", puerto: 9100.5, permitirLoopback: true }],
    [
      "allowlist con 0",
      { host: "127.0.0.1", puerto: 9100, permitirLoopback: true, puertosPermitidos: [0, 9100] },
    ],
  ])("TARGET_INVALIDO: %s", async (_n, destino) => {
    const r = await enviarReciboEscposTcp(bytes, destino);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TARGET_INVALIDO");
  });

  it("host que no resuelve -> TARGET_INVALIDO", async () => {
    const espia = jest
      .spyOn(dns.promises, "lookup")
      .mockRejectedValue(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }));
    try {
      const r = await enviarReciboEscposTcp(bytes, { host: "no-existe.invalid", puerto: 9100 });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("TARGET_INVALIDO");
        expect(r.message).toBe("no se pudo resolver el host");
      }
    } finally {
      espia.mockRestore();
    }
  });

  it("payload sobre el tope -> TARGET_INVALIDO sin conectar; mensaje nombra el tope", async () => {
    srv = await abrirServidor();
    const r = await enviarReciboEscposTcp(new Uint8Array(9), {
      host: "127.0.0.1",
      puerto: srv.puerto,
      permitirLoopback: true,
      puertosPermitidos: [srv.puerto],
      limitePayloadBytes: 8,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("TARGET_INVALIDO");
      expect(r.message).toContain("8");
    }
    await new Promise((res) => setTimeout(res, 50));
    expect(srv.conexiones()).toBe(0);
  });

  it("payload exactamente en el tope se envia", async () => {
    srv = await abrirServidor();
    const r = await enviarReciboEscposTcp(new Uint8Array(8).fill(7), {
      host: "127.0.0.1",
      puerto: srv.puerto,
      permitirLoopback: true,
      puertosPermitidos: [srv.puerto],
      limitePayloadBytes: 8,
    });
    expect(r).toEqual({ ok: true, bytesEscritos: 8 });
  });

  it("sin listener: falla con TIMEOUT_CONEXION o ERROR_TRANSPORTE (ECONNREFUSED)", async () => {
    // Reservar un puerto libre y cerrarlo => nadie escucha. Cualquiera de los
    // dos codigos es valido segun el SO (rechazo inmediato vs. timeout).
    const tmp = await abrirServidor();
    const puerto = tmp.puerto;
    await tmp.cerrar();
    const r = await enviarReciboEscposTcp(bytes, {
      host: "127.0.0.1",
      puerto,
      permitirLoopback: true,
      puertosPermitidos: [puerto],
      timeoutConexionMs: 500,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(["TIMEOUT_CONEXION", "ERROR_TRANSPORTE"]).toContain(r.code);
  });
});

describe("comportamiento con impresoras reales", () => {
  it("cierre inmediato tras recibir el trabajo (FIN del servidor) sigue siendo exito", async () => {
    const recibido: Buffer[] = [];
    const servidor = net.createServer((s) => {
      s.on("data", (c: Buffer) => {
        recibido.push(c);
        // Comportamiento tipico de una impresora ESC/POS: procesa y cierra.
        s.end();
      });
    });
    const listen = await new Promise<number>((ok) => servidor.listen(0, "127.0.0.1", () => ok((servidor.address() as net.AddressInfo).port)));
    try {
      const r = await enviarReciboEscposTcp(
        new Uint8Array([0x1b, 0x40, 0x1d, 0x56, 0x42, 0x00]),
        { host: "127.0.0.1", puerto: listen, permitirLoopback: true, puertosPermitidos: [listen] },
      );
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.bytesEscritos).toBe(6);
      // ok llega al vaciar la escritura; el servidor puede tardar un tick en drenar
      await new Promise((res) => setTimeout(res, 50));
      expect(Buffer.concat(recibido).length).toBe(6);
    } finally {
      servidor.close();
    }
  });
});

describe("transporte: una sola entrega, DNS acotado, loopback en produccion", () => {
  const env = process.env as Record<string, string | undefined>;
  afterEach(() => jest.restoreAllMocks());

  const abrirSinCerrar = async (reset = false) => {
    let conexiones = 0;
    const sockets = new Set<net.Socket>();
    // allowHalfOpen: el servidor NO responde al FIN del cliente (impresora que nunca cierra)
    const server = net.createServer({ allowHalfOpen: true }, (s) => {
      conexiones += 1;
      sockets.add(s);
      s.on("error", () => undefined);
      s.on("data", () => {
        if (reset) s.resetAndDestroy();
      });
    });
    const puerto = await new Promise<number>((ok) =>
      server.listen(0, "127.0.0.1", () => ok((server.address() as net.AddressInfo).port)),
    );
    return {
      puerto,
      conexiones: () => conexiones,
      cerrar: () =>
        new Promise<void>((res) => {
          sockets.forEach((s) => s.destroy());
          server.close(() => res());
        }),
    };
  };

  it("servidor que lee y nunca cierra: ok al vaciar la escritura", async () => {
    const s = await abrirSinCerrar();
    try {
      const r = await enviarReciboEscposTcp(bytes, {
        host: "127.0.0.1",
        puerto: s.puerto,
        permitirLoopback: true,
        puertosPermitidos: [s.puerto],
        timeoutConexionMs: 300,
      });
      expect(r).toEqual({ ok: true, bytesEscritos: bytes.length });
    } finally {
      await s.cerrar();
    }
  });

  it("RST del servidor tras recibir todo sigue siendo ok", async () => {
    const s = await abrirSinCerrar(true);
    try {
      const r = await enviarReciboEscposTcp(bytes, {
        host: "127.0.0.1",
        puerto: s.puerto,
        permitirLoopback: true,
        puertosPermitidos: [s.puerto],
        timeoutConexionMs: 1000,
      });
      expect(r).toEqual({ ok: true, bytesEscritos: bytes.length });
    } finally {
      await s.cerrar();
    }
  });

  it("misma IP resuelta dos veces: una sola conexion (sin reenvio)", async () => {
    const s = await abrirSinCerrar();
    jest.spyOn(dns.promises, "lookup").mockResolvedValue([
      { address: "127.0.0.1", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ] as never);
    try {
      await enviarReciboEscposTcp(bytes, {
        host: "impresora.lan",
        puerto: s.puerto,
        permitirLoopback: true,
        puertosPermitidos: [s.puerto],
        timeoutConexionMs: 300,
      });
      await new Promise((res) => setTimeout(res, 50));
      expect(s.conexiones()).toBe(1);
    } finally {
      await s.cerrar();
    }
  });

  it("DNS que nunca resuelve: TIMEOUT_CONEXION acotado", async () => {
    jest.spyOn(dns.promises, "lookup").mockReturnValue(new Promise(() => undefined) as never);
    const t0 = Date.now();
    const r = await enviarReciboEscposTcp(bytes, {
      host: "colgado.lan",
      puerto: 9100,
      timeoutConexionMs: 300,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TIMEOUT_CONEXION");
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("permitirLoopback en produccion: TARGET_BLOQUEADO sin conectar", async () => {
    const s = await abrirSinCerrar();
    const previo = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      const r = await enviarReciboEscposTcp(bytes, {
        host: "127.0.0.1",
        puerto: s.puerto,
        permitirLoopback: true,
        puertosPermitidos: [s.puerto],
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("TARGET_BLOQUEADO");
      await new Promise((res) => setTimeout(res, 50));
      expect(s.conexiones()).toBe(0);
    } finally {
      env.NODE_ENV = previo;
      await s.cerrar();
    }
  });

  it.each([
    ["timeout 0", { timeoutConexionMs: 0 }],
    ["timeout NaN", { timeoutConexionMs: Number.NaN }],
    ["timeout fraccion", { timeoutConexionMs: 10.5 }],
    ["limite 0", { limitePayloadBytes: 0 }],
    ["limite Infinity", { limitePayloadBytes: Number.POSITIVE_INFINITY }],
  ])("configuracion invalida (%s) -> TARGET_INVALIDO", async (_n, extra) => {
    const r = await enviarReciboEscposTcp(bytes, {
      host: "127.0.0.1",
      puerto: 9100,
      permitirLoopback: true,
      ...extra,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TARGET_INVALIDO");
  });

  it("permitirLoopback con NODE_ENV indefinido: TARGET_BLOQUEADO sin conectar (fail-closed)", async () => {
    const s = await abrirSinCerrar();
    const previo = env.NODE_ENV;
    delete env.NODE_ENV;
    try {
      const r = await enviarReciboEscposTcp(bytes, {
        host: "127.0.0.1",
        puerto: s.puerto,
        permitirLoopback: true,
        puertosPermitidos: [s.puerto],
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("TARGET_BLOQUEADO");
      await new Promise((res) => setTimeout(res, 50));
      expect(s.conexiones()).toBe(0);
    } finally {
      if (previo === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = previo;
      await s.cerrar();
    }
  });

  it("payload vacio -> TARGET_INVALIDO", async () => {
    const r = await enviarReciboEscposTcp(new Uint8Array(0), {
      host: "127.0.0.1",
      puerto: 9100,
      permitirLoopback: true,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TARGET_INVALIDO");
  });
});

describe("cierre graceful tras escribir", () => {
  it("servidor que responde bytes: recibe payload completo y FIN (no RST); ok antes del cierre", async () => {
    const grande = new Uint8Array(200000).fill(0x41);
    let recibidos = 0;
    let finRecibido = false;
    let errorServidor: string | null = null;
    let resolverCierre: () => void = () => undefined;
    const cerrado = new Promise<void>((res) => (resolverCierre = res));
    const sockets = new Set<net.Socket>();
    const server = net.createServer({ allowHalfOpen: true }, (s) => {
      sockets.add(s);
      s.write(Buffer.from([0x12, 0x00, 0x00, 0x00])); // estado de la impresora
      s.on("data", (d) => (recibidos += d.length));
      s.on("end", () => {
        finRecibido = true;
        s.end();
      });
      s.on("error", (e) => (errorServidor = (e as NodeJS.ErrnoException).code ?? "error"));
      s.on("close", () => resolverCierre());
    });
    const puerto = await new Promise<number>((ok) =>
      server.listen(0, "127.0.0.1", () => ok((server.address() as net.AddressInfo).port)),
    );
    try {
      const r = await enviarReciboEscposTcp(grande, {
        host: "127.0.0.1",
        puerto,
        permitirLoopback: true,
        puertosPermitidos: [puerto],
        timeoutConexionMs: 3000,
      });
      expect(r).toEqual({ ok: true, bytesEscritos: grande.length });
      await Promise.race([cerrado, new Promise((res) => setTimeout(res, 2000))]);
    } finally {
      sockets.forEach((x) => x.destroy());
      await new Promise<void>((res) => server.close(() => res()));
    }
    expect(errorServidor).toBeNull();
    expect(finRecibido).toBe(true);
    expect(recibidos).toBe(grande.length);
  });
});

describe("rangoBloqueado — LAN-only (JD-A-007)", () => {
  it.each([
    ["8.8.8.8", "publica fuera de RFC 1918 (LAN-only)"],
    ["1.1.1.1", "publica fuera de RFC 1918 (LAN-only)"],
    ["172.32.0.1", "publica fuera de RFC 1918 (LAN-only)"],
    ["2001:db8::1", "publica fuera de fc00::/7 ULA (LAN-only)"],
  ])("bloquea %s", (ip, rango) => {
    expect(rangoBloqueado(ip, false)).toBe(rango);
  });

  it.each([
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.50",
    "fd00::1",
  ])("acepta la LAN %s", (ip) => {
    expect(rangoBloqueado(ip, false)).toBeNull();
  });

  it("el loopback solo pasa con permitirLoopback (emulador local)", () => {
    expect(rangoBloqueado("127.0.0.1", false)).toBe("loopback 127.0.0.0/8");
    expect(rangoBloqueado("127.0.0.1", true)).toBeNull();
  });
});
