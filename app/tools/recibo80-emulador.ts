/**
 * Recibo80 ESC/POS emulator — local capture script (factura-print-80mm.md T2, S4).
 *
 * Renders a FIXTURE receipt to ESC/POS bytes and prints either the virtual
 * paper (default) or a hex dump. No hardware, no network.
 *
 * Usage:
 *   pnpm exec tsx tools/recibo80-emulador.ts [--hex] [--no-qr]
 */

import { construirRecibo80Layout, type Recibo80Entrada } from "../src/modules/venta/domain/recibo80";
import {
  interpretarEscpos,
  renderizarReciboEscpos,
} from "../src/modules/venta/domain/recibo80-escpos";

function fixture(conQr: boolean): Recibo80Entrada {
  return {
    tipoNcf: "B02",
    ncf: "B0200000001",
    ncfVigenciaFin: "2027-12-31",
    estado: "VIGENTE",
    fechaEmision: "2026-12-21T15:30:00.000Z",
    empresa: {
      nombreComercial: "Colmado Demo",
      rnc: "101010101",
      direccionFiscal: "Calle 1, Santo Domingo",
      telefono: "809-555-0000",
    },
    sucursal: { nombre: "Sucursal Centro", direccion: "Av. Principal 5", telefono: "809-555-1111" },
    cliente: { nombre: "Consumidor Final", identificacionFiscal: null, esConsumidorFinal: true },
    usuarioNombre: "María",
    lineas: [
      { productoNombre: "Arroz", cantidad: "2", precioUnitario: "65.00", tasaItbis: "18.00", itbisLinea: "19.52", subtotalLinea: "130.00", codigo: "A1" },
      { productoNombre: "Agua", cantidad: "3", precioUnitario: "5.00", tasaItbis: "0.00", itbisLinea: "0.00", subtotalLinea: "15.00", codigo: null },
    ],
    desgloseItbis: [
      { tasa: "18.00", itbis: "19.52" },
      { tasa: "0.00", itbis: "0.00" },
    ],
    subtotalGravado: "110.48",
    subtotalExento: "15.00",
    descuento: "0.00",
    itbis: "19.52",
    total: "145.00",
    metodoPago: "EFECTIVO",
  montoRecibido: null,
  montoPagado: null,
    qrUrl: conQr ? "https://systemfact.vercel.app/facturas/demo" : null,
  };
}

function volcadoHex(bytes: Uint8Array): string {
  const filas: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const trozo = Array.from(bytes.slice(i, i + 16));
    const hex = trozo.map((b) => b.toString(16).padStart(2, "0")).join(" ");
    const asc = trozo.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ".")).join("");
    filas.push(`${i.toString(16).padStart(6, "0")}  ${hex.padEnd(47)}  ${asc}`);
  }
  return filas.join("\n");
}

function main(argv: readonly string[]): number {
  const resultado = construirRecibo80Layout(fixture(!argv.includes("--no-qr")));
  if (!resultado.ok) {
    console.error(`recibo80-emulador: layout failed (${resultado.code})`);
    return 1;
  }
  const bytes = renderizarReciboEscpos(resultado.data);
  const salida = argv.includes("--hex")
    ? volcadoHex(bytes)
    : interpretarEscpos(bytes, { columnas: resultado.data.columnas });
  process.stdout.write(`${salida}\n`);
  return 0;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}
