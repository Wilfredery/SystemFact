import { ESLintUtils } from "@typescript-eslint/utils";
import type { TSESTree } from "@typescript-eslint/utils";

export const RULE_NAME = "suscripcion-gate-enforcement";

/** The two legal decisions of the subscription gate (billing PR3, D4). */
const DECISIONES = new Set(["verificar", "omitir"]);

/**
 * Every `withTenantTransaction` call in an `actions*` module must state, explicitly and
 * statically, whether the subscription gate applies: `{ suscripcion: "verificar" }` for
 * money/inventory/NCF writes, `{ suscripcion: "omitir" }` for reads. The wrapper's option
 * defaults to "omitir" so no existing call site changed behavior, which is exactly why an
 * omission has to be an ERROR here: a new write action that forgets the option would
 * silently escape the gate.
 *
 * Statically verifiable on purpose (object literal + string literal): a computed value
 * cannot be proven to enforce the gate, so it is refused like an omission.
 */
export const MENSAJE_OPCION_OBLIGATORIA =
  'withTenantTransaction() in "{{name}}" must pass the explicit third argument with the subscription decision: { suscripcion: "verificar" } for money/inventory/NCF writes or { suscripcion: "omitir" } for reads. An omitted option is an error.';

/** True when the third argument is an object literal carrying a legal `suscripcion` value. */
function tieneDecisionExplicita(argumento: TSESTree.Node | undefined): boolean {
  if (argumento === undefined || argumento.type !== "ObjectExpression") {
    return false;
  }

  return argumento.properties.some((propiedad) => {
    if (propiedad.type !== "Property" || propiedad.computed) {
      return false;
    }

    const clave = propiedad.key;
    const nombre =
      clave.type === "Identifier"
        ? clave.name
        : clave.type === "Literal"
          ? String(clave.value)
          : null;
    if (nombre !== "suscripcion") {
      return false;
    }

    const valor = propiedad.value;
    return (
      valor.type === "Literal" &&
      typeof valor.value === "string" &&
      DECISIONES.has(valor.value)
    );
  });
}

/**
 * Nearest enclosing action name for the report (outermost named function of the chain):
 * `export async function crear() {}`, `export const crear = async () => {}`, or a named
 * function expression. Falls back to "anonymous", never throws.
 */
function nombreDeLaAccion(ancestros: readonly TSESTree.Node[]): string {
  for (let i = ancestros.length - 1; i >= 0; i -= 1) {
    const nodo = ancestros[i];
    if (nodo === undefined) continue;
    if (nodo.type === "FunctionDeclaration" && nodo.id !== null) {
      return nodo.id.name;
    }
    if (nodo.type === "FunctionExpression" && nodo.id !== null) {
      return nodo.id.name;
    }
    if (nodo.type === "VariableDeclarator" && nodo.id.type === "Identifier") {
      return nodo.id.name;
    }
  }
  return "anonymous";
}

export const rule = ESLintUtils.RuleCreator(
  (name) => `https://systemfact.dev/docs/eslint/${name}`,
)({
  name: RULE_NAME,
  meta: {
    type: "problem",
    docs: {
      description:
        'Every withTenantTransaction() call in an actions file must pass an explicit { suscripcion: "verificar" | "omitir" } decision so no money/inventory/NCF write escapes the subscription gate',
    },
    messages: {
      missingGateOption: MENSAJE_OPCION_OBLIGATORIA,
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    const filename = context.filename ?? context.getFilename();
    // Anchor the test/spec exclusion to the basename (same reason as the tenant-wrap rule:
    // an unanchored match over the absolute path would disable the rule repo-wide whenever
    // the checkout path itself contains ".test.").
    const basename = filename.split(/[\\/]/).pop() ?? filename;
    if (/\.(?:test|spec)\.tsx?$/.test(basename)) {
      return {};
    }
    const isActionsFile = /[\\/]actions(?:\.[^.]+)?\.tsx?$/.test(filename);
    if (!isActionsFile) {
      return {};
    }

    return {
      CallExpression(node): void {
        if (node.callee.type !== "Identifier" || node.callee.name !== "withTenantTransaction") {
          return;
        }
        if (tieneDecisionExplicita(node.arguments[2])) {
          return;
        }

        context.report({
          node,
          messageId: "missingGateOption",
          data: { name: nombreDeLaAccion(context.sourceCode.getAncestors(node)) },
        });
      },
    };
  },
});
