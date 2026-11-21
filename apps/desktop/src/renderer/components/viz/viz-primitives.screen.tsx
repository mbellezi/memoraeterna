import { screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import {
  emptySample,
  fullSample,
  VizPrimitivesSheet,
  type VizSample
} from "./viz-primitives-sheet";

/**
 * The visualization primitives (F6 T200) in the screens tool: the sample chart frame in its four
 * states, the LabelBoard's debug overlay at density, the scales, the headline templates. The sheet
 * writes the largest canvas-versus-table label drift to `data-label-drift-px` on its root.
 */
export const surface = "viz-primitives";

const t = screenTranslator();

export const fixtures: ScreenModule["fixtures"] = {
  success: { "vizPrimitives.sample": fullSample },
  empty: { "vizPrimitives.sample": emptySample }
};

/** A call path the typed `window.app` does not have: only the fake one of the screens tool answers it. */
const load = (): Promise<VizSample> =>
  (
    window.app as unknown as { vizPrimitives: { sample(): Promise<VizSample> } }
  ).vizPrimitives.sample();

export function render() {
  return <VizPrimitivesSheet translator={t} load={load} />;
}
