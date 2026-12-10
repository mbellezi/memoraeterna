import type { ScreenModule } from "../../../surfaces";
import {
  libraryFixtures,
  renderLibrary,
  tinyLibrary
} from "./__fixtures__/library-screen-fixtures";
import { createLibraryPinStore } from "./library-pins";

export const surface = "map-library-tiny";

/** Two of the library's notes the person left in place, kept in memory for the capture. */
function pinnedTwo() {
  const store = createLibraryPinStore(null);
  const [first, second] = tinyLibrary().notes;
  store.write("flat", { [first!.id]: [-140, -60, 0], [second!.id]: [150, 70, 0] });
  return store;
}

/**
 * Map › Grafo › "Todos os ramos" on a small library (F7): 74 notes in six areas, every name readable,
 * two notes left in place by the person (their pin marks and the status line say so).
 */
export const fixtures: ScreenModule["fixtures"] = libraryFixtures(tinyLibrary);

export const render = () =>
  renderLibrary({ surface, mode: "flat", read: tinyLibrary, pins: pinnedTwo() });
