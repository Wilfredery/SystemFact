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

  it("shows the legal name and states the cedula/RNC only when it is set (1.2)", () => {
    render(<PrivacidadPage />);

    expect(
      screen.getByText(new RegExp(escapar(LEGAL_ENTITY.nombreLegal))),
    ).toBeInTheDocument();
    if (LEGAL_ENTITY.rnc !== null) {
      expect(
        screen.getByText(new RegExp("RNC/cédula " + escapar(LEGAL_ENTITY.rnc))),
      ).toBeInTheDocument();
    }
  });

  it("states the 30-day deadline for rights requests (1.1 S2)", () => {
    render(<PrivacidadPage />);

    expect(
      screen.getByText(/en un plazo de 30 días hábiles/),
    ).toBeInTheDocument();
  });

  it("states honest retention: nothing is deleted on a schedule (1.1 S4)", () => {
    render(<PrivacidadPage />);

    expect(
      screen.getByText(
        /Los documentos fiscales nunca se borran\. Los registros de auditoría y de intentos de acceso \(incluida la dirección IP\) se conservan sin plazo de eliminación\. Las personas usuarias se desactivan y los datos personales de los clientes pueden anonimizarse; no se borran\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/ya no se necesiten/)).not.toBeInTheDocument();
    expect(screen.queryByText(/plazo que exige la normativa fiscal/)).not.toBeInTheDocument();
  });

  it("keeps the unchanged sections (cookies, hosting, security) rendering (1.1 S5)", () => {
    render(<PrivacidadPage />);

    expect(screen.getByRole("heading", { name: "4. Cookies" })).toBeInTheDocument();
    expect(screen.getByText(/centros de datos de Estados Unidos/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "8. Seguridad" })).toBeInTheDocument();
  });

  it("discloses the public invoice PDF behind the printed QR (factura-pdf-qr S2/S11)", () => {
    render(<PrivacidadPage />);

    expect(
      screen.getByRole("heading", { name: "9. Descarga pública de facturas por QR" }),
    ).toBeInTheDocument();
    const texto = document.body.textContent ?? "";
    expect(texto).toMatch(/cualquier persona que tenga el enlace del código QR impreso/);
    expect(texto).toMatch(/durante 30 días/);
    expect(texto).toMatch(/datos fiscales de la empresa, las líneas de la factura y los totales/);
    expect(texto).toMatch(/nombre y el RNC del cliente solo en facturas fiscales \(B01\) a una empresa con RNC de 9 dígitos/);
    expect(texto).toMatch(/Consumidor final/);
    expect(texto).toMatch(/Nunca muestra el teléfono, la dirección ni la cédula/);
    expect(texto).toMatch(/no está atado a la identidad del comprador/);
    expect(texto).toMatch(/puede revocarlo/);
    expect(texto).toMatch(/El comprador es el titular de los datos/);
    expect(texto).toMatch(/no usa cookies ni rastreo/);
    expect(texto).toMatch(/los mismos datos que ya se conservan para la factura/);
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
      screen.getByRole("heading", { name: "7. Limitación de responsabilidad" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/leyes de la República Dominicana/)).toBeInTheDocument();
  });

  it("states the plans, that the price includes ITBIS, no refunds and the cancellation rules (1.3)", () => {
    render(<TerminosPage />);

    expect(
      screen.getByRole("heading", { name: "6. Precio, prueba, cobros y cancelación" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/US\$ 10\.00/)).toBeInTheDocument();
    expect(screen.getByText(/US\$ 100\.00/)).toBeInTheDocument();
    expect(screen.getByText(/7 días de prueba sin costo/)).toBeInTheDocument();
    expect(screen.getByText(/no se reembolsa/)).toBeInTheDocument();
    expect(screen.getByText(/al menos 15 días de aviso/)).toBeInTheDocument();
    expect(screen.getByText(/descargar tus datos durante 30 días hábiles/)).toBeInTheDocument();
  });

  it("shows the legal name and states the cedula/RNC only when it is set (1.2)", () => {
    render(<TerminosPage />);

    expect(
      screen.getByText(new RegExp(escapar(LEGAL_ENTITY.nombreLegal))),
    ).toBeInTheDocument();
    if (LEGAL_ENTITY.rnc !== null) {
      expect(
        screen.getByText(new RegExp("RNC/cédula " + escapar(LEGAL_ENTITY.rnc))),
      ).toBeInTheDocument();
    }
  });

  it("names Santo Domingo, Distrito Nacional as the jurisdiction city (1.1 S3)", () => {
    render(<TerminosPage />);

    expect(
      screen.getByText(
        /tribunales competentes de Santo Domingo, Distrito Nacional, República Dominicana\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/tribunales competentes de la República Dominicana/),
    ).not.toBeInTheDocument();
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
