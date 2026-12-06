# pricing-margin — margin-based suggested sale price

Owner approved the design with defaults on 2026-12-05. Work rule (AGENTS.md): ONE PR at a time, next PR only after the previous is merged and green; verify before building; no guess-fix loops.

## Specs

- S1: Sale price suggestion = average cost x (1 + margin %), rounded to 2 decimals half-up; ITBIS is added after the margin; a product exempt from ITBIS gets no tax added.
- S2: Per-product margin % (nullable). When set it overrides the global margin.
- S3: Global margin % is ONE value per company, stored as a DB parameter (`ConfiguracionEmpresa`, key `MARGEN_GLOBAL_PCT`), never a constant. Used by products with no own margin.
- S4: The system only SUGGESTS. The current `precioVenta` never changes until a person confirms. Existing manual prices stay untouched.
- S5: Only Administrador can confirm a suggested price. The confirmation goes through the audited, version-guarded product update path.
- S6: Products with no cost yet (`costoPromedio` null or 0), or with no margin available (no own and no global), get no suggestion and keep their manual price.
- S7: Cost basis is `costoPromedio` (not the last purchase cost). Single sale price per product (no price lists now).
- S8: Margin is a Decimal percentage, never `number`/float for money math.

## Verified facts (explorer, 2026-12-05)

- `Producto` has `precioVenta`, `costoPromedio` (updated on receipt in `inventario-repository.ts:800`), `tasaItbis`, `version` (`schema.prisma:392-415`). No margin field exists.
- DB parameters live in `ConfiguracionEmpresa` (`:757`), read like `DESC_MAX` in `venta/infrastructure/config-repository.ts`.
- Price edit goes through `actualizarProductoAction` (Administrador only, audited, version-guarded).
- The receipt path updates cost with no audit row and no `version` bump, so the receipt path must NOT write prices. Hence the suggestion is derived on read, not stored.
- Pure cost math is in `inventario/domain/costo-promedio.ts` (half-up 2 dp).

## Open checks BEFORE coding (do these in PR 1, write results in the Log)

- C1: Is `precioVenta` net of ITBIS (ITBIS added per line at sale) or ITBIS-inclusive? Read `venta` line calc and `calcular-itbis.ts`. The suggestion must be in the same basis.
- C2: How is `exento` derived (`producto/domain/producto.ts`)? S1 depends on it.
- C3: Where does the product detail/list UI show prices (to place the suggestion)?

## Tasks (one PR each, strictly in order)

- T1 [S1,S6,S7,S8] PR1 — pure domain function `calcularPrecioSugerido` in `producto/domain/` + unit tests (no DB). Resolves C1, C2. Version bump + changelog.
- T2 [S2,S8] PR2 — BACKEND ONLY: migration adding nullable `margenPorcentaje Decimal(5,2)` with CHECK 0..999.99 to `PRODUCTO` (own commit); `Producto` domain field `margenPorcentaje: Decimal | null`; repository select/mapping/patch; `actualizarProducto` table-driven field + validation (error code `MARGEN_PORCENTAJE_INVALIDO`, range 0..999.99, max 2 decimals); zod `margenPorcentaje` (string | null, optional) in `zActualizarProductoInput` and the action; audit through the existing generic diff. The create path is NOT touched (YAGNI: margin is set by editing). Tests first. Version bump 0.49.2.
- T2b [S2] PR3 — UI: margin field in the product form and in the consulta projection/list. Version bump.
- T3 [S3] PR4 — global margin parameter `MARGEN_GLOBAL_PCT` in `CONFIGURACION_EMPRESA` (NO migration, NO seed: absent row = no global margin). Read through the shared seam `leerConfigActivaEnTx` (null when absent). Write = set or clear by an Administrador from Administración > Configuración, copying the TASA_ITBIS pattern (`guardarTasasItbis`, `editarTasasItbisAction`, `EditarTasasItbisCard`): role `ROLES_GESTION_CONFIGURACION`, optimistic lock on `version`, close the old vigencia window and open a new row (set) or only close it (clear), audit through `registrarEventoAuditoriaEnTx`, idempotent no-op when unchanged. Own pure parser for 0..999.99 with up to 2 decimals (the ITBIS parser does not fit). Tests first. Version bump 0.49.4.
- T4 [S1,S4,S5,S6,S7] PR5 — suggested price in the product EDIT dialog. The single-product read computes it on the server (average cost, own margin else global margin via `leerMargenGlobalEnTx`, product tax rate, `calcularPrecioSugerido`) and returns it ONLY to callers allowed to manage products. The dialog shows margin + origin, net suggested price and the ITBIS preview, and an "Aplicar precio sugerido" button that only FILLS the price input; the person then presses Guardar, which goes through the existing `actualizarProductoAction` (Administrador only, audited, `version`-guarded). NO new write path. Messages for SIN_COSTO / SIN_MARGEN. Verifier required; Judgment Day dropped because nothing new writes prices (owner told). Version bump 0.50.0.
- T5 PR5 — docs/help text, final check; ask owner for deploy approval (name commit, run `pnpm check:legal-entity` first), then prod smoke and demo lane.

## Step-by-step process for EVERY task

1. Confirm the previous PR is merged and `master` CI is green. New branch `feature/pricing-margin-tN` from fresh `master`.
2. Read the files the task touches; write the plan, expected result and checks in the Log.
3. Failing test first (RED), observe it fail for the right reason.
4. Implement the smallest change (GREEN). Migration in its own commit.
5. Local checks: lint, typecheck, unit tests, integration tests when DB is touched, build.
6. If the risk list names an item (migration, shared code), run independent `gentle-ai-verify`; fiscal/data changes also Judgment Day.
7. Version bump (`app/package.json`, `.release-please-manifest.json`, `app/CHANGELOG.md`, no BOM) and `pnpm lint:commits`.
8. Open ONE PR, wait for CI gate, squash-merge only after green.
9. Tick the task here with the commit, mirror to Engram `odd/pricing-margin/tasks`. A failure: state ONE hypothesis from real output, fix once; if it fails again stop and report to the owner.

## Log

- L1 (owner, 2026-12-05): "Approved, defaults." Defaults: average cost; single price (no lists); suggest only and a person confirms; Administrador only; 2-decimal rounding, ITBIS after margin, none for exempt; one global margin per company; no cost = no suggestion.
- L2 (owner, 2026-12-05): "always process each PR per PR, not create some PR at once, always check before to implements avoiding the loop to find a solution" (now in AGENTS.md).
- L3 (original boss request, Spanish, verbatim): "tener un lista de precio consumesibale que puede por porciento y claro que es la ganancia claro también un global que precio cada cosa ... lo asignarlo por cada producto ese producto solo quiero el 30% de beneficio y listo mas la suma impuesto ... eso automaticamente."
