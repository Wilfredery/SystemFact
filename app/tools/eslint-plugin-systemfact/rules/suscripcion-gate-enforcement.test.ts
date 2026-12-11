/**
 * RuleTester tests for `systemfact/suscripcion-gate-enforcement` (billing PR3,
 * odd/tasks/billing-feature.md v4 D4 / A4 "enforcement choke point": a sibling ESLint rule
 * over `src/** /actions*.ts(x)` requiring the subscription decision on every
 * `withTenantTransaction` call).
 *
 * The decision must be EXPLICIT at every call site — `{ suscripcion: "verificar" }` for
 * money/inventory/NCF writes, `{ suscripcion: "omitir" }` for reads — so a new action can
 * never silently escape the gate. An omitted option is an error.
 */

import { RuleTester } from "@typescript-eslint/rule-tester";
import { rule, RULE_NAME } from "./suscripcion-gate-enforcement";

if (typeof describe === "undefined") {
  RuleTester.describe = (name, fn) => fn();
  RuleTester.it = (_name, fn) => fn();
  RuleTester.afterAll = () => {};
}

const ruleTester = new RuleTester();
const actionsFilename = "app/src/modules/producto/http/actions.ts";
const splitWriteFilename = "app/src/modules/venta/http/actions.escritura.ts";
const splitReadFilename = "app/src/modules/venta/http/actions.lectura.ts";

ruleTester.run(RULE_NAME, rule, {
  valid: [
    // A money/inventory/NCF write opts in.
    {
      filename: actionsFilename,
      code: "export async function x() { return withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"verificar\" }); }",
    },
    // A read opts out explicitly.
    {
      filename: actionsFilename,
      code: "export async function y() { return withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"omitir\" }); }",
    },
    // Split action files carry the same obligation.
    {
      filename: splitWriteFilename,
      code: "export async function crear() { await withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"verificar\" }); }",
    },
    {
      filename: splitReadFilename,
      code: "export async function listar() { await withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"omitir\" }); }",
    },
    // Extra options alongside the required one.
    {
      filename: actionsFilename,
      code: "export async function z() { return withTenantTransaction(ctx, async (tx) => {}, { timeoutMs: 30000, suscripcion: \"verificar\" }); }",
    },
    // Property order does not matter.
    {
      filename: actionsFilename,
      code: "export async function ordered() { return withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"omitir\", timeoutMs: 5 }); }",
    },
    // Quoted key and a multi-line argument list are both fine.
    {
      filename: actionsFilename,
      code: "export async function quoted() {\n  return withTenantTransaction(\n    ctx,\n    async (tx) => {},\n    { \"suscripcion\": \"verificar\" },\n  );\n}",
    },
    // Two explicit calls in one action.
    {
      filename: actionsFilename,
      code: "export async function twice() { await withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"omitir\" }); return withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"verificar\" }); }",
    },
    // Non-actions modules are out of scope.
    {
      filename: "app/src/lib/utils.ts",
      code: "export async function helper() { return withTenantTransaction(ctx, async (tx) => {}); }",
    },
    // Test/spec files are excluded even without the option.
    {
      filename: "app/src/modules/producto/http/actions.test.ts",
      code: "export async function testHelper() { return withTenantTransaction(ctx, async (tx) => {}); }",
    },
    {
      filename: "app/src/modules/venta/http/actions.spec.ts",
      code: "export async function specHelper() { return withTenantTransaction(ctx, async (tx) => {}); }",
    },
    // Other helpers are not the choke point.
    {
      filename: actionsFilename,
      code: "export async function other() { return otroWrapper(ctx, async (tx) => {}); }",
    },
  ],
  invalid: [
    // The option is omitted entirely.
    {
      filename: actionsFilename,
      code: "export async function omitted() { return withTenantTransaction(ctx, async (tx) => {}); }",
      errors: [{ messageId: "missingGateOption" }],
    },
    // An options object without the decision is still an omission.
    {
      filename: actionsFilename,
      code: "export async function noDecision() { return withTenantTransaction(ctx, async (tx) => {}, { timeoutMs: 30000 }); }",
      errors: [{ messageId: "missingGateOption" }],
    },
    // A near-miss literal is refused (no free strings).
    {
      filename: actionsFilename,
      code: "export async function wrongLiteral() { return withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"VERIFICAR\" }); }",
      errors: [{ messageId: "missingGateOption" }],
    },
    // A boolean instead of the string union is refused.
    {
      filename: actionsFilename,
      code: "export async function wrongType() { return withTenantTransaction(ctx, async (tx) => {}, { suscripcion: true }); }",
      errors: [{ messageId: "missingGateOption" }],
    },
    // A non-literal value cannot be verified statically.
    {
      filename: actionsFilename,
      code: "export async function dynamicOption() { return withTenantTransaction(ctx, async (tx) => {}, { suscripcion: decision }); }",
      errors: [{ messageId: "missingGateOption" }],
    },
    // The third argument is not an object literal.
    {
      filename: actionsFilename,
      code: "export async function passedOptions() { return withTenantTransaction(ctx, async (tx) => {}, opciones); }",
      errors: [{ messageId: "missingGateOption" }],
    },
    // Split action files are checked too.
    {
      filename: splitWriteFilename,
      code: "export async function crear() { await withTenantTransaction(ctx, async (tx) => {}); }",
      errors: [{ messageId: "missingGateOption" }],
    },
    // Internal (non-exported) adapters are checked: the choke point has no exception.
    {
      filename: "app/src/modules/tenant/http/actions.sucursal.ts",
      code: "async function cambiarEstado(input) { return withTenantTransaction(ctx, async (tx) => {}); }",
      errors: [{ messageId: "missingGateOption" }],
    },
    // Every offending call is reported, not just the first.
    {
      filename: actionsFilename,
      code: "export async function both() { await withTenantTransaction(ctx, async (tx) => {}); return withTenantTransaction(ctx, async (tx) => {}, { suscripcion: \"omitir\" }); }",
      errors: [{ messageId: "missingGateOption" }],
    },
  ],
});
