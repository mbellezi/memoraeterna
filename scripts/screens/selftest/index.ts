import type { SurfaceEntry } from "../../../apps/desktop/src/renderer/workspace/surfaces";

/**
 * The harness's own surface, listed apart from `surfaces.ts` (which the renderer's coverage test and
 * every default run read): `--screen harness-selftest` bundles it, nothing else does. The paths are
 * relative to the renderer, which is how the tool resolves every surface.
 */
export const selfTestSurface: SurfaceEntry = {
  id: "harness-selftest",
  kind: "panel",
  implementation: "../../../../scripts/screens/selftest/HarnessSelfTest.tsx",
  screen: "../../../../scripts/screens/selftest/harness-selftest.screen.tsx"
};
