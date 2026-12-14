/**
 * Unit — the RFC 4180 CSV writer (EXP-1). No DB.
 *
 * Pins every byte-level claim: the `Arroz, 5kg "premium"` quoting/escaping case, the
 * exact `10.18` Decimal rendering (never float), CRLF record separators, the full-precision
 * Decimal across a big/small magnitude, UTF-8 output WITHOUT a BOM, and byte-determinism
 * (same inputs → identical bytes, twice).
 */

import { Decimal } from "decimal.js";
import { escribirCsv, csvBuffer } from "./csv-writer";

describe("escribirCsv — RFC 4180 quoting + precision (EXP-1)", () => {
  it("quotes a field containing comma/quote and doubles embedded quotes", () => {
    // The exact EXP-1 scenario field.
    const csv = escribirCsv(["producto", "total"], [
      ['Arroz, 5kg "premium"', "10.18"],
    ]);
    // The name becomes RFC-quoted with the inner quotes doubled: "Arroz, 5kg ""premium"""
    expect(csv).toBe('producto,total\r\n"Arroz, 5kg ""premium""",10.18\r\n');
  });

  it("renders a Decimal amount exactly as 10.18 (no float drift)", () => {
    const csv = escribirCsv(["total"], [[new Decimal("10.18")]]);
    expect(csv).toBe("total\r\n10.18\r\n");
  });

  it("keeps full Decimal precision for a large and a small magnitude", () => {
    const csv = escribirCsv(["m"], [
      [new Decimal("1234567.89")],
      [new Decimal("0.01")],
    ]);
    expect(csv).toBe("m\r\n1234567.89\r\n0.01\r\n");
  });

  it("uses CRLF between records and always ends with a trailing CRLF", () => {
    const csv = escribirCsv(["a", "b"], [
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(csv).toBe("a,b\r\n1,2\r\n3,4\r\n");
    // No lone \n anywhere.
    expect(/\r\n/.test(csv)).toBe(true);
    expect(/[^\r]\n/.test(csv)).toBe(false);
  });

  it("a header-only document (no rows) is just the header line", () => {
    expect(escribirCsv(["col1", "col2"], [])).toBe("col1,col2\r\n");
  });

  it("null/undefined cells serialize to empty; booleans and bigints to text", () => {
    const csv = escribirCsv(["x"], [[null, undefined, true, BigInt(10)]]);
    // header + one record: 4 cells → "x,,,"? header has 1 col but row has 4 — writer emits
    // all cells as given (row width is the caller's contract), so the data row is `,,,true,10`.
    expect(csv).toBe("x\r\n,,true,10\r\n");
  });
});

describe("escribirCsv — formula-metacharacter neutralization (audit run-3)", () => {
  it("prefixes a `=` formula lead with a single apostrophe", () => {
    const csv = escribirCsv(["producto"], [["=cmd|'/c calc'!A1"]]);
    expect(csv).toBe("producto\r\n'=cmd|'/c calc'!A1\r\n");
  });

  it("prefixes an `@` macro lead with a single apostrophe", () => {
    expect(escribirCsv(["x"], [["@SUM(1)"]])).toBe("x\r\n'@SUM(1)\r\n");
  });

  it("prefixes a `+` formula lead with a single apostrophe", () => {
    expect(escribirCsv(["x"], [["+4"]])).toBe("x\r\n'+4\r\n");
  });

  it("prefixes a leading Tab with a single apostrophe", () => {
    expect(escribirCsv(["x"], [["\tprefixed\tcell"]])).toBe("x\r\n'\tprefixed\tcell\r\n");
  });

  it("prefixes a `-` lead that is NOT a plain decimal number, keeps numeric negatives", () => {
    // A plain whole-lead negative decimal stays a numeric cell.
    expect(escribirCsv(["x"], [["-12.50"]])).toBe("x\r\n-12.50\r\n");
    // A dash lead that does not begin a decimal number IS neutralized.
    expect(escribirCsv(["x"], [["-cmd"]])).toBe("x\r\n'-cmd\r\n");
    expect(escribirCsv(["x"], [["-abc123"]])).toBe("x\r\n'-abc123\r\n");
    // A 12.2-range plain negative (money) is never touched either.
    expect(escribirCsv(["x"], [["-10000.00"]])).toBe("x\r\n-10000.00\r\n");
  });

  it("neutralizes a formula lead detected AFTER leading whitespace (R3-002), preserving the original spacing", () => {
    // The apostrophe is prefixed to the ORIGINAL field (interior spacing verbatim).
    expect(escribirCsv(["x"], [[" =cmd|'/c calc'!A1"]])).toBe("x\r\n' =cmd|'/c calc'!A1\r\n");
    expect(escribirCsv(["x"], [["\t=SUM(1)"]])).toBe("x\r\n'\t=SUM(1)\r\n");
    expect(escribirCsv(["x"], [["  +2"]])).toBe("x\r\n'  +2\r\n");
    expect(escribirCsv(["x"], [[" @macro"]])).toBe("x\r\n' @macro\r\n");
  });

  it("a whitespace-hidden NON-decimal dash lead is neutralized too (trimmed number check)", () => {
    expect(escribirCsv(["x"], [[" -cmd"]])).toBe("x\r\n' -cmd\r\n");
    // A whitespace-padded whole-lead decimal resolves as an ordinary value: untouched.
    expect(escribirCsv(["x"], [[" -12.50"]])).toBe("x\r\n -12.50\r\n");
  });

  it("a numeric-filled grid stays byte-identical to the pre-guard output", () => {
    expect(
      escribirCsv(["producto", "unidades", "monto"], [
        ["Arroz", "5", "10.18"],
        ["Silla", "-3", "-12.50"],
        ["", "0", "0.00"],
      ]),
    ).toBe(
      "producto,unidades,monto\r\nArroz,5,10.18\r\nSilla,-3,-12.50\r\n,0,0.00\r\n",
    );
  });
});

describe("csvBuffer — UTF-8 without BOM + determinism (EXP-1)", () => {
  it("emits UTF-8 bytes with NO byte-order-mark (first byte is the header, not 0xEF)", () => {
    const buf = csvBuffer(escribirCsv(["nombre"], [["Ana"]]));
    expect(buf[0]).toBe(0x6e); // 'n'
    // A UTF-8 BOM would be EF BB BF — assert the very first three bytes are NOT that.
    expect(buf[0]).not.toBe(0xef);
  });

  it("produces byte-identical output for identical inputs, run twice", () => {
    const hacer = (): string =>
      escribirCsv(["sku", "monto", "nombre"], [
        ["A-1", new Decimal("10.18"), "Arroz, 5kg"],
        ["B-2", "0.00", 'Silla "x"'],
      ]);
    const a = hacer();
    const b = hacer();
    expect(a).toBe(b);
    const ba = csvBuffer(a);
    const bb = csvBuffer(b);
    expect(ba.equals(bb)).toBe(true);
  });
});

describe("escribirCsv — leading control characters cannot hide a formula (audit PR-7 S3)", () => {
  const celda = (valor: string): string => escribirCsv(["h"], [[valor]]).split("\r\n")[1]!;

  it.each([
    ["\t=cmd", "'\t=cmd"],
    ["\u0000=cmd", "'\u0000=cmd"],
    ["\u0001+1", "'\u0001+1"],
    ["\u001f@SUM(A1)", "'\u001f@SUM(A1)"],
    ["\u007f=1+1", "'\u007f=1+1"],
    ["\ufeff=cmd", "'\ufeff=cmd"],
    ["\u0002\u0003 =cmd", "'\u0002\u0003 =cmd"],
    ["\u0001-abc", "'\u0001-abc"],
  ])("neutralizes %j", (entrada, esperado) => {
    expect(celda(entrada)).toBe(esperado);
  });

  it("still leaves ordinary text and plain numbers untouched", () => {
    expect(celda("Arroz")).toBe("Arroz");
    expect(celda("-12.50")).toBe("-12.50");
    expect(celda("12.50")).toBe("12.50");
  });
});
