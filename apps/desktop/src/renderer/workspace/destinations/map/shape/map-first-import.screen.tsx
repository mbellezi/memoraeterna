import { screenTranslator } from "../../../screen-locale";
import { formatView } from "../../../route";
import type { ScreenModule } from "../../../surfaces";
import { AddSourceContext } from "../../../workspace-bridge";
import { MapRoot } from "../MapRoot";
import { fixtures as mapFixtures } from "../map.screen";
import { deepFirstImportShape } from "./__fixtures__/first-import-fixtures";

export const surface = "destination-map-first-import";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The Map › Árvore of a deep tree right after its first import (T233 round 3, the live deep
 * library): areas with topics and subtopics, every note new, so every block shares one fill step and
 * the parts take their area's colour; at 960 the whole tree is drawn, never one area alone.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: { ...mapFixtures.success, "topics.shape": deepFirstImportShape() },
  empty: mapFixtures.empty
};

export function render() {
  return (
    <AddSourceContext.Provider value={noop}>
      <div className="h-full min-h-[640px] bg-background">
        <MapRoot
          t={t}
          surface={surface}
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
