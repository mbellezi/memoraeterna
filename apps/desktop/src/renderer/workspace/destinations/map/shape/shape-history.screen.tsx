import {
  screenAppLanguage,
  screenTopicDiff
} from "../../../../components/viz/alluvial/__fixtures__/alluvial-screen-fixtures";
import { screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { sampleChange, sampleChangeSet } from "./shape-fixtures";
import { ShapeChanges } from "./ShapeChanges";

/**
 * Map › Árvore's history (F6 T215, the alluvial's second host): "Mudou hoje" in the inspector's
 * column (372 px at 1440, 288 at 960), its change opened on its before and after: the alluvial's
 * thumbnail with the full-window button, the impact numbers and the "O que muda" table. The window
 * draws it whole (the standing `full` state). `--variant diff-6|diff-12` draws the harness's
 * proposals.
 */
export const surface = "shape-history";

const t = screenTranslator();
const noop = () => undefined;
const change = sampleChange({ titleParams: { operations: 3, items: 33 } });

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "changes.diff": () => screenTopicDiff(screenAppLanguage(t.locale)),
    "topics.changeSet": sampleChangeSet()
  },
  empty: {
    "changes.diff": null
  }
};

export function render() {
  return (
    <aside
      aria-label={t("topics.shape.panel.label")}
      className="relative h-full max-h-full w-[min(372px,30vw)] min-w-0 overflow-y-auto"
      data-shape-history=""
    >
      <ShapeChanges
        t={t}
        changes={[change]}
        actions={{}}
        details={{ [change.id]: { status: "loading" } }}
        onUndo={noop}
        onToggleDetails={noop}
      />
    </aside>
  );
}
