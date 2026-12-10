import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

// The living graph's lab (`index.html`): only the scene, the renderer's real tokens and fonts, and
// the workspace packages the scene's imports reach, resolved to their sources as the app does.
const here = dirname(fileURLToPath(import.meta.url));
const repository = resolve(here, "../..");

export default defineConfig({
  root: here,
  logLevel: "warn",
  resolve: {
    alias: {
      "@app/domain": resolve(repository, "packages/domain/src/index.ts"),
      "@app/i18n": resolve(repository, "packages/i18n/src/index.ts"),
      "@app/integration-contracts": resolve(
        repository,
        "packages/integration-contracts/src/index.ts"
      ),
      "@desktop": resolve(repository, "apps/desktop/src")
    }
  },
  server: { fs: { allow: [repository] } },
  worker: { format: "es" }
});
