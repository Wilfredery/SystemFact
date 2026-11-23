/**
 * @jest-environment jsdom
 *
 * Public legal pages (odd/tasks/legal-compliance-pages.md S2-S5): the version shown comes from the
 * single domain constant, the cookie posture is stated truthfully, the roles are named, fiscal
 * responsibility and the liability limit are present, and each page links to the other.
 */

import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import {
  LEGAL_DOCUMENTS,
  LEGAL_ENTITY,
} from "@/modules/legal/domain/legal-documents";
import { formatearFechaVigencia } from "@/components/legal/LegalDocumentShell";
import PrivacidadPage from "./privacidad/page";
import TerminosPage from "./terminos/page";

describe("formatearFechaVigencia", () => {
  it("turns an ISO date into dd/mm/yyyy without touching Date", () => {
    expect(formatearFechaVigencia("2026-11-22")).toBe("22/11/2026");
    expect(formatearFechaVigencia("2027-01-05")).toBe("05/01/2027");
  });
});

describe("/privacidad", () => {
  it("shows its title, version and effective date from the domain constant", () => {
    render(<PrivacidadPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Política de privacidad" }),
    ).toBeInTheDocument();
    const { version, vigenteDesde } = LEGAL_DOCUMENTS.privacidad;
    expect(
      screen.getByText(
        `Versión ${version} · Vigente desde ${formatearFechaVigencia(vigenteDesde)}`,
      ),
    ).toBeInTheDocument();
  });

  it("states strictly necessary cookies only and no trackers (S4)", () => {
    render(<PrivacidadPage />);

    expect(
      screen.getByText(/únicamente cookies estrictamente necesarias/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No usamos cookies ni herramientas de analítica/i),
    ).toBeInTheDocument();
  });

  it("names the controller and processor roles and the Ley 172-13 rights (S4)", () => {
    render(<PrivacidadPage />);

    expect(
      screen.getByText("responsable", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("encargado", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Ley 172-13/)).toBeInTheDocument();
    expect(
      screen.getAllByText(new RegExp(escapar(LEGAL_ENTITY.correoContacto))).length,
    ).toBeGreaterThan(0);
  });

  it("links to the terms", () => {
    render(<PrivacidadPage />);

    expect(
      screen.getByRole("link", { name: "Términos y condiciones" }),
    ).toHaveAttribute("href", LEGAL_DOCUMENTS.terminos.path);
  });
});

describe("/terminos", () => {
  it("shows its title, version and effective date from the domain constant", () => {
    render(<TerminosPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Términos y condiciones" }),
    ).toBeInTheDocument();
    const { version, vigenteDesde } = LEGAL_DOCUMENTS.terminos;
    expect(
      screen.getByText(
        `Versión ${version} · Vigente desde ${formatearFechaVigencia(vigenteDesde)}`,
      ),
    ).toBeInTheDocument();
  });

  it("puts fiscal correctness on the data the company enters and limits liability (S5)", () => {
    render(<TerminosPage />);

    expect(
      screen.getByRole("heading", {
        name: "4. Responsabilidad sobre los datos fiscales",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/607 y 608/)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "6. Limitación de responsabilidad" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/leyes de la República Dominicana/)).toBeInTheDocument();
  });

  it("links to the privacy policy", () => {
    render(<TerminosPage />);

    expect(
      screen.getByRole("link", { name: "Política de privacidad" }),
    ).toHaveAttribute("href", LEGAL_DOCUMENTS.privacidad.path);
  });
});

function escapar(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
