import type { ScreenModule } from "../../../surfaces";
import { atlasFixtures, renderAtlas } from "./__fixtures__/atlas-screen-fixtures";

export const surface = "map-atlas-topic";

/** Map › Atlas with a topic chosen (F7): its size, its largest topics and its neighbours. */
export const fixtures: ScreenModule["fixtures"] = atlasFixtures;

export const render = () => renderAtlas(surface, "topic");
