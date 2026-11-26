import { screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { AddSourceContext } from "../../../workspace-bridge";
import { sampleChangeSet, sampleHistory, sampleShape } from "./shape-fixtures";
import { ShapeScreen } from "./ShapeScreen";

export const surface = "shape";

const t = screenTranslator();
const noop = () => undefined;

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "topics.shape": sampleShape(),
    "topics.history": sampleHistory,
    "topics.changeSet": sampleChangeSet(),
    "topics.review": null,
    "topics.undo": { status: "undone" }
  },
  empty: {
    "topics.history": sampleHistory,
    "topics.shape": sampleShape({
      nodes: [],
      warnings: [],
      changedToday: [],
      summary: {
        items: 0,
        notes: 0,
        topics: 0,
        meanDepth: 0,
        reachable: 0,
        unsortedShare: 0,
        needsVector: 0,
        soft: 0,
        hard: 0
      }
    })
  }
};

export function render() {
  return (
    <AddSourceContext.Provider value={noop}>
      {/* The Map page's chain around the Arvore (MapRoot): the window bounds the page and the lens fills what is left. */}
      <div className="flex h-full min-h-0 min-w-0 flex-col overflow-y-auto bg-background px-6 py-5 max-[1179px]:px-4">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ShapeScreen t={t} active onNavigate={noop} />
        </div>
      </div>
    </AddSourceContext.Provider>
  );
}
