import type { ScreenModule } from "../../../surfaces";
import {
  libraryFixtures,
  mediumLibrary,
  renderLibrary
} from "./__fixtures__/library-screen-fixtures";
import { globeSurfaceId } from "./LibraryGraphLens";

export const surface = globeSurfaceId;

/** Map › Grafo › "Globo 3D" (F7): the same library as a ball of its clusters, nothing chosen. */
export const fixtures: ScreenModule["fixtures"] = libraryFixtures(mediumLibrary);

export const render = () => renderLibrary({ surface, mode: "globe", read: mediumLibrary });
