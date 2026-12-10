import { createSettledLayout } from "../../../../components/graph/living/settled-layout";
import { formatView } from "../../../route";
import { screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { AddSourceContext } from "../../../workspace-bridge";
import { MapRoot } from "../MapRoot";
import { libraryFixtures, mediumLibrary } from "./__fixtures__/library-screen-fixtures";

export const surface = "destination-map-library";

const noop = () => undefined;

/**
 * The Map with the Grafo on "Todos os ramos" (F7): the destination's title, its tabs and, beside the
 * Grafo tab, the switch of its views ("Ver: Um ramo | Todos os ramos | Globo 3D"), over the lens.
 */
export const fixtures: ScreenModule["fixtures"] = libraryFixtures(mediumLibrary);

export function render() {
  return (
    <AddSourceContext.Provider value={noop}>
      <div className="h-full min-h-[640px] bg-background">
        <MapRoot
          t={screenTranslator()}
          address={formatView({ view: "map", lens: "web" })}
          mode="full"
          active
          onState={noop}
          onPlace={noop}
          onOpen={noop}
          surface={surface}
          libraryLayout={createSettledLayout}
        />
      </div>
    </AddSourceContext.Provider>
  );
}
