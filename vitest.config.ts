import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "apps/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.tsx",
      "packages/*/src/**/*.test.ts",
      "packages/*/src/**/*.test.tsx",
      "scripts/ask/**/*.test.ts",
      "scripts/bench/**/*.test.ts",
      "scripts/calibration/**/*.test.ts",
      "scripts/codemods/**/*.test.ts",
      "scripts/contrast/**/*.test.ts",
      "scripts/kpi/**/*.test.ts",
      "scripts/db/**/*.test.ts",
      "scripts/golden/**/*.test.ts",
      "scripts/import-lab/**/*.test.ts",
      "scripts/legacy/**/*.test.ts",
      "scripts/lib/**/*.test.ts",
      "scripts/nightly/**/*.test.ts",
      "scripts/relations/**/*.test.ts",
      "scripts/screens/**/*.test.ts",
      "scripts/soak/**/*.test.ts",
      "scripts/spikes/atlas/**/*.test.ts",
      "scripts/spikes/atlas-f6/**/*.test.ts",
      "scripts/spikes/map3d/**/*.test.ts",
      "scripts/topics/**/*.test.ts",
      "e2e/support/**/*.test.ts"
    ],
    // A hook that stops a real PostgreSQL sidecar gives it `shutdownTimeoutMs` (10 s) to end: vitest's
    // default hook limit, also 10 s, leaves it no margin when every worker runs one (the exit proof's
    // rehearsal, 2026-11-28: one `afterAll` of 115 such files timed out in a full `npm run check`).
    hookTimeout: 30_000,
    coverage: {
      reporter: ["text", "lcov"]
    }
  }
});
