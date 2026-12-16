"use client";

/**
 * Single screen-level alert region (validated Ajustes contract, Log L9).
 *
 * ONE persistent element inside <main> with role="alert" that is never removed
 * or re-inserted; only its text swaps between "Guardando…", "Guardado" and the
 * failure message, so assistive tech announces success too (WCAG 4.1.3).
 * aria-live is "polite" for progress/success and becomes "assertive" ONLY on
 * failure. The two sections (Tu cuenta, Color de la empresa) route their
 * messages to this same region; the most recent one wins.
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type SeveridadAviso = "info" | "error";

type ValorContexto = {
  readonly anunciar: (texto: string, severidad?: SeveridadAviso) => void;
};

const ContextoAjustes = createContext<ValorContexto | null>(null);

export function useAnuncioAjustes(): (texto: string, severidad?: SeveridadAviso) => void {
  const ctx = useContext(ContextoAjustes);
  if (ctx === null) {
    throw new Error("useAnuncioAjustes must be used inside AjustesAlertProvider");
  }
  return ctx.anunciar;
}

export function AjustesAlertProvider({ children }: { readonly children: ReactNode }) {
  const [aviso, setAviso] = useState<{ texto: string; severidad: SeveridadAviso }>({
    texto: "",
    severidad: "info",
  });

  const anunciar = useCallback((texto: string, severidad: SeveridadAviso = "info") => {
    setAviso({ texto, severidad });
  }, []);

  const valor = useMemo(() => ({ anunciar }), [anunciar]);
  const esError = aviso.severidad === "error";
  const vacio = aviso.texto === "";

  return (
    <ContextoAjustes.Provider value={valor}>
      <div
        role="alert"
        aria-live={esError ? "assertive" : "polite"}
        aria-atomic="true"
        data-testid="ajustes-alert"
        className={
          vacio
            ? "sr-only"
            : esError
              ? "mb-3 rounded-md border border-warn/45 bg-warn-bg px-3 py-2 text-sm font-semibold text-warn"
              : "mb-3 rounded-md border border-line bg-surface-muted px-3 py-2 text-sm font-semibold text-ink"
        }
      >
        {aviso.texto}
      </div>
      {children}
    </ContextoAjustes.Provider>
  );
}
