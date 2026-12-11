import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import jsxA11y from "eslint-plugin-jsx-a11y";
import systemfact from "./tools/eslint-plugin-systemfact/index.ts";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    plugins: { systemfact },
    rules: {
      "systemfact/server-action-must-wrap-tenant": "error",
      // Billing PR3 (odd/tasks/billing-feature.md v4 D4): every `withTenantTransaction` call
      // in an actions module must state the subscription decision explicitly, so no
      // money/inventory/NCF write silently escapes the gate.
      "systemfact/suscripcion-gate-enforcement": "error",
    },
    files: [
      "src/**/actions.ts",
      "src/**/actions.tsx",
      "src/**/actions.*.ts",
      "src/**/actions.*.tsx",
    ],
  },
  // a11y (slice D): every jsx-a11y recommended rule as error. Rules are set by
  // name only: eslint-config-next already registers the plugin, re-registering
  // it would throw "Cannot redefine plugin".
  {
    files: ["src/**/*.{ts,tsx,js,jsx}"],
    rules: {
      ...Object.fromEntries(
        Object.entries(jsxA11y.flatConfigs.recommended.rules).map(([name, cfg]) => [
          name,
          Array.isArray(cfg) ? ["error", ...cfg.slice(1)] : "error",
        ]),
      ),
      // Deprecated; contradicts label-has-associated-control.
      "jsx-a11y/label-has-for": "off",
      // The project Label (src/components/ui/label.tsx) wraps <label>.
      "jsx-a11y/label-has-associated-control": [
        "error",
        { labelComponents: ["Label"], controlComponents: ["Input"], assert: "either" },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
