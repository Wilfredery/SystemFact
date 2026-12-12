/**
 * Pointer cursor contract (odd/tasks/ux-buttons-clientes-reportes.md S1).
 * Tailwind 4 preflight no longer sets `cursor: pointer` on buttons, so a single
 * global base rule must: show the pointer on every enabled button, show
 * not-allowed on disabled ones, and the Button primitive must not swallow the
 * disabled cursor with `pointer-events-none`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { buttonVariants } from "../button";

const css = readFileSync(path.resolve(__dirname, "../../../app/globals.css"), "utf8");

function reglaConSelector(fragmento: string): string {
  const bloques = css.split("}");
  const bloque = bloques.find((b) => b.includes(fragmento));
  return bloque ?? "";
}

describe("global cursor rules for buttons", () => {
  it("enabled buttons and role=button elements get cursor: pointer", () => {
    const regla = reglaConSelector("button:not(:disabled)");
    expect(regla).toContain("[role=\"button\"]:not([aria-disabled=\"true\"])");
    expect(regla).toMatch(/cursor:\s*pointer/);
  });

  it("disabled buttons get cursor: not-allowed", () => {
    const regla = reglaConSelector("button:disabled");
    expect(regla).toMatch(/cursor:\s*not-allowed/);
  });

  it("the rules live in the base layer so utilities can still override them", () => {
    const base = css.indexOf("@layer base");
    expect(base).toBeGreaterThan(-1);
    expect(css.indexOf("button:not(:disabled)")).toBeGreaterThan(base);
  });
});

describe("Button primitive disabled state", () => {
  it("does not use disabled:pointer-events-none (it would hide the not-allowed cursor)", () => {
    expect(buttonVariants({ variant: "default" })).not.toContain("disabled:pointer-events-none");
  });

  it("keeps the dimmed disabled look", () => {
    expect(buttonVariants({ variant: "default" })).toContain("disabled:opacity-50");
  });
});
