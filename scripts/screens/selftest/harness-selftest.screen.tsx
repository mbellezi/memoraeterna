import type { ScreenModule } from "../../../apps/desktop/src/renderer/workspace/surfaces";
import { HarnessSelfTest } from "./HarnessSelfTest";
import { emptyData, selfData } from "./self-data";

/** The harness's own surface: a screen module like any other, over `window.app.selftest`. */
export const surface = "harness-selftest";

export const fixtures: ScreenModule["fixtures"] = {
  success: { "selftest.load": () => selfData() },
  empty: { "selftest.load": () => emptyData }
};

export function render() {
  return <HarnessSelfTest />;
}
