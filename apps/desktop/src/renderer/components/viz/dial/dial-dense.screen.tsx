import { screenLocale } from "../../../workspace/screen-locale";
import { dialSet } from "./__fixtures__/dial-fixtures";
import { dialScreen } from "./dial-screen-parts";

export const surface = "map-dial-dense";

/**
 * The Map › Grafo centred on a note with forty neighbours of its fifty-seven (F6 XFIX, design §5.1 round 3):
 * the dense dial, whose 13-40 leaders (`--viz-leader`, D21's registered exception) and dots the 11-neighbour
 * `map-dial` never draws. A screen of its own, so every full run and the contrast record read it.
 */
const screen = dialScreen(
  () => dialSet("neighbours-40", screenLocale() === "pt-BR" ? "pt-BR" : "en"),
  surface
);

export const fixtures = screen.fixtures;
export const render = screen.render;
