import type { ScreenModule } from "../../../surfaces";
import { atlasFixtures, renderAtlas } from "./__fixtures__/atlas-screen-fixtures";
import { surfaceId } from "./AtlasLens";

export const surface = surfaceId;

/**
 * Map › Atlas (F7): a fictitious library of twelve areas laid out by the product's own layout
 * (`scripts/fixtures/atlas-lens.ts` writes the fixture), drawn with relief, nothing chosen.
 */
export const fixtures: ScreenModule["fixtures"] = atlasFixtures;

export const render = () => renderAtlas(surface, null);
