import type { ScreenModule } from "../../../surfaces";
import {
  libraryFixtures,
  mediumLibrary,
  renderLibrary
} from "./__fixtures__/library-screen-fixtures";
import type { SearchField } from "./library-search";

export const surface = "map-library-search";

/**
 * Map › Grafo › "Todos os ramos" with a query in the panel's search (F7, the owner's request of
 * 2026-12-10): the app's engine answers, the results take the panel, and in the picture the notes
 * found stay at full strength while the rest recedes as around a chosen note.
 */
export const fixtures: ScreenModule["fixtures"] = libraryFixtures(mediumLibrary);

/** What stands in the panel's field (`SearchField`), typed as the owner would. */
const query: Parameters<typeof SearchField>[0]["value"] = "memória";

export const render = () => renderLibrary({ surface, mode: "flat", read: mediumLibrary, query });
