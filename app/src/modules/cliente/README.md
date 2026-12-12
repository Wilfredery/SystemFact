# Cliente module

Tenant-isolated CRUD for clients (PII): fiscal-ID (RNC/cédula) validation,
credit-field storage under an Admin-only audited policy, and per-empresa
Consumidor Final provisioning. It mirrors the proveedor-parity layering
(ADR-013 modular monolith) and unblocks venta (5b/5c) and CxC (Fase 6) as
storage-only seams — no sale or CxC behavior lives here yet.

## Responsibility map (four layers)

| Layer | Path | Owns |
|---|---|---|
| `domain/` | `cliente.ts`, `anonimizacion.ts`, `errors.ts` | Pure entity + `TipoCliente`, fiscal-ID normalization, credit defaults (`0.00` / `30`) and limits (`≥0` / `>0`), the cross-field `validarReglasCredito` (credit ⇒ valid fiscal ID, R5), and the fourteen-code error catalog with stable Spanish messages. No Prisma/Next/React/Supabase. |
| `application/` | `crear-cliente.ts`, `obtener-cliente.ts`, `listar-clientes.ts`, `actualizar-cliente.ts`, `desactivar-cliente.ts`, `anonimizar-cliente.ts`, `consumidor-final.ts` | Typed use cases (success/business-error): create (defaults + credit rule + duplicate probe, version 1), optimistic-lock update (credit rule on the *merged* effective state), detail, bounded paginated listing (25/cap 100, CF-excluded, name/fiscal-digit search), guarded soft deactivate (ventas probe + idempotency + CF-protection), and the reserved 5b `getOrCreateConsumidorFinalEnTx` seam (fetch→insert→catch→refetch). |
| `infrastructure/` | `cliente-repository.ts` | Tenant-filtered Prisma only: active-only + CF-excluded `buildWhere`, active-only duplicate probe (P2002 → `CLIENTE_IDENTIFICACION_DUPLICADA`), optimistic `updateMany` (`{updated:false}` → `CONCURRENCIA_CONFLICTO`), idempotent soft-deactivate, real `Venta` `tieneVentasNoCanceladas` guard, in-transaction audit. Money crosses as `Decimal(12,2)` strings / `decimal.js` `Decimal`, never a float. |
| `http/` | `validation.ts`, `actions.ts` | Zod transport shapes only (no fiscal/credit *format* logic) + thin Server Actions (tenant ctx → `withTenantTransaction` → role gate → use case → DTO). |

## Fiscal-validator reuse contract

Fiscal-ID format is validated by the SHARED, dependency-free
`@/shared/domain/fiscal-id` (`validarRnc`, `validarCedula`,
`validarIdentificacionFiscal`) — the same import compra/venta will use, so
results are identical across modules (client-validators R1–R4):

- Normalization strips `-`/spaces; length discriminates the variant
  (9 → RNC, 11 → cédula); mod-11 with frozen weights, DV `11−(Σ mod 11)`,
  raw `11 → 0`, raw `10 → invalid`.
- **Open item**: the modern **11-digit corporate RNC** (`…-00001`) shares its
  length with the cédula; its check-digit variant is **not** pinned by
  `docs/13` and is deferred to Fase 5b/5c pending accountant confirmation.
  Until then, 11-digit input is validated **only** under the cédula rule.

Format rules are domain-owned — never re-implemented in Zod or an adapter.
`esConsumidorFinal` rows are excluded from operator list/detail and protected
from update/deactivate; only internal provisioning reads them.

## Request flow

```
Zod transport (http/validation.ts)
  → getCurrentTenantContext(supabase)        # auth read, pre-transaction
  → withTenantTransaction(ctx)               # sets RLS GUCs, one tx
      → role gate (tieneRolPermitidoEnTx)    # CRUD Admin+Operador;
                                             # credit/tipo/deactivate Admin-only
      → use case                             # normalize, fiscal + credit rules,
                                             # tenant probes, optimistic lock
      → Prisma repository                    # tenant-scoped, P2002 → codes
      → audit row (same tx)                  # append-only, VARCHAR-safe payload
  → explicit DTO (money as fixed-point string)
```

The tenant context is resolved from the Supabase session BEFORE the wrapper (an
auth read, not tenant-DB access); every authorization check and Prisma call still
runs INSIDE the transaction. Server-side roles are authoritative — hiding UI
controls is never the security boundary.

## Error catalog (`domain/errors.ts`)

Fourteen stable codes, each with a frozen Spanish `messageFor` (no ad-hoc strings
in adapters): `CLIENTE_IDENTIFICACION_DUPLICADA`, `IDENTIFICACION_FISCAL_INVALIDA`,
`CLIENTE_NO_ENCONTRADO`, `CLIENTE_YA_INACTIVO`, `CLIENTE_TIENE_VENTAS`,
`CONCURRENCIA_CONFLICTO`, `CREDITO_REQUIERE_FISCAL_IDENTIDAD`, `NO_AUTORIZADO`,
`SESION_INVALIDA`, `VALIDATION_ERROR`, `CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO`, `CLIENTE_YA_ANONIMIZADO`, `CLIENTE_YA_ACTIVO` (idempotent reactivation),
`CLIENTE_TIENE_SALDO_PENDIENTE` (anonymization refused while the client owes money).

## Consumidor Final provisioning

Every empresa carries exactly one `esConsumidorFinal=true` row (NULL fiscal ID,
`MINORISTA`, credit off, limit `0.00`, term `30`) — the target of a B01/B02 sale
to an unidentified buyer.

- **Shape is single-sourced** in `domain/cliente.ts` (`CONSUMIDOR_FINAL`), so the
  seed and the reserved 5b seam can never drift.
- **Seed/backfill**: `pnpm seed:cliente` runs `tools/scripts/seed-consumidor-final.ts`
  (`seedConsumidorFinalParaEmpresa` / `seedConsumidorFinal`), idempotent and
  mirroring `seed-retencion-config.ts`. There is **no in-app empresa-provisioning
  service to hook** (empresa creation is operator/seed-driven), so — exactly like
  the retention seed — provisioning is this maintenance script plus the same
  seam the integration fixtures call.
- **Race safety**: `getOrCreateConsumidorFinalEnTx` (fetch → insert → catch
  `P2002` → refetch) is the **reserved Fase-5b seam**. It imports nothing from the
  `venta` module; 5a provisions only via the seed. The DB partial unique
  `cliente_consumidor_final_uk` (`UNIQUE(empresaId) WHERE esConsumidorFinal`) is
  the definitive backstop: concurrent callers leave exactly one row.

## Integration notes (`src/integration/cliente-tenant.integration.test.ts`)

Real DB (`sf-postgres:5433`, `systemfact_test`, RLS on). Run with
`pnpm test:integration`. Key guarantees:

- **Tenant PII isolation (R1)**: a foreign-empresa id returns the SAME
  `CLIENTE_NO_ENCONTRADO`/message as a never-existed id (no existence oracle).
- **Optimistic lock**: a stale `version` yields `CONCURRENCIA_CONFLICTO` and
  preserves the newer committed row.
- **Credit policy (R2/R5)**: an Operador credit-field edit is rejected by the
  real role table with zero writes; the credit⇒RNC cross-field rule fails without
  touching the row or emitting audit; an Admin credit edit audits only the changed
  fields.
- **Guarded deactivate (R6)**: a real `Venta` in `CONFIRMADA` state blocks with
  `CLIENTE_TIENE_VENTAS`; a `CANCELADA` sale does not.

### Audit payloads are VARCHAR(255)-safe

`MOVIMIENTO_AUDITORIA.valorAnterior` / `.valorNuevo` are `VarChar(255)`. The
module therefore audits **ids plus the changed scalar fields only** (never a
full-row JSON blob), so a single edit's before/after JSON always fits. Verified
in the integration suite (`length ≤ 255`).

### `schema.prisma` `@@unique` drift (documented, intentional)

`schema.prisma` declares a **full** `@@unique([empresaId, identificacionFiscal])`,
but the DATABASE enforces a **partial** unique
(`CLIENTE_empresaId_identificacionFiscal_key ... WHERE (activo = true)`) — created
by raw SQL in `20260901151853_partial_uk_sobre_activo`. Prisma's `@@unique` cannot
express a partial `WHERE` predicate, so the schema text and the DB differ by
necessity. Both were **frozen by the spec** (do not silently rewrite
`schema.prisma`, do not change the DB). Because Prisma does not enforce
`@@unique` client-side, the partial index is authoritative: deactivating a client
releases its fiscal ID for reuse (Directiva §12). Scenario **(f)** in the
integration suite is the executable proof of that effective behaviour and is the
resolution record for this drift.


### Audit payloads hold field names, never personal values (Ley 172-13)

Since data-lifecycle T1, `registrarAuditClienteEnTx` stores `{"<campo>":null,...}`
(keys = changed fields, values always null). Rows written earlier still hold the
old values and are not rewritten (append-only). No screen reads client payload
values (`proyectarCambioAuditoria` denies `Cliente`).


## Anonymization (Ley 172-13, data-lifecycle S2)

`anonimizarCliente` (action `anonimizarClienteAction`, Administrador only via
`ROLES_ADMIN_ONLY`, inside `withTenantTransaction`, every query filtered by
`empresaId`). The pure rule is `domain/anonimizacion.ts`. Cliente's personal
columns are `nombre`, `telefono`, `direccion`, `identificacionFiscal` (there is no
`contacto`).

| Case | Effect |
|---|---|
| No `Venta`/`Factura`/`NotaCredito`/`NotaDebito` in any state | `COMPLETA`: nombre → `Cliente anonimizado`, telefono/direccion → `ANONIMIZADO`, `identificacionFiscal` → null (frees the unique RNC/cédula slot), `activo=false`, credit profile reset (R5 stays true). |
| Has fiscal documents | `PARCIAL`: nombre and `identificacionFiscal` are KEPT; telefono/direccion → `ANONIMIZADO`; `activo=false`. |
| Consumidor Final | `CLIENTE_CONSUMIDOR_FINAL_PROTEGIDO`, nothing written. |
| Already anonymized (inactive + placeholder telefono/direccion) | `CLIENTE_YA_ANONIMIZADO`, no write, no second audit row. |
| Stale `version` | `CONCURRENCIA_CONFLICTO`, nothing written. |

Why only telefono/direccion are cleared for a client with documents: invoice print
(`consultar-factura-impresion.ts`, `FacturaPrintScreen.tsx`) reads only nombre,
identificacionFiscal, esConsumidorFinal; sale/payment lists read nombre; the
607/608 SQL (`reportes/infrastructure/fiscal-repository.ts`) reads only
identificacionFiscal and esConsumidorFinal; credit/CxC reads read credit columns.
No fiscal output reads Cliente.telefono or Cliente.direccion (only the cliente
module and the sale-time client form write them).

Audit: one `ACTUALIZAR` row with field NAMES only and the fixed reason
`cliente.anonimizado.ley-172-13` (S3). Idempotency needs no migration: the
placeholder state is the marker. UI: "Anonimizar" menu item (managers; hidden once
the client is anonymized) with a Spanish confirmation dialog that states what is
erased and what is kept.

**Typed confirmation (PR4 V2-6).** The dialog has a text field and the confirm
button stays disabled until the typed text names the client
(`coincideConfirmacionNombre`: case, accents, NFC/NFD and extra spaces ignored;
Enter submits only on a match; the text starts empty every time the dialog opens).
This is a UX safeguard against a mis-click on an irreversible action, NOT a
security control: the server action is unchanged and remains the authority.

**Pending-balance guard (V2-7, owner decision 2026-12-12).** Anonymization is
refused with `CLIENTE_TIENE_SALDO_PENDIENTE` while the client still owes money
(derived balance, ADR-017, read through a narrow cobros port inside the
transaction after the row lock). The dialog says so and shows the server message
verbatim when it is refused.

**Cross-branch probes (L8, fixed in PR5).** RLS on `FACTURA`/`VENTA` filters by the
acting branch, so the probes used to see only the acting admin's branch. Now the
"in use" probes read COMPANY-WIDE (same empresa only) through
`conSucursalAmpliadaEnTx` (`tenant/infrastructure/widen-sucursal-guc.ts`, no migration):
desactivar (ventas probe), anonimizar (ONE scope around the fiscal-document probe AND the
saldo port call, after the row lock; the write and the audit run after the restore under
the acting branch) and the data export (documents + audit rows, read-only). Outcomes can
only become more conservative: a refusal, or PARCIAL instead of COMPLETA. The saldo port
and `consultarSaldoCxcEnTx` stay unaware of GUCs. Never nest the widen helper. Producto and
proveedor desactivar use the same probe widening. Known and unchanged: desactivar takes no
row lock before its check; the saldo query still scans the empresa's VIGENTE receivables
and filters the client in JS (perf follow-up).

## Reactivation (PR4 D1)

`reactivarCliente` (action `reactivarClienteAction({ id, version })`, Administrador
only, `withTenantTransaction`, subscription verified) turns a deactivated client
back to `activo=true`. Refused: Consumidor Final, anonymized rows
(`CLIENTE_YA_ANONIMIZADO`), a duplicate active RNC/cédula, credit rules broken by
legacy data, a stale `version` (`CONCURRENCIA_CONFLICTO`). An already-active client
returns `CLIENTE_YA_ACTIVO`, which the UI treats as success and refreshes. Credit
settings are kept exactly as they were. Audit: one `ACTUALIZAR` row with reason
`cliente.reactivado` and field names only (`{"activo":null}`), no PII.
UI: "Reactivar" menu item only for inactive, non-anonymized, non-Consumidor-Final
rows, opening a plain confirm dialog (name + RNC, no typing).


## Personal-data export (Ley 172-13 access right, data-lifecycle S5)

`GET /clientes/[id]/exportar-datos` (`src/app/(app)/clientes/[id]/exportar-datos/route.ts`)
downloads one client's data as JSON. Thin adapter: session → `withTenantTransaction` →
`ROLES_ADMIN_ONLY` check → `exportarDatosCliente` (`application/exportar-datos-cliente.ts`) →
file. Reads live in `cliente-repository.ts` (`*ParaExportar*`): `empresaId` on every query,
explicit `select`, no `include`.

| Case | Response |
|---|---|
| No session | 401 `SESION_INVALIDA` |
| Not an Administrador | 403 `NO_AUTORIZADO` (checked before the id is read) |
| Malformed, missing or other-company id, or Consumidor Final | 404 `CLIENTE_NO_ENCONTRADO` (identical for all, no existence oracle) |
| Administrador, own client | 200, `application/json; charset=utf-8`, `Cache-Control: no-store`, `attachment; filename="cliente-<id>-datos.json"` (id only, no personal data in the name), UTF-8 without BOM |

No new error codes. UI: an admin-only "Exportar datos" link per row in the clients table
(same `puedeGestionar` group, which is Administrador only).

File shape (`domain/exportacion-datos.ts`; `version` bumps on a breaking change):

```
{ formato: "systemfact.cliente-datos-personales", version: 1, generadoEn: <UTC ISO>,
  limites: { documentosPorTipo: 1000, auditoria: 1000 },
  truncado: { ventas, facturas, notasCredito, notasDebito, auditoria }   // booleans
  cliente: { id, nombre, telefono, direccion, identificacionFiscal, tipoCliente,
             creditoHabilitado, limiteCredito, plazoCreditoDias, activo, creadoEn, actualizadoEn },
  documentos: [ { tipo: VENTA|FACTURA|NOTA_CREDITO|NOTA_DEBITO, id, ncf, tipoNcf, fecha,
                  estado, subtotal, itbis, descuento, total } ],       // ncf null for a Venta
  auditoria: [ { id, accion, fecha, campos: [field names], motivo } ] }
```

Money is a 2-decimal string, dates are UTC ISO. For notas, `total` is the note `monto` and
`subtotal`/`descuento` are null. Caps: at most 1000 rows per document kind and 1000 audit rows,
newest first; each query reads cap + 1 so `truncado.<kind>` is `true` only when rows were left
out. Audit rows export field NAMES only (keys of `valorAnterior`/`valorNuevo`), never values:
rows written before data-lifecycle T1 still hold values in the database, and they are not read out.
The export itself writes no audit row (it is a read).
