import type { ScreenModule } from "../../../surfaces";
import {
  libraryFixtures,
  mediumLibrary,
  renderLibrary
} from "./__fixtures__/library-screen-fixtures";
import { buildLibraryModel, connectionsOf, placeOf } from "./library-model";

export const surface = "map-library-selected";

/**
 * The note the screen chooses: the most connected one that sits in a topic below its area, so the
 * panel shows a whole path (area › topic) and connections of several kinds.
 */
function chosenNote(): string {
  const model = buildLibraryModel(mediumLibrary(), {
    unnamedTopic: "",
    untitledNote: "",
    noPlace: ""
  });
  const node = model.data.nodes
    .map((_, at) => at)
    .filter((at) => placeOf(model, at).topic !== null)
    .sort(
      (left, right) =>
        new Set(connectionsOf(model, right).map((row) => row.kind)).size -
          new Set(connectionsOf(model, left).map((row) => row.kind)).size ||
        model.data.nodes[right]!.degree - model.data.nodes[left]!.degree ||
        left - right
    )[0]!;
  return model.data.nodes[node]!.id;
}

/**
 * Map › Grafo › "Todos os ramos" with a note chosen (F7): the note, its neighbours and its
 * connections stay, the rest recedes; the panel says the note, its place and its connections by kind.
 */
export const fixtures: ScreenModule["fixtures"] = libraryFixtures(mediumLibrary);

export const render = () =>
  renderLibrary({ surface, mode: "flat", read: mediumLibrary, chosen: chosenNote() });
