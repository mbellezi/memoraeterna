// The parity step of a nightly run (F6 `exit-runs.md` 2 "static"; T194b): the i18n catalogue's key
// parity across the five locales, on its own config so that the step runs exactly this test,
// independently of the root `vitest.config.ts` and of the nightly suite.
//
//   npx vitest run --config scripts/nightly/vitest.parity.config.ts
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export const parityTests = ["packages/i18n/src/parity.test.ts"] as const;

export default defineConfig({
  root: fileURLToPath(new URL("../..", import.meta.url)),
  test: {
    include: [...parityTests]
  }
});
