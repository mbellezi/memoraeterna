import { screenTranslator } from "../../screen-locale";
import { formatView } from "../../route";
import type { ScreenModule } from "../../surfaces";
import { AddSourceContext } from "../../workspace-bridge";
import { MapRoot, oneLevelSurfaceId } from "./MapRoot";
import { fixtures as mapFixtures } from "./map.screen";
import { oneLevelShape } from "./shape/shape-fixtures";

export const surface = oneLevelSurfaceId;

const t = screenTranslator();
const noop = () => undefined;

/** The Map › Árvore of the live library's tree: one level of six long-named topics (gate U2). */
export const fixtures: ScreenModule["fixtures"] = {
  success: { ...mapFixtures.success, "topics.shape": oneLevelShape() },
  empty: mapFixtures.empty
};

export function render() {
  return (
    <AddSourceContext.Provider value={noop}>
      <div className="h-full min-h-[640px] bg-background">
        <MapRoot
          t={t}
          surface={oneLevelSurfaceId}
          address={formatView({ view: "map", lens: "shape" })}
          mode="full"
          active
          onState={noop}
          onPlace={noop}
          onOpen={noop}
        />
      </div>
    </AddSourceContext.Provider>
  );
}
