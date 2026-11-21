// The nightly runner's own test config (F6 `exit-runs.md` 8; T194a): it runs every test under
// `scripts/nightly/`, the negative controls included, independently of the root `vitest.config.ts`,
// so that an edit of the root config cannot drop them.
//
//   npx vitest run --config scripts/nightly/vitest.nightly.config.ts
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL("../..", import.meta.url)),
  test: {
    include: ["scripts/nightly/**/*.test.ts"]
  }
});
