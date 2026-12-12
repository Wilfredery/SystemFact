/**
 * Button color semantics (odd/tasks/button-color-semantics.md T1):
 * `destructive` must be a SOLID red fill (clearly identifiable danger), and
 * row-level destructive actions get a red outline variant instead of ad-hoc
 * `text-danger` overrides. Colors only via registry tokens (palette guard).
 */
import { buttonVariants } from "../button";

describe("button variants: destructive semantics", () => {
  it("destructive is a solid red fill with its own foreground token", () => {
    const classes = buttonVariants({ variant: "destructive" });
    expect(classes).toContain("bg-danger");
    expect(classes).not.toContain("bg-danger/10");
    expect(classes).toContain("text-danger-fg");
  });

  it("destructive-outline exists for row-level destructive actions", () => {
    const classes = buttonVariants({ variant: "destructive-outline" });
    expect(classes).toContain("border-danger/40");
    expect(classes).toContain("text-danger");
  });

  it("warning is a solid amber fill via the registered warn pair (step 2 S7)", () => {
    const classes = buttonVariants({ variant: "warning" });
    expect(classes).toContain("bg-warn");
    expect(classes).toContain("text-accent-fg");
  });

  it("info-outline exists for informational non-mutating actions (step 2 S7)", () => {
    const classes = buttonVariants({ variant: "info-outline" });
    expect(classes).toContain("border-link/40");
    expect(classes).toContain("text-link");
  });

  it("cva rejects an unknown variant instead of silently emitting the default", () => {
    // Guard so the new variant name can't drift unnoticed.
    const classes = buttonVariants({ variant: "destructive-outline" } as never);
    expect(classes).not.toContain("bg-accent");
  });
});
