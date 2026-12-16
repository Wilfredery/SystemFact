import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Source_Sans_3, Source_Serif_4 } from "next/font/google";
import {
  NOMBRE_COOKIE_TEMA,
  construirCssTemaExplicito,
  temaDesdeCookie,
} from "@/modules/ajustes/domain/tema";
import "./globals.css";

const sourceSans = Source_Sans_3({
  variable: "--font-source-sans",
  subsets: ["latin"],
  weight: ["400", "700"],
});

// Display serif (design/system.md Typography amendment 2026-12-15): document
// titles and the correlativo column use weight 400 only — preload only the
// weights actually used. tnum caveat is recorded in globals.css.
const sourceSerif = Source_Serif_4({
  variable: "--font-source-serif",
  subsets: ["latin"],
  weight: ["400"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "SystemFact",
  description:
    "Sistema de facturación con NCF para República Dominicana — emisión de comprobantes fiscales B01/B02/B03/B04/B11, control de inventario y reportería 607/608.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // S2 pre-paint decision (odd/tasks/ui-identity-arc.md Log L9): <html> lives
  // here but this layout cannot resolve the tenant session, so the theme is
  // read from the small `sf-tema` cookie set by the theme Server Action (the
  // PREFERENCIA_USUARIO row remains the durable cross-device copy). Cookie-only
  // keeps the root hop DB-free. An explicit CLARO adds `.tema-claro` plus the
  // ratified light tokens so it wins over `prefers-color-scheme: dark`; OSCURO
  // adds `.dark`; no cookie leaves the browser default in charge.
  const cookieStore = await cookies();
  const tema = temaDesdeCookie(cookieStore.get(NOMBRE_COOKIE_TEMA)?.value);
  const clases = [sourceSans.variable, sourceSerif.variable, "h-full", "antialiased"];
  if (tema === "OSCURO") clases.push("dark");
  if (tema === "CLARO") clases.push("tema-claro");
  const cssTema = construirCssTemaExplicito(tema);

  return (
    <html lang="es" className={clases.join(" ")}>
      <body className="min-h-full flex flex-col">
        {cssTema !== "" && <style>{cssTema}</style>}
        {children}
      </body>
    </html>
  );
}
