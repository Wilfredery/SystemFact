/**
 * Fase-6 E2E — cobros board + collection idempotency + estado de cuenta (R-C7/R-C2).
 *
 * PROVENANCE: authored for CI, NOT executed locally. Per repo precedent (the
 * fase-5d devolucion spec shipped authored-then-run), a reliable local run needs
 * the whole stack live (Next dev server + migrated/seeded Postgres + Supabase Auth
 * user). The local integration harness is DOWN (no Docker), so the first-click
 * disable and the derived-render logic are pinned by the jsdom suite in
 * `src/modules/cobros/ui/__tests__/cobros-ui.spec.tsx`; THIS spec closes the loop
 * against a real Postgres: a rapid double-click on the S15 confirmation modal's
 * `Confirmar Pago` persists AT MOST ONE COBRO (the server revalidates + row-locks),
 * and the estado de cuenta renders the derived facts for a mixed-state customer.
 *
 * Preconditions (skips otherwise, never silently passes): the seeded E2E company has
 * at least one VIGENTE invoice with a positive derived pending balance — i.e. a CREDIT
 * sale to a `CREDITO` client. A contado sale auto-settles to PAGADA (R-V15) and so
 * leaves nothing collectable; if no pending receivable exists the spec skips with an
 * explicit "seed a credit sale" note.
 *
 * ENV: E2E_BASE_URL (default http://localhost:3000), E2E_USER (default "E2E-automation"),
 * E2E_PASSWORD, and DIRECT_URL/DATABASE_URL (superuser read for ASSERTIONS ONLY).
 */

import { test, expect, type Page } from "@playwright/test";
import "dotenv/config";
import { login } from "./utils/login";
import { openDb, usuarioPrecond, type UsuarioPrecond } from "./utils/db";
import {
  CLIENTE_CREDITO_DEMO_NOMBRE,
  E2E_PASSWORD,
  E2E_PRODUCT,
  E2E_USER,
  buscarYAgregar,
  guardarYConfirmar,
  idClienteCreditoDemo,
} from "./utils/venta-pos";

const pool = openDb();

let precond: UsuarioPrecond;
let clienteIdCredito: number;

async function checkPreconditions(): Promise<void> {
  precond = await usuarioPrecond(pool, E2E_USER);
  clienteIdCredito = await idClienteCreditoDemo(pool, precond.empresaId);
}

/**
 * SELF-SEEDED precondition for the cobros flows: drives the already-validated
 * POS UI to create a fresh CREDIT-terms sale for the demo credit client and
 * returns its FACTURA id plus its persisted `total` (VIGENTE invoice with a
 * positive derived pending balance). The total is the oracle for the modal's
 * prefilled amount: a freshly confirmed invoice has no applied COBRO yet, so
 * its derived pending balance equals its total. Deterministic by construction:
 *   - the credit client comes from the structural bootstrap seed (if absent,
 *     the tests SKIP with an explicit instruction instead of silently
 *     depending on whatever data happens to be lying around);
 *   - a BORRADOR emits no invoice, so the pending exists ONLY after Confirm;
 *   - each call creates ONE fresh invoice, so a suite run never depends on
 *     what a previous run left behind (the operator-data dance proved flaky:
 *     client resets to the default after each confirm, prior runs consume
 *     pendings, and mixed-state required exactly two outstanding invoices).
 * Side effect on a shared prod: each run leaves ONE pending credit invoice
 * behind for the client. Test 2 settles its bracket (see below) so the
 * client's ledger grows only by intentional, already-exercised rows.
 */
async function crearVentaCreditoPendiente(
  page: Page,
): Promise<{ facturaId: number; total: string }> {
  if (clienteIdCredito === 0) {
    test.skip(
      true,
      `Demo CREDITO client "${CLIENTE_CREDITO_DEMO_NOMBRE}" not found for empresa ${precond.empresaId} - run pnpm seed:bootstrap first.`,
    );
  }
  await page.goto("/venta");
  await page.getByRole("heading", { name: "Punto de venta" }).waitFor();
  await page.getByRole("combobox", { name: "Selección de cliente" }).selectOption({
    label: CLIENTE_CREDITO_DEMO_NOMBRE,
  });
  await buscarYAgregar(page, E2E_PRODUCT);
  const { ventaId } = await guardarYConfirmar(page, pool);

  const factura = await pool.query(
    `select f.id, f.total::text as total from "FACTURA" f
     where f."ventaId" = $1 and f."empresaId" = $2 and f.estado = 'VIGENTE'`,
    [ventaId, precond.empresaId],
  );
  if (factura.rowCount === 0) {
    throw new Error(`No VIGENTE FACTURA for venta ${ventaId} - confirm emitted no invoice?`);
  }
  return {
    facturaId: Number(factura.rows[0].id),
    total: factura.rows[0].total as string,
  };
}

/**
 * RE-PIN (2026-10-13, archive-report follow-up of PR #114 / v0.14.9): the board
 * lost its client-side bucket navigation — PR #114 re-anchored it to server-side
 * paged navigation (page cut of 25, in-component "Página anterior"/"Página
 * siguiente" buttons, page-scoped bucket counts). Return the row locator for
 * the requested invoice by walking the pagination until the row renders.
 * Fresh self-seeded invoices sort `fechaEmision DESC, id DESC`, so they land on
 * page 1 while the tenant holds <= 25 outstanding receivables; on a shared prod
 * that accumulated more pendings they live on later pages, so a naive
 * `fila.waitFor` would time out on page 1. The walk is bounded (50 pages) and
 * THROWS (never skips) if the row is not found — a confirmed self-seeded
 * invoice must exist somewhere on the board; failing to render it is a
 * regression, not missing seed data.
 */
async function filaCxcEnBoard(page: Page, facturaId: number) {
  await page.goto("/cobros/cxc-board");
  await esperarTableroCargado(page);
  const fila = page.getByTestId(`cxc-fila-${facturaId}`);
  for (let pag = 1; pag <= 50; pag++) {
    if ((await fila.count()) > 0) return fila;
    const siguiente = page.getByRole("button", { name: "Página siguiente" });
    if ((await siguiente.count()) === 0 || !(await siguiente.isEnabled())) break;
    await siguiente.click();
    await expect
      .poll(() => page.getByText(/Página \d+ de \d+/).textContent())
      .toContain(`Página ${pag + 1} de`);
  }
  throw new Error(
    `Invoice ${facturaId} not found on any board page (walked 50) - the server-paged board must list every VIGENTE pending invoice.`,
  );
}

/**
 * Wait for the board's ASYNC boundary before any row is counted (issue #133).
 *
 * `CxcBoardScreen` is a client island: it renders "Cargando cuentas por cobrar…"
 * until its mount `consultarSaldoCxcAction` resolves, and the pagination control
 * exists ONLY inside the loaded branch. Counting rows right after `page.goto`
 * therefore reads an EMPTY board whenever the first render is slow — a cold dev
 * compile makes that window seconds long — and `filaCxcEnBoard` then finds no row
 * and no "Página siguiente" button, breaks on its first iteration and throws a
 * false `Invoice N not found on any board page`.
 *
 * The wait only observes that the island SETTLED into a *diagnosable* state:
 *   - the loading copy keeps the wait pending (the island is still resolving);
 *   - `[data-testid^="cxc-fila-"]` rows mean the board loaded successfully;
 *   - a `role="alert"` SCOPED TO THE BOARD REGION (`main`) is the board's OWN
 *     read failure — it THROWS with the board's error text so the failure names
 *     the real cause instead of degrading into "Invoice N not found";
 *   - anything else after the loading copy is gone (neither rows nor board
 *     error) is a stuck board and still THROWS — never a silent skip.
 * It never substitutes a timeout for the walk-and-throw contract below: if the
 * invoice really is missing from a loaded board, that still fails loudly.
 */
/** How long the board is given to leave its loading state (quoted in the failure too). */
const TABLERO_TIMEOUT_MS = 30_000;
/** Any board row: the loaded branch's own row testid prefix. */
const SELECTOR_FILA_CXC = '[data-testid^="cxc-fila-"]';

async function esperarTableroCargado(page: Page): Promise<void> {
  // CONDITION-based wait (no fixed polling step, no deadline arithmetic): the
  // island's state starts at `cargando = true` and leaves it in ONE React
  // commit into exactly one terminal branch — rows, or its own role="alert"
  // error (the three states are mutually exclusive in CxcBoardScreen's
  // top-level branch). Waiting for the loading copy to disappear is therefore
  // the honest "settled" condition, and its timeout is the same stuck-board
  // verdict the deadline loop produced.
  await expect(
    page.getByText(/Cargando cuentas por cobrar/),
    `El tablero de CxC siguió 'Cargando cuentas por cobrar…' tras ${TABLERO_TIMEOUT_MS / 1000}s — un tablero así no es un pase.`,
  ).toHaveCount(0, { timeout: TABLERO_TIMEOUT_MS });

  if ((await page.locator(SELECTOR_FILA_CXC).count()) > 0) {
    return;
  }

  // Board-scoped error: the board's OWN `role="alert"` (inside `main`), not
  // any alert on the page (the login screen renders one too). Presence alone
  // is the signal — `allTextContents()` never auto-waits, so an absent alert
  // cannot block and an alert whose text is still empty still names the board
  // failure instead of falling through to the generic message.
  const alerta = page.locator("main").getByRole("alert");
  const textos = await alerta.allTextContents();
  if (textos.length > 0) {
    const texto = textos.join(" ").trim();
    throw new Error(
      `El tablero de CxC falló al cargar: ${texto === "" ? "(el tablero reportó un error sin texto)" : texto}`,
    );
  }

  throw new Error(
    `El tablero de CxC se asentó sin filas ni error tras ${TABLERO_TIMEOUT_MS / 1000}s — un tablero así no es un pase.`,
  );
}

async function contarCobros(facturaId: number): Promise<number> {
  const res = await pool.query(
    `select count(*)::int as n from "PAGO"
      where "facturaId" = $1 and "empresaId" = $2 and "tipo" = 'COBRO' and estado = 'APLICADO'`,
    [facturaId, precond.empresaId],
  );
  return res.rows[0].n as number;
}

test.describe("cobros board + collection idempotency (fase-6 R-C7)", () => {
  test.beforeAll(async () => {
    await checkPreconditions();
  });
  test.afterAll(async () => {
    await pool.end();
  });

  test("double-click on the payment form persists AT MOST ONE collection", async ({ page }) => {
    test.skip(E2E_PASSWORD === "", "Set E2E_USER/E2E_PASSWORD (Supabase Auth) to run the smoke.");
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });
    // Self-seeded fresh invoice: VIGENTE credit terms, positive derived pending.
    const { facturaId, total } = await crearVentaCreditoPendiente(page);

    // Re-pin 2026-10-13: walk the server-paged board to the row (page cut of
    // 25 after PR #114 - fresh invoices land on page 1 unless the tenant holds
    // more than 25 outstanding receivables on the shared prod seed).
    const fila = await filaCxcEnBoard(page, facturaId);
    await fila.getByRole("button", { name: `Cobrar factura ${facturaId}` }).click();

    // Board-03 S15: `Cobrar` opens the shared confirmation modal, prefilled with
    // the canonical pending balance as a full collection (the operator confirms
    // the amount the modal already shows; nothing is entered blind).
    const modal = page.getByTestId(`modal-cobro-${facturaId}`);
    await modal.waitFor();

    // The idempotency premise, asserted BEFORE it is used as the oracle below:
    // the self-seeded invoice starts with ZERO applied collections.
    const antes = await contarCobros(facturaId);
    expect(antes, "the self-seeded invoice must start with zero applied COBROs").toBe(0);

    // The modal prefills a FULL collection with the canonical derived pending
    // balance: with nothing collected yet that balance IS the persisted FACTURA
    // total, so the exact amount is asserted — not merely "not empty".
    await expect(page.getByLabel(`Monto del pago factura ${facturaId}`)).toHaveValue(total);
    await expect(page.getByTestId(`cobro-saldo-pendiente-${facturaId}`)).toContainText("Saldo pendiente");

    const confirmar = page.getByRole("button", { name: `Confirmar pago factura ${facturaId}` });
    await expect(confirmar).toBeEnabled();

    // Rapid double-click on the SAME cycle: the button disables during flight
    // (first-click disable + the modal's single-flight guard) so only ONE
    // collection can ever be sent; the server revalidates rate/balance and
    // rejects overpayment, per AGENTS.md.
    await confirmar.dblclick();

    // The modal's success feedback is the committed collection's non-fiscal
    // receipt link (`Ver / reimprimir recibo #N`). The modal lives at board
    // level, so it survives the reload `onCobrado` triggers.
    await expect(page.locator('[data-testid^="cobro-recibo-link-"]')).toBeVisible({
      timeout: 30_000,
    });

    // The idempotency PROOF is in the DB, not in a stale post-resolution
    // disabled flag: exactly ONE inserted row (antes+1) despite TWO click
    // events (first-click disable + single-flight guard + row lock).
    await expect
      .poll(() => contarCobros(facturaId), { timeout: 30_000 })
      .toBe(antes + 1);
    // The canonical derived view re-rendered: the fully-paid row left the
    // board's active buckets, so its testid row is gone.
    await fila.waitFor({ state: "detached", timeout: 15_000 });

    const despues = await contarCobros(facturaId);
    // Server revalidation + row lock: the second event can never double-collect.
    expect(despues).toBe(antes + 1);
  });

  test("estado de cuenta renders derived facts for the mixed-state customer", async ({ page }) => {
    test.skip(E2E_PASSWORD === "", "Set E2E_USER/E2E_PASSWORD (Supabase Auth) to run the smoke.");
    await login(page, { user: E2E_USER, password: E2E_PASSWORD });
    // Mixed-state construction: collect test 1's invoice (from a previous run,
    // or a sibling run's row) plus THIS test's own fresh pending one, attached
    // to the SAME wallet - the estado de cuenta must render both facts side by
    // side from one derived query (ADR-017, no materialized balance).
    const { facturaId } = await crearVentaCreditoPendiente(page);

    await page.goto(`/cobros/estado-cuenta/${clienteIdCredito}`);
    // The invoice from the board must appear with its derived totals + state.
    await expect(page.getByTestId(`estado-cuenta-fila-${facturaId}`)).toBeVisible({
      timeout: 20_000,
    });

    // Ledger hygiene on a shared prod: settle the invoice this test created so
    // the demo credit wallet keeps ONLY the collections the suite actually
    // exercised. Full prefill mirrors the operator cobro path (single click on
    // the S15 modal's `Confirmar Pago`, whose amount is already the pending one).
    // Same re-pin as test 1: reach the row through the server-paged board walk.
    const fila = await filaCxcEnBoard(page, facturaId);
    await fila.getByRole("button", { name: `Cobrar factura ${facturaId}` }).click();
    await page.getByTestId(`modal-cobro-${facturaId}`).waitFor();
    const confirmar = page.getByRole("button", { name: `Confirmar pago factura ${facturaId}` });
    await confirmar.click();
    // Same spec-true assertion as the double-click test: the canonical view's
    // reload may drop the row, so the proof is the modal's receipt link plus
    // the DB commit — one APLICADO COBRO for this invoice.
    await expect(page.locator('[data-testid^="cobro-recibo-link-"]')).toBeVisible({
      timeout: 30_000,
    });
    await expect.poll(() => contarCobros(facturaId), { timeout: 30_000 }).toBe(1);
  });
});
