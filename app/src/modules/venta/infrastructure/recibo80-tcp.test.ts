/**
 * @jest-environment node
 */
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
    const r = await enviarReciboEscposTcp(bytes, { host: "no-existe.invalid", puerto: 9100 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("TARGET_INVALIDO");
      expect(r.message).toBe("no se pudo resolver el host");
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
      expect(Buffer.concat(recibido).length).toBe(6);
    } finally {
      servidor.close();
    }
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
