import type { ScreenModule } from "../../../surfaces";
import {
  libraryFixtures,
  mediumLibrary,
  renderLibrary
} from "./__fixtures__/library-screen-fixtures";
import { surfaceId } from "./LibraryGraphLens";

export const surface = surfaceId;

/** Map › Grafo › "Todos os ramos" (F7): a fictitious library of nine areas in the plane, nothing chosen. */
export const fixtures: ScreenModule["fixtures"] = libraryFixtures(mediumLibrary);

export const render = () => renderLibrary({ surface, mode: "flat", read: mediumLibrary });
