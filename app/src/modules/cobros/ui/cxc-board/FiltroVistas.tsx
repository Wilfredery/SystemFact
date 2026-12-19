import type { ContadoresTableroCxc } from "@/modules/cobros/application/consultar-saldo-cxc";
import { CONTADOR_DE_VISTA, ETIQUETA_VISTA, VISTAS_TABLERO, type VistaTableroCxc } from "../board";
import { Button } from "@/components/ui/button";

/**
 * The bucket chips (S1/S7): a LABELLED button group (not `role=tab`), one chip per
 * `VISTAS_TABLERO`, each `aria-pressed` when it is the served bucket and carrying
 * the TENANT-wide count of its bucket from the server's `contadores`.
 *
 * The accessible name is `Ver solo <etiqueta>`, deliberately distinct from the
 * sections' `aria-label`s ("En mora" / "Parciales" / "Pendientes") so screen
 * readers announce which control filters and which region lists, and existing
 * section queries keep a unique match.
 */
export function FiltroVistas({
  vista,
  contadores,
  onCambiar,
}: {
  readonly vista: VistaTableroCxc;
  readonly contadores: ContadoresTableroCxc;
  readonly onCambiar: (vista: VistaTableroCxc) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Filtrar por estado de cobro"
      className="flex flex-wrap items-center gap-2"
    >
      <span className="text-xs text-ink-muted">Ver</span>
      {VISTAS_TABLERO.map((bucket) => (
        <Button
          key={bucket}
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={bucket === vista}
          aria-label={`Ver solo ${ETIQUETA_VISTA[bucket]}`}
          data-testid={`cxc-chip-${bucket}`}
          className="cxc-chip-filtro"
          onClick={() => onCambiar(bucket)}
        >
          {ETIQUETA_VISTA[bucket]}
          <span
            className="ml-1 tabular-nums text-ink-muted"
            data-testid={`cxc-chip-contador-${bucket}`}
          >
            {contadores[CONTADOR_DE_VISTA[bucket]]}
          </span>
        </Button>
      ))}
    </div>
  );
}

