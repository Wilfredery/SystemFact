/**
 * Cobros domain — the board's bucket selection (cobros-bucket-filter S1/S4/S8).
 *
 * No DB, no browser: the vista enum, its tuple and the URL parse are pure TS, so
 * this suite pins them without SQL. The SQL-side semantics of each bucket need a
 * real Postgres (they ride `diasVencidoSql`/`plazoClienteSql`) and are pinned by
 * the tablero integration suite, never here.
 *
 * Pins:
 *   1. `VISTAS_TABLERO` is the frozen, ordered bucket list (S1) — the chips render
 *      from it and `TODAS` is the S4 default;
 *   2. `parsearVistaTablero` maps a URL value onto a bucket, and an
 *      absent/unknown/multi-valued `?vista=` falls back to `TODAS` (S4);
 *   3. SINGLE-SOURCE guard (S8): the HTTP zod enum and the route shell both derive
 *      from `VISTAS_TABLERO` — neither re-lists the bucket names, so a new bucket
 *      can never exist in one layer only.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  VISTAS_TABLERO,
  VISTA_TABLERO_POR_DEFECTO,
  esVistaTablero,
  parsearVistaTablero,
  type VistaTableroCxc,
} from "./vista-tablero";
import { zConsultarSaldoCxcInput } from "../http/validations";

describe("VISTAS_TABLERO (S1/S4 — one ordered bucket list, TODAS first)", () => {
  it("is the frozen ordered list of the four board views", () => {
    expect(VISTAS_TABLERO).toEqual(["TODAS", "EN_MORA", "PARCIAL", "PENDIENTE"]);
    // The default (S4) IS a member of the tuple, never a fifth literal.
    expect(VISTAS_TABLERO).toContain(VISTA_TABLERO_POR_DEFECTO);
    expect(VISTA_TABLERO_POR_DEFECTO).toBe("TODAS");
  });

  it("esVistaTablero accepts exactly the tuple members", () => {
    for (const vista of VISTAS_TABLERO) {
      expect(esVistaTablero(vista)).toBe(true);
    }
    for (const ajeno of ["", "MORA", "en_mora", "PARCIALES", null, undefined, 3]) {
      expect(esVistaTablero(ajeno)).toBe(false);
    }
  });
});

describe("parsearVistaTablero (S4 — URL state, default TODAS)", () => {
  it("maps every tuple member onto itself", () => {
    for (const vista of VISTAS_TABLERO) {
      expect(parsearVistaTablero(vista)).toBe(vista);
    }
  });

  it("falls back to TODAS for absent, blank, unknown or multi-valued params", () => {
    // Absent / blank / typo / case-mismatch: an invalid deep link never breaks the
    // page, it just shows the unfiltered board (the CSP walker visits without params).
    expect(parsearVistaTablero(undefined)).toBe("TODAS");
    expect(parsearVistaTablero("")).toBe("TODAS");
    expect(parsearVistaTablero("mora")).toBe("TODAS");
    expect(parsearVistaTablero("VENCIDA")).toBe("TODAS");
    // A repeated param keeps its FIRST value, the reportes deep-link convention.
    expect(parsearVistaTablero(["EN_MORA", "PARCIAL"])).toBe("EN_MORA");
    expect(parsearVistaTablero(["basura", "PARCIAL"])).toBe("TODAS");
    expect(parsearVistaTablero([])).toBe("TODAS");
  });
});

describe("single source of truth for the vista names (S8)", () => {
  it("the HTTP zod enum accepts exactly the tuple members and rejects anything else", () => {
    for (const vista of VISTAS_TABLERO) {
      const parsed = zConsultarSaldoCxcInput.safeParse({ vista });
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data?.vista).toBe(vista);
    }
    for (const ajeno of ["mora", "PARCIALES", "", 3, null]) {
      expect(zConsultarSaldoCxcInput.safeParse({ vista: ajeno }).success).toBe(false);
    }
    // Absent stays valid: every pre-existing caller omits `vista` (TODAS semantics).
    expect(zConsultarSaldoCxcInput.safeParse({ left: undefined }).success).toBe(true);
    expect(zConsultarSaldoCxcInput.safeParse(undefined).success).toBe(true);
  });

  it("the HTTP schema builds its enum FROM the tuple, never from a re-listed array", () => {
    const fuente = readFileSync(join(__dirname, "../http/validations.ts"), "utf8");
    expect(fuente).toMatch(/z\.enum\(\s*VISTAS_TABLERO\b/);
  });

  it("the route shell parses ?vista= through the domain helper, never a local list", () => {
    const fuente = readFileSync(join(__dirname, "../../../app/(app)/cobros/cxc-board/page.tsx"), "utf8");
    expect(fuente).toContain("parsearVistaTablero");
    // No second copy of the bucket names in the route shell.
    for (const vista of ["EN_MORA", "PARCIAL", "PENDIENTE"] as readonly VistaTableroCxc[]) {
      expect(fuente).not.toContain(`"${vista}"`);
    }
  });
});
