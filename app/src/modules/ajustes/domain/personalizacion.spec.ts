import {
  contraste,
  derivarAcentoOscuro,
  derivarZonaOscura,
  ERROR_CONTRASTE_INSUFICIENTE,
  ERROR_HEX_INVALIDO,
  esHexValido,
  luminanciaRelativa,
  normalizarHex,
  validarParAcento,
  validarZonaClara,
} from "./personalizacion";

describe("esHexValido / normalizarHex", () => {
  it("accepts #RGB and #RRGGBB case-insensitively", () => {
    expect(esHexValido("#2e7d32")).toBe(true);
    expect(esHexValido("#2E7D32")).toBe(true);
    expect(esHexValido("#fff")).toBe(true);
    expect(esHexValido("#AbC")).toBe(true);
  });

  it("normalizes to canonical uppercase 6-digit hex (#RGB expands each digit)", () => {
    expect(normalizarHex("#abc")).toBe("#AABBCC");
    expect(normalizarHex("#2e7d32")).toBe("#2E7D32");
    expect(normalizarHex("#FFFFFF")).toBe("#FFFFFF");
  });

  it.each([
    "",
    "2e7d32",
    "#12",
    "#1234",
    "#12345",
    "#1234567",
    "#GGGGGG",
    " #fff",
    "#fff ",
    "rgb(0, 0, 0)",
    "#fff\n",
  ])("rejects invalid hex %p", (valor) => {
    expect(esHexValido(valor)).toBe(false);
    expect(normalizarHex(valor)).toBeNull();
  });
});

describe("WCAG arithmetic (JD-validated constants)", () => {
  it("computes relative luminance for the ratified anchors", () => {
    expect(luminanciaRelativa("#FFFFFF")).toBeCloseTo(1, 5);
    expect(luminanciaRelativa("#000000")).toBeCloseTo(0, 5);
    expect(luminanciaRelativa("#858585")).toBeCloseTo(0.2345, 3);
    expect(luminanciaRelativa("#2B2B2B")).toBeCloseTo(0.0242, 3);
  });

  it("computes symmetric contrast ratios anchored to 21:1 for white/black", () => {
    expect(contraste("#FFFFFF", "#000000")).toBeCloseTo(21, 1);
    expect(contraste("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
  });

  it("encodes the #858585 dead band: white 3.69:1 and ink 3.83/3.84:1 both fail 4.5:1", () => {
    expect(contraste("#858585", "#FFFFFF")).toBeCloseTo(3.69, 2);
    const contraTinta = contraste("#858585", "#2B2B2B");
    expect(contraTinta).toBeGreaterThan(3.8);
    expect(contraTinta).toBeLessThan(3.9);
    expect(contraste("#858585", "#FFFFFF")).toBeLessThan(4.5);
    expect(contraTinta).toBeLessThan(4.5);
  });

  it("pins the light-registry thresholds: white passes iff L<=0.1833 and #2b2b2b iff L>=0.2837", () => {
    const tinta = luminanciaRelativa("#2B2B2B");
    const limiteBlanco = 1.05 / 4.5 - 0.05;
    const limiteTinta = 4.5 * (tinta + 0.05) - 0.05;
    expect(limiteBlanco).toBeCloseTo(0.1833, 4);
    expect(limiteTinta).toBeCloseTo(0.2837, 4);

    expect(luminanciaRelativa("#767676")).toBeLessThanOrEqual(limiteBlanco);
    expect(contraste("#767676", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(luminanciaRelativa("#777777")).toBeGreaterThan(limiteBlanco);
    expect(contraste("#777777", "#FFFFFF")).toBeLessThan(4.5);

    expect(luminanciaRelativa("#919191")).toBeLessThan(limiteTinta);
    expect(contraste("#919191", "#2B2B2B")).toBeLessThan(4.5);
    expect(luminanciaRelativa("#929292")).toBeGreaterThanOrEqual(limiteTinta);
    expect(contraste("#929292", "#2B2B2B")).toBeGreaterThanOrEqual(4.5);
  });

  it("pins the light crossover at L≈0.229", () => {
    const tinta = luminanciaRelativa("#2B2B2B");
    const cruce = Math.sqrt(1.05 * (tinta + 0.05)) - 0.05;
    expect(cruce).toBeCloseTo(0.229, 3);
    const grisCercano = "#828282"; // L just below the crossover: white is the closer candidate
    const l = luminanciaRelativa(grisCercano);
    expect(l).toBeLessThan(0.229);
    expect(contraste(grisCercano, "#FFFFFF")).toBeGreaterThan(contraste(grisCercano, "#2B2B2B"));
  });

  it("pairs the documented reference ratios", () => {
    expect(contraste("#2E7D32", "#242424")).toBeCloseTo(3.03, 2);
    expect(contraste("#66BB6A", "#242424")).toBeCloseTo(6.56, 2);
    expect(contraste("#66BB6A", "#1A1A1A")).toBeCloseTo(7.36, 2);
    expect(contraste("#9E9E9E", "#2B2B2B")).toBeCloseTo(5.28, 2);
    expect(contraste("#9E9E9E", "#666666")).toBeCloseTo(2.14, 2);
    expect(contraste("#E8F5E9", "#2B2B2B")).toBeCloseTo(12.59, 2);
    expect(contraste("#F2F2F2", "#2B2B2B")).toBeCloseTo(12.65, 2);
    expect(contraste("#243B2D", "#E8E8E8")).toBeCloseTo(9.86, 2);
    expect(contraste("#E9B949", "#FFFFFF")).toBeCloseTo(1.83, 2);
    expect(contraste("#E9B949", "#2B2B2B")).toBeCloseTo(7.75, 2);
  });
});

describe("validarParAcento", () => {
  it("returns HEX_INVALIDO for malformed input instead of throwing", () => {
    for (const malo of ["", "2e7d32", "#12345", "#GGGGGG"]) {
      const resultado = validarParAcento(malo, "CLARO");
      expect(resultado.ok).toBe(false);
      if (!resultado.ok) {
        expect(resultado.error.codigo).toBe(ERROR_HEX_INVALIDO);
        expect(resultado.error.contexto.valor).toBe(malo);
      }
    }
  });

  it("CLARO: #2e7d32 keeps its accent and picks white at 5.13:1 (canonical uppercase)", () => {
    const resultado = validarParAcento("#2e7d32", "CLARO");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.accentHex).toBe("#2E7D32");
    expect(resultado.valor.accentFgHex).toBe("#FFFFFF");
    expect(resultado.valor.contraste).toBeCloseTo(5.13, 2);
    expect(resultado.valor.ajustado).toBe(false);
  });

  it("CLARO: #e9b949 picks #2b2b2b at 7.75:1 without adjustment", () => {
    const resultado = validarParAcento("#E9B949", "CLARO");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.accentHex).toBe("#E9B949");
    expect(resultado.valor.accentFgHex).toBe("#2B2B2B");
    expect(resultado.valor.contraste).toBeCloseTo(7.75, 2);
    expect(resultado.valor.ajustado).toBe(false);
  });

  it("CLARO: fast-path boundaries — #767676 passes white, #777777 is dead band and adjusts", () => {
    const blanco = validarParAcento("#767676", "CLARO");
    expect(blanco.ok).toBe(true);
    if (!blanco.ok) throw new Error("expected ok");
    expect(blanco.valor.accentHex).toBe("#767676");
    expect(blanco.valor.accentFgHex).toBe("#FFFFFF");
    expect(blanco.valor.ajustado).toBe(false);
    expect(blanco.valor.contraste).toBeGreaterThanOrEqual(4.5);

    const muerto = validarParAcento("#777777", "CLARO");
    expect(muerto.ok).toBe(true);
    if (!muerto.ok) throw new Error("expected ok");
    expect(muerto.valor.ajustado).toBe(true);
    expect(muerto.valor.contraste).toBeGreaterThanOrEqual(4.5);
  });

  it("CLARO: fast-path boundaries — #929292 passes #2b2b2b, #919191 is dead band and adjusts", () => {
    const tinta = validarParAcento("#929292", "CLARO");
    expect(tinta.ok).toBe(true);
    if (!tinta.ok) throw new Error("expected ok");
    expect(tinta.valor.accentHex).toBe("#929292");
    expect(tinta.valor.accentFgHex).toBe("#2B2B2B");
    expect(tinta.valor.ajustado).toBe(false);
    expect(tinta.valor.contraste).toBeGreaterThanOrEqual(4.5);

    const muerto = validarParAcento("#919191", "CLARO");
    expect(muerto.ok).toBe(true);
    if (!muerto.ok) throw new Error("expected ok");
    expect(muerto.valor.ajustado).toBe(true);
    expect(muerto.valor.contraste).toBeGreaterThanOrEqual(4.5);
  });

  it("CLARO: #858585 dead band is minimally adjusted until a candidate reaches >=4.5:1", () => {
    const resultado = validarParAcento("#858585", "CLARO");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    const { accentHex, accentFgHex, contraste: ratio, ajustado } = resultado.valor;
    expect(ajustado).toBe(true);
    expect(accentHex).toMatch(/^#[0-9A-F]{6}$/);
    expect(accentHex).not.toBe("#858585");
    expect(["#FFFFFF", "#2B2B2B"]).toContain(accentFgHex);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(contraste(accentHex, accentFgHex)).toBeCloseTo(ratio, 5);
    const otro = accentFgHex === "#FFFFFF" ? "#2B2B2B" : "#FFFFFF";
    expect(ratio).toBeGreaterThanOrEqual(contraste(accentHex, otro));
  });

  it("OSCURO: candidates are white and #1a1a1a — #66bb6a picks #1a1a1a at 7.36:1", () => {
    const resultado = validarParAcento("#66bb6a", "OSCURO");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.accentHex).toBe("#66BB6A");
    expect(resultado.valor.accentFgHex).toBe("#1A1A1A");
    expect(resultado.valor.contraste).toBeCloseTo(7.36, 2);
    expect(resultado.valor.ajustado).toBe(false);
  });

  it("OSCURO: #2e7d32 picks white at 5.13:1 (#1a1a1a only reaches 3.39:1)", () => {
    const resultado = validarParAcento("#2E7D32", "OSCURO");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.accentFgHex).toBe("#FFFFFF");
    expect(resultado.valor.contraste).toBeCloseTo(5.13, 2);
    expect(resultado.valor.ajustado).toBe(false);
  });

  it("OSCURO: also adjusts through its own dead band (#7a7a7a fails both white 4.29:1 and #1a1a1a 4.06:1)", () => {
    expect(contraste("#7A7A7A", "#FFFFFF")).toBeLessThan(4.5);
    expect(contraste("#7A7A7A", "#1A1A1A")).toBeLessThan(4.5);
    const resultado = validarParAcento("#7a7a7a", "OSCURO");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.ajustado).toBe(true);
    expect(resultado.valor.contraste).toBeGreaterThanOrEqual(4.5);
    expect(["#FFFFFF", "#1A1A1A"]).toContain(resultado.valor.accentFgHex);
  });
});

describe("derivarAcentoOscuro", () => {
  it("returns HEX_INVALIDO for malformed input", () => {
    const resultado = derivarAcentoOscuro("not-a-hex");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.error.codigo).toBe(ERROR_HEX_INVALIDO);
  });

  it("#2e7d32 fails the dark surface floor at 3.03:1 and derives a passing value", () => {
    const resultado = derivarAcentoOscuro("#2e7d32");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    const { hex, contrasteSuperficie, contrasteSuperficieAtenuada, ajustado } = resultado.valor;
    expect(ajustado).toBe(true);
    expect(hex).toMatch(/^#[0-9A-F]{6}$/);
    expect(hex).not.toBe("#2E7D32");
    expect(contrasteSuperficieAtenuada).toBeGreaterThanOrEqual(4.5);
    expect(contrasteSuperficie).toBeGreaterThanOrEqual(3);
    expect(contrasteSuperficieAtenuada).toBeCloseTo(contraste(hex, "#242424"), 5);
    expect(contrasteSuperficie).toBeCloseTo(contraste(hex, "#1A1A1A"), 5);
  });

  it("#66bb6a passes as-is at 7.36:1 on #1a1a1a and 6.56:1 on #242424", () => {
    const resultado = derivarAcentoOscuro("#66bb6a");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.hex).toBe("#66BB6A");
    expect(resultado.valor.ajustado).toBe(false);
    expect(resultado.valor.contrasteSuperficie).toBeCloseTo(7.36, 2);
    expect(resultado.valor.contrasteSuperficieAtenuada).toBeCloseTo(6.56, 2);
  });
});

describe("validarZonaClara", () => {
  it("returns HEX_INVALIDO for malformed input", () => {
    const resultado = validarZonaClara("#zzz", "cuerpo");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.error.codigo).toBe(ERROR_HEX_INVALIDO);
  });

  it("rejects #9e9e9e for cabecera (ink 5.28:1 passes, muted 2.14:1 fails)", () => {
    const resultado = validarZonaClara("#9e9e9e", "cabecera");
    expect(resultado.ok).toBe(false);
    if (resultado.ok) throw new Error("expected rejection");
    expect(resultado.error.codigo).toBe(ERROR_CONTRASTE_INSUFICIENTE);
    expect(resultado.error.contexto.contrasteTinta).toBeCloseTo(5.28, 2);
    expect(resultado.error.contexto.contrasteTintaAtenuada).toBeCloseTo(2.14, 2);
  });

  it("accepts #9e9e9e for cuerpo (ink floor only) and canonicalizes it", () => {
    const resultado = validarZonaClara("#9e9e9e", "cuerpo");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.hex).toBe("#9E9E9E");
    expect(resultado.valor.zona).toBe("cuerpo");
    expect(resultado.valor.contrasteTinta).toBeCloseTo(5.28, 2);
    expect(resultado.valor.contrasteTintaAtenuada).toBeCloseTo(2.14, 2);
  });

  it("accepts the documented light zone examples (cabecera needs both floors)", () => {
    const cabecera = validarZonaClara("#e8f5e9", "cabecera");
    expect(cabecera.ok).toBe(true);
    if (!cabecera.ok) throw new Error("expected ok");
    expect(cabecera.valor.contrasteTinta).toBeCloseTo(12.59, 2);
    expect(cabecera.valor.contrasteTinta).toBeGreaterThanOrEqual(4.5);
    expect(cabecera.valor.contrasteTintaAtenuada).toBeGreaterThanOrEqual(4.5);

    const cuerpo = validarZonaClara("#f2f2f2", "cuerpo");
    expect(cuerpo.ok).toBe(true);
    if (!cuerpo.ok) throw new Error("expected ok");
    expect(cuerpo.valor.contrasteTinta).toBeCloseTo(12.65, 2);
  });

  it("rejects a too-dark light zone in both zones", () => {
    for (const zona of ["cabecera", "cuerpo"] as const) {
      const resultado = validarZonaClara("#243b2d", zona);
      expect(resultado.ok).toBe(false);
      if (!resultado.ok) expect(resultado.error.codigo).toBe(ERROR_CONTRASTE_INSUFICIENTE);
    }
  });

  it("accepts #9e9e9e for sidebar (ink floor only, like cuerpo) and canonicalizes it", () => {
    const resultado = validarZonaClara("#9e9e9e", "sidebar");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.hex).toBe("#9E9E9E");
    expect(resultado.valor.zona).toBe("sidebar");
    expect(resultado.valor.contrasteTinta).toBeCloseTo(5.28, 2);
  });

  it("rejects a too-dark light sidebar zone", () => {
    const resultado = validarZonaClara("#243b2d", "sidebar");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.error.codigo).toBe(ERROR_CONTRASTE_INSUFICIENTE);
  });
});

describe("derivarZonaOscura", () => {
  it("returns HEX_INVALIDO for malformed input", () => {
    const resultado = derivarZonaOscura("#12", "cuerpo");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.error.codigo).toBe(ERROR_HEX_INVALIDO);
  });

  it("#e8f5e9 (cuerpo) derives a darker value passing the dark ink floor >=4.5:1", () => {
    expect(contraste("#E8F5E9", "#E8E8E8")).toBeLessThan(4.5);
    const resultado = derivarZonaOscura("#e8f5e9", "cuerpo");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    const { hex, contrasteTinta, contrasteTintaAtenuada, ajustado } = resultado.valor;
    expect(ajustado).toBe(true);
    expect(hex).toMatch(/^#[0-9A-F]{6}$/);
    expect(hex).not.toBe("#E8F5E9");
    expect(contrasteTinta).toBeGreaterThanOrEqual(4.5);
    expect(contrasteTinta).toBeCloseTo(contraste(hex, "#E8E8E8"), 5);
    expect(contrasteTintaAtenuada).toBeCloseTo(contraste(hex, "#A3A3A3"), 5);
  });

  it("#e8f5e9 (cabecera) derives a value passing BOTH dark ink floors >=4.5:1", () => {
    const resultado = derivarZonaOscura("#e8f5e9", "cabecera");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.ajustado).toBe(true);
    expect(resultado.valor.contrasteTinta).toBeGreaterThanOrEqual(4.5);
    expect(resultado.valor.contrasteTintaAtenuada).toBeGreaterThanOrEqual(4.5);
  });

  it("#e8f5e9 (sidebar) derives a darker value passing the dark ink floor >=4.5:1", () => {
    const resultado = derivarZonaOscura("#e8f5e9", "sidebar");
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) throw new Error("expected ok");
    expect(resultado.valor.ajustado).toBe(true);
    expect(resultado.valor.contrasteTinta).toBeGreaterThanOrEqual(4.5);
  });

  it("#243b2d passes as-is in cabecera (9.86:1 vs dark ink and 4.79:1 vs dark muted)", () => {
    const cabecera = derivarZonaOscura("#243b2d", "cabecera");
    expect(cabecera.ok).toBe(true);
    if (!cabecera.ok) throw new Error("expected ok");
    expect(cabecera.valor.hex).toBe("#243B2D");
    expect(cabecera.valor.ajustado).toBe(false);
    expect(cabecera.valor.contrasteTinta).toBeCloseTo(9.86, 2);
    expect(cabecera.valor.contrasteTintaAtenuada).toBeGreaterThanOrEqual(4.5);
    expect(cabecera.valor.contrasteTintaAtenuada).toBeCloseTo(4.79, 2);

    const cuerpo = derivarZonaOscura("#243b2d", "cuerpo");
    expect(cuerpo.ok).toBe(true);
    if (!cuerpo.ok) throw new Error("expected ok");
    expect(cuerpo.valor.hex).toBe("#243B2D");
    expect(cuerpo.valor.ajustado).toBe(false);
    expect(cuerpo.valor.contrasteTinta).toBeCloseTo(9.86, 2);
  });
});
