# pricing-e2e — end-to-end test of the margin/suggested-price flow

Follows odd/tasks/pricing-margin.md (all five PRs merged and deployed, v0.50.0).
Branch: `feature/pricing-e2e` from fresh `master`.

## Specs

- S1: Owner (2026-12-06): "Add an end-to-end test for the new pricing flow… set a global margin,
  see the suggested price in the dialog, apply it and save. CI would run it, so we'd have a real
  check of what you can't click yourself."
- S2: One Playwright spec in `app/e2e/` runs in the existing local E2E lane (`playwright.config.ts`,
  `testDir ./e2e`), is never skipped (`e2e/assert-no-skips.mjs` fails a job with skips) and needs
  no new dependencies.
- S3: The fixture product (`.github/ci/e2e-fixture.sql`: costoPromedio 100.00, tasaItbis 18.00,
  precioVenta 150.00) stays unchanged after the run: prices restored and margins cleared THROUGH
  THE UI (the audited path), never by SQL.
- S4: Assertions against the DATABASE (`PRODUCTO.precioVenta`, `PRODUCTO.margenPorcentaje`) use the
  superuser pool read like `e2e/productos.spec.ts` does — UI only is not proof.
- S5: Coverage: (a) global margin set in Administración > Configuración → dialog shows
  "Margen aplicado: 30% (margen global)", RD$ 130.00 net / RD$ 153.40 con ITBIS → "Aplicar precio
  sugerido" fills the input → Guardar → DB 130.00; (b) a product's OWN margin (40) is saved and
  shows origin "margen del producto" with RD$ 140.00, price never changed by the margin itself;
  (c) with neither margin set, the dialog shows the "Sin margen…" message and no apply button.

## Tasks

- [x] T1 (S2-S5) spec `app/e2e/precio-sugerido.spec.ts` (3 tests, serial). Commit: pending
- [x] T2 Run locally against the Docker stack (wipe → start → provision-local-e2e.sh →
  `npx playwright test e2e/precio-sugerido.spec.ts`). Result: 3 passed (50.0s) locally; two selector lessons fixed along the way (Configuración is a tab; the product margin renders as 40.00%); fixture verified restored (precio 150.00, margen null, no active MARGEN_GLOBAL_PCT row).
- [ ] T3 Version bump: NOT needed (`e2e/**` is test-only; no built-artifact change). PR text.

## Log

- L1 (2026-12-10): the flow shipped in pricing-margin PRs #311-#315 (v0.49.1-v0.50.0) has no E2E
  coverage; the local lane was blocked then, so this spec is the check the owner asked for. The
  explorer map: Margen global card selectors (`EditarMargenGlobalCard.tsx`: input
  `margen-global-valor`, buttons `Guardar`/`Quitar margen`, status `margen-global-mensaje`), edit
  dialog (`ProductoFormulario.tsx`: heading `Precio sugerido`, button `Aplicar precio sugerido`,
  margin input `Margen de ganancia (%)`), copy strings `MENSAJES_SIN_SUGERENCIA` (`SIN_MARGEN`:
  "Sin margen: defina el margen del producto o el margen global en Administración"), money format
  `RD$ 1,234.50` (`shared/ui/format/money.ts`).
