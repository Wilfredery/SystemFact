import { buttonVariants } from "@/components/ui/button";
import type { ConfiguracionAdministracionDto, ListarUsuariosAdministracion, RolCatalogoDto, SucursalGestionDto } from "@/modules/tenant/http/shared";
import { CLASE_TABLA_CABECERA, CLASE_TABLA_CONTENEDOR, CLASE_TABLA_PRIMERA_CELDA, CLASE_TABLA_PRIMERA_CELDA_CUERPO, CLASE_TABLA_TD, CLASE_TABLA_TD_R, CLASE_TABLA_TH, CLASE_TABLA_TH_R, CLASE_TABLA_TR } from "@/components/ui/table-classes";

/** What the open dialog is doing; the user is looked up in the CURRENT rows. */
export type AccionUsuario =
  | { readonly tipo: "roles"; readonly usuarioId: number }
  | { readonly tipo: "estado"; readonly usuarioId: number }
  | { readonly tipo: "mover"; readonly usuarioId: number };

/** What the open branch dialog is doing; the branch is looked up in the CURRENT rows. */
export type AccionSucursal =
  | { readonly tipo: "crear" }
  | { readonly tipo: "editar"; readonly sucursalId: number }
  | { readonly tipo: "estado"; readonly sucursalId: number; readonly activar: boolean };

export const TITULO_PROPIO_USUARIO =
  "No puede modificar su propio usuario: pídalo a otro Administrador.";
export const TITULO_SUCURSAL_PROPIA =
  "No puede desactivar la sucursal en la que está trabajando: cambie primero a otra sucursal.";

export type UsuariosInicial =
  | { readonly ok: true; readonly data: ListarUsuariosAdministracion }
  | { readonly ok: false; readonly message: string };

export type SucursalesInicial =
  | { readonly ok: true; readonly data: readonly SucursalGestionDto[] }
  | { readonly ok: false; readonly message: string };

export type ConfiguracionInicial =
  | { readonly ok: true; readonly data: ConfiguracionAdministracionDto }
  | { readonly ok: false; readonly message: string };

export type RolesInicial =
  | { readonly ok: true; readonly data: readonly RolCatalogoDto[] }
  | { readonly ok: false; readonly message: string };

/** Case- and accent-insensitive text for the client-side branch search. */
export function normalizarBusqueda(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export const MENSAJE_FALLO_CARGA = "No se pudo cargar la lista de usuarios. Intente de nuevo.";
export const MENSAJE_FALLO_SUCURSALES = "No se pudieron cargar las sucursales. Intente de nuevo.";

export const CLASE_CONTROL =
  "min-h-11 rounded-md border border-line bg-surface px-3 text-sm text-ink";
export const CLASE_BOTON = buttonVariants({ variant: "outline" });
// Semantic action colors (odd/tasks/button-color-semantics.md S6).
export const CLASE_BOTON_PRIMARIO = buttonVariants({ variant: "default" });
export const CLASE_BOTON_PELIGROSO = buttonVariants({ variant: "destructive-outline" });
// Table UX — quiet zebra (odd/tasks/table-ux.md T2): the wrapper, the sticky
// header and the cell/row family all come from the ONE shared recipe, so the
// seven tables of this screen cannot drift apart again.
export const CLASE_TABLA = CLASE_TABLA_CONTENEDOR;
export const CLASE_CABECERA = CLASE_TABLA_CABECERA;
export const CLASE_TH = CLASE_TABLA_TH;
export const CLASE_TH_R = CLASE_TABLA_TH_R;
export const CLASE_TD = CLASE_TABLA_TD;
export const CLASE_TD_R = CLASE_TABLA_TD_R;
// Pinned row identity (T2 step B): only the tables whose FIRST column is the row
// identity opt in — usuarios, sucursales. The micro-tables below (roles, empresa,
// retenciones, ITBIS, NCF) have no horizontal overflow to justify a pin.
export const CLASE_TH_FIJA = CLASE_TABLA_PRIMERA_CELDA;
export const CLASE_TD_FIJA = CLASE_TABLA_PRIMERA_CELDA_CUERPO;
export const CLASE_FILA = CLASE_TABLA_TR;
export const CLASE_ALERTA =
  "rounded-md bg-danger/10 px-4 py-2 text-sm text-danger";

/** Retention parameters of the Configuración tab, labelled per wireframe 08c. */
export const RETENCIONES: readonly { clave: "isr15" | "isr2" | "itbis100" | "itbis30"; etiqueta: string }[] =
  [
    { clave: "isr15", etiqueta: "Ret. ISR servicios profesionales" },
    { clave: "isr2", etiqueta: "Ret. ISR servicios técnicos" },
    { clave: "itbis100", etiqueta: "Ret. ITBIS compra informal (100%)" },
    { clave: "itbis30", etiqueta: "Ret. ITBIS compra informal (30%)" },
  ];

