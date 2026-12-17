import {
  ACENTO_FG_PREDETERMINADO_HEX,
  ACENTO_PREDETERMINADO_HEX,
  construirCssPersonalizacion,
  resumenAcentoGuardado,
  resumenAcentoPredeterminado,
} from "./variables-css";

const GUARDADO = {
  accentHex: "#1A6FB5",
  accentFgHex: "#FFFFFF",
  accentOscuroHex: "#5AA9E6",
  zonaHeaderHex: "#E8F5E9",
  zonaBodyHex: "#F2F2F2",
  zonaSidebarHex: "#E3F2FD",
  zonaHeaderHexOscuro: "#243B2D",
  zonaBodyHexOscuro: "#1F3A24",
  zonaSidebarHexOscuro: "#1F2A44",
};

describe("per-empresa brand color CSS variables (S3)", () => {
  it("no stored row renders no override (ratified defaults untouched)", () => {
    expect(construirCssPersonalizacion(null)).toBe("");
  });

  it("emits validated accent + fg + zones in both registries, never raw CSS", () => {
    const css = construirCssPersonalizacion(GUARDADO);
    expect(css).toContain(":root");
    expect(css).toContain("--accent: #1A6FB5;");
    expect(css).toContain("--accent-fg: #FFFFFF;");
    expect(css).toContain("--zone-header: #E8F5E9;");
    expect(css).toContain("--zone-body: #F2F2F2;");
    expect(css).toContain("--zone-sidebar: #E3F2FD;");
    expect(css).toContain(":root.dark");
    expect(css).toContain("--zone-header: #243B2D;");
    expect(css).toContain("--zone-body: #1F3A24;");
    expect(css).toContain("--zone-sidebar: #1F2A44;");
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toContain(":root:not(.tema-claro)");
  });

  it("recomputes the dark fg pair for the dark registry candidate set", () => {
    const css = construirCssPersonalizacion(GUARDADO);
    // #5AA9E6 on dark: white 2.46:1 fails, dark ink #1A1A1A 8.53:1 passes.
    expect(css).toContain("--accent-fg: #1A1A1A;");
  });

  it("falls back to the ratified dark accent pair when accentOscuroHex is null", () => {
    const css = construirCssPersonalizacion({
      ...GUARDADO,
      accentHex: ACENTO_PREDETERMINADO_HEX,
      accentFgHex: ACENTO_FG_PREDETERMINADO_HEX,
      accentOscuroHex: null,
    });
    expect(css).toContain("--accent: #66BB6A;");
    expect(css).toContain("--accent-fg: #1A1A1A;");
  });

  it.each([
    "red; } body { background: url(https://evil.example)",
    "url(https://evil.example)",
    "rgb(0,0,0)",
    "#12345",
    "#GGGGGG",
  ])("never interpolates an invalid stored hex %p", (malo) => {
    const css = construirCssPersonalizacion({
      accentHex: malo,
      accentFgHex: "#FFFFFF",
      accentOscuroHex: malo,
      zonaHeaderHex: malo,
      zonaBodyHex: malo,
      zonaSidebarHex: malo,
      zonaHeaderHexOscuro: malo,
      zonaBodyHexOscuro: malo,
      zonaSidebarHexOscuro: malo,
    });
    expect(css).not.toContain("evil");
    expect(css).not.toContain("url(");
    expect(css).not.toContain(malo);
  });

  it("returns empty CSS when no stored value is a valid hex", () => {
    expect(
      construirCssPersonalizacion({
        accentHex: "",
        accentFgHex: "#FFFFFF",
        accentOscuroHex: null,
        zonaHeaderHex: "",
        zonaBodyHex: "",
        zonaSidebarHex: "",
        zonaHeaderHexOscuro: null,
        zonaBodyHexOscuro: null,
        zonaSidebarHexOscuro: null,
      }),
    ).toBe("");
  });

  it("drops a zone whose dark counterpart is missing (transparent, never the light hex in dark)", () => {
    const css = construirCssPersonalizacion({
      ...GUARDADO,
      zonaHeaderHexOscuro: null,
    });
    // In the dark rule the header hook resets to transparent instead of
    // inheriting the light zone color.
    expect(css).toMatch(/:root\.dark\s*\{[^}]*--zone-header:\s*transparent;/s);
  });

  it("drops the sidebar zone whose dark counterpart is missing (transparent, never the light hex in dark)", () => {
    const css = construirCssPersonalizacion({
      ...GUARDADO,
      zonaSidebarHexOscuro: null,
    });
    expect(css).toMatch(/:root\.dark\s*\{[^}]*--zone-sidebar:\s*transparent;/s);
  });
});

describe("accent pair readout (server-computed, S3)", () => {
  it("the ratified default is verified: 5.13:1 vs fg and 5.13:1 vs surface", () => {
    const r = resumenAcentoPredeterminado();
    expect(r.accentHex).toBe("#2E7D32");
    expect(r.accentFgHex).toBe("#FFFFFF");
    expect(r.contrasteConFg).toBeCloseTo(5.13, 2);
    expect(r.contrasteConFondo).toBeCloseTo(5.13, 2);
    expect(r.contrasteVerificado).toBe(true);
  });

  it("reports verified=false if stored values somehow fail AA", () => {
    const r = resumenAcentoGuardado({
      accentHex: "#E9B949",
      accentFgHex: "#FFFFFF",
      accentOscuroHex: "#E9B949",
      zonaHeaderHex: null,
      zonaBodyHex: null,
      zonaSidebarHex: null,
      zonaHeaderHexOscuro: null,
      zonaBodyHexOscuro: null,
      zonaSidebarHexOscuro: null,
    });
    expect(r.contrasteVerificado).toBe(false);
  });
});
