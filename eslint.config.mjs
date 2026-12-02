import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    // PostgREST returns timestamptz in UTC ("...T01:30:00+00:00"), so slicing the
    // time out of an ISO string shows 08:30 Bangkok as 01:30. Use bkkTimeHHMM().
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='slice'][arguments.0.value=11][arguments.1.value=16]",
          message: "Don't slice(11, 16) an ISO timestamp (UTC) — use bkkTimeHHMM() from @/lib/format-th for Bangkok time.",
        },
      ],
    },
  },
]);

export default eslintConfig;
