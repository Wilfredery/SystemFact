/**
 * EscPosTcpAdapter: transporte TCP crudo de bytes ESC/POS (Phase 2, slice 1).
 *
 * SSRF guard (JD-A-007): el host se valida por formato, el puerto contra una
 * lista permitida, el payload contra un tope, y el DNS se resuelve UNA vez;
 * TODAS las direcciones resueltas se validan y la conexion se fija (pin) a la
 * IP literal elegida, sin re-resolver (anti-rebinding).
 *
 * ADVERTENCIA: `permitirLoopback: true` es el UNICO destino de desarrollo
 * sancionado (emulador de captura en 127.0.0.1). La configuracion de
 * produccion NUNCA debe activarlo; 127.0.0.1 no es una impresora.
 *
 * Los codigos son locales al adaptador (el transporte no es un error de
 * negocio, no pertenecen al catalogo de venta) y NUNCA deben filtrarse a
 * resultados de casos de uso: la frontera es
 * `application/traducir-error-impresion.ts`, que los traduce al unico codigo
 * de catalogo `IMPRESION_NO_DISPONIBLE`. Sin eco de errores crudos de
 * socket: los mensajes son fijos.
 */
import * as dns from "node:dns";
import * as net from "node:net";

export type ReciboTcpErrorCode =
  | "TARGET_INVALIDO"
  | "TARGET_BLOQUEADO"
  | "TIMEOUT_CONEXION"
  | "ERROR_TRANSPORTE";

export interface DestinoImpresora {
  readonly host: string;
  readonly puerto: number;
  /** Solo dev/emulador. Produccion nunca debe activarlo. */
  readonly permitirLoopback?: boolean;
  /** Por defecto [9100]. Cada entrada debe ser entero 1..65535. */
  readonly puertosPermitidos?: readonly number[];
  /**
   * Perilla de tiempo, aplicada POR FASE: limita la resolucion DNS y, por
   * separado, la conexion mas la escritura/vaciado posterior. Cada fase tiene
   * su propio temporizador, asi que el peor caso total es de ~2x este valor
   * (mas el reintento por cada IP resuelta que falle antes de enviar). Por
   * defecto 3000 ms.
   */
  readonly timeoutConexionMs?: number;
  /** Por defecto 262144 bytes. */
  readonly limitePayloadBytes?: number;
}

export type ResultadoEnvio =
  | { readonly ok: true; readonly bytesEscritos: number }
  | { readonly ok: false; readonly code: ReciboTcpErrorCode; readonly message: string };

const PUERTOS_POR_DEFECTO: readonly number[] = [9100];
const TIMEOUT_POR_DEFECTO_MS = 3000;
const LIMITE_PAYLOAD_POR_DEFECTO = 262144;

function fallo(code: ReciboTcpErrorCode, message: string): ResultadoEnvio {
  return { ok: false, code, message };
}

function puertoValido(p: unknown): p is number {
  return typeof p === "number" && Number.isInteger(p) && p >= 1 && p <= 65535;
}

function enteroPositivo(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0;
}

function hostConFormatoValido(host: string): boolean {
  return (
    host.length > 0 &&
    host.length <= 253 &&
    !host.includes("://") &&
    !host.includes("@") &&
    !/\s/.test(host)
  );
}

/** Devuelve el nombre del rango bloqueado, o null si la direccion es aceptable. */
export function rangoBloqueado(direccion: string, permitirLoopback: boolean): string | null {
  let ip = direccion.toLowerCase();
  // IPv4-mapeada (::ffff:a.b.c.d) se valida como IPv4.
  const mapeada = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapeada) ip = mapeada[1];

  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 127) return permitirLoopback ? null : "loopback 127.0.0.0/8";
    if (a === 169 && b === 254) return "link-local/metadata 169.254.0.0/16";
    if (a === 0) return "no especificada 0.0.0.0/8";
    if (a >= 224) return "multicast/reservada 224.0.0.0/3";
    // LAN-only (JD-A-007): solo RFC 1918 — una impresora de recibo vive en la
    // red local; un destino publico no es un destino de impresion valido.
    if (!(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) {
      return "publica fuera de RFC 1918 (LAN-only)";
    }
    return null;
  }
  if (net.isIPv6(ip)) {
    if (ip === "::1") return permitirLoopback ? null : "loopback ::1";
    if (ip === "::") return "no especificada ::";
    // fe80::/10 => primeros 10 bits 1111111010 => primer grupo fe80..febf
    const primer = parseInt(ip.split(":")[0] || "0", 16);
    if (primer >= 0xfe80 && primer <= 0xfebf) return "link-local IPv6 fe80::/10";
    if (primer >= 0xff00) return "multicast IPv6 ff00::/8";
    // ULA fc00::/7 => fd00::/8 es la unica ULA asignada; LAN-only IPv6.
    if (!(primer >= 0xfd00 && primer <= 0xfdff)) {
      return "publica fuera de fc00::/7 ULA (LAN-only)";
    }
    return null;
  }
  return "direccion no reconocida";
}

export async function enviarReciboEscposTcp(
  bytes: Uint8Array,
  destino: DestinoImpresora,
): Promise<ResultadoEnvio> {
  const { host, puerto } = destino;
  const permitirLoopback = destino.permitirLoopback === true;
  const permitidos = destino.puertosPermitidos ?? PUERTOS_POR_DEFECTO;
  const timeoutMs = destino.timeoutConexionMs ?? TIMEOUT_POR_DEFECTO_MS;
  const limite = destino.limitePayloadBytes ?? LIMITE_PAYLOAD_POR_DEFECTO;

  // a. formato del host
  if (typeof host !== "string" || !hostConFormatoValido(host)) {
    return fallo("TARGET_INVALIDO", "host de impresora invalido");
  }
  // a2. loopback jamas en produccion (antes de cualquier DNS/conexion)
  // Fail-closed: solo "development" o "test" lo permiten; NODE_ENV indefinido
  // o con otra forma (p. ej. "Production") tambien lo bloquea.
  const entorno = process.env.NODE_ENV;
  if (permitirLoopback && entorno !== "development" && entorno !== "test") {
    return fallo("TARGET_BLOQUEADO", "loopback solo permitido en desarrollo/pruebas");
  }
  // b. puerto y lista permitida
  if (!puertoValido(puerto) || !permitidos.every(puertoValido)) {
    return fallo("TARGET_INVALIDO", "puerto de impresora invalido");
  }
  if (!permitidos.includes(puerto)) {
    return fallo("TARGET_BLOQUEADO", "puerto no permitido para impresora");
  }
  // c. configuracion numerica y tope de payload
  if (!enteroPositivo(timeoutMs) || !enteroPositivo(limite)) {
    return fallo("TARGET_INVALIDO", "configuracion de impresora invalida");
  }
  if (bytes.length === 0) {
    return fallo("TARGET_INVALIDO", "el payload esta vacio");
  }
  if (bytes.length > limite) {
    return fallo("TARGET_INVALIDO", `el payload excede el limite de ${limite} bytes`);
  }

  // d. DNS: una sola resolucion; se validan TODAS las direcciones.
  // Un host que no resuelve es una mala configuracion (no una amenaza
  // detectada): TARGET_INVALIDO, no TARGET_BLOQUEADO.
  let direcciones: string[];
  let temporizadorDns: NodeJS.Timeout | undefined;
  try {
    const limiteDns = new Promise<"timeout">((resolve) => {
      temporizadorDns = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    const consulta = dns.promises.lookup(host, { all: true });
    // Si el timeout gana, la consulta pendiente no debe rechazar sin manejar.
    consulta.catch(() => undefined);
    const r = await Promise.race([consulta, limiteDns]);
    if (r === "timeout") return fallo("TIMEOUT_CONEXION", "tiempo de resolucion DNS agotado");
    direcciones = r.map((x) => x.address);
  } catch {
    return fallo("TARGET_INVALIDO", "no se pudo resolver el host");
  } finally {
    clearTimeout(temporizadorDns);
  }
  if (direcciones.length === 0) {
    return fallo("TARGET_INVALIDO", "no se pudo resolver el host");
  }
  for (const d of direcciones) {
    const rango = rangoBloqueado(d, permitirLoopback);
    if (rango) return fallo("TARGET_BLOQUEADO", `destino bloqueado: ${rango}`);
  }

  // Pin: conectar a una IP literal ya validada, jamas re-resolver.
  // Direcciones en orden de resolucion: si la primera familia falla (p. ej.
  // AAAA primero y la impresora solo habla IPv4), se intenta la siguiente
  // antes de reportar el fallo — el ultimo error es el que se reporta.

  // Una vez entregado el primer byte al socket JAMAS se prueba otra direccion:
  // reenviar el recibo completo imprimiria un duplicado.
  let bytesEnviados = false;

  const intentar = (ip: string): Promise<ResultadoEnvio> =>
    new Promise<ResultadoEnvio>((resolve) => {
      let terminado = false;
      let escrituraCompleta = false;
      const socket = net.createConnection({ host: ip, port: puerto });
      let conectado = false;

      // `terminar` cierra sobre `timer`, declarado despues: seguro porque los
      // eventos de conexion de Node siempre llegan asincronicamente, despues
      // de que esta funcion sincronica termina de construir el socket.
      let graciaTimer: NodeJS.Timeout | undefined;
      const terminar = (r: ResultadoEnvio, destruirYa = true) => {
        if (terminado) return;
        terminado = true;
        clearTimeout(timer);
        if (destruirYa) socket.destroy();
        resolve(r);
      };

      // Drena lo que la impresora responda (estado): bytes sin leer harian que
      // el cierre se convierta en RST y descartaria la cola del recibo.
      socket.on("data", () => undefined);

      const timer = setTimeout(() => {
        terminar(
          conectado
            ? fallo("ERROR_TRANSPORTE", "tiempo de escritura agotado")
            : fallo("TIMEOUT_CONEXION", "tiempo de conexion agotado"),
        );
      }, timeoutMs);

      socket.on("error", () => {
        terminar(fallo("ERROR_TRANSPORTE", "error de transporte con la impresora"));
      });
      socket.on("close", () => {
        clearTimeout(graciaTimer);
        socket.destroy();
        if (terminado) return;
        // Las impresoras ESC/POS suelen cerrar (o resetear) el socket apenas
        // reciben el trabajo. Si TODOS los bytes ya se escribieron, eso es
        // una impresion exitosa, no un fallo; solo un cierre ANTES de
        // completar la escritura es un error real.
        if (escrituraCompleta) {
          terminar({ ok: true, bytesEscritos: bytes.length });
        } else {
          terminar(fallo("ERROR_TRANSPORTE", "conexion cerrada antes de completar el envio"));
        }
      });
      socket.on("connect", () => {
        conectado = true;
        bytesEnviados = true;
        socket.write(Buffer.from(bytes), (err) => {
          if (err) {
            terminar(fallo("ERROR_TRANSPORTE", "error de transporte con la impresora"));
            return;
          }
          escrituraCompleta = true;
          // Exito al vaciar la escritura: no se espera el cierre del peer;
          // un RST/timeout posterior ya no cambia el resultado.
          // Cierre graceful: FIN ahora; destruir al 'close' o tras ~1 s.
          socket.end();
          graciaTimer = setTimeout(() => socket.destroy(), 1000);
          graciaTimer.unref();
          terminar({ ok: true, bytesEscritos: bytes.length }, false);
        });
      });
    });

  let ultimoFallo: ResultadoEnvio | null = null;
  for (const ip of direcciones) {
    const r = await intentar(ip);
    if (r.ok) return r;
    // Un bloqueo de guardia no mejora reintentando otra direccion del mismo
    // host (todas ya pasaron el filtro, esto es defensa en profundidad).
    if (!r.ok && r.code === "TARGET_BLOQUEADO") return r;
    ultimoFallo = r;
    if (bytesEnviados) break;
  }
  return ultimoFallo!;
}
