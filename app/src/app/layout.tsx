import type { Metadata } from "next";
import { Source_Sans_3, Source_Serif_4 } from "next/font/google";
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

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${sourceSans.variable} ${sourceSerif.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
