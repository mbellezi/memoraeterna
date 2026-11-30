import type { ScreenModule } from "../../../surfaces";
import { atlasFixtures, renderAtlas } from "./__fixtures__/atlas-screen-fixtures";
import type { AtlasSelection } from "./atlas-selection";

export const surface = "map-atlas-note";

/** Map › Atlas with a note chosen (F7): its relations as arcs on the map and rows in the panel. */
export const fixtures: ScreenModule["fixtures"] = atlasFixtures;

/** What the lens opens with chosen. */
const chosen: AtlasSelection["kind"] = "note";

export const render = () => renderAtlas(surface, chosen);
