import type { NeighboursFixtureInput } from "../__fixtures__/neighbours-fixtures";
import { screenLocale } from "../../../workspace/screen-locale";
import { screenVariant } from "../../../workspace/screen-variant";
import { dialSet } from "./__fixtures__/dial-fixtures";
import { dialSurfaceId } from "./Dial";
import { dialScreen } from "./dial-screen-parts";

export const surface = dialSurfaceId;

/**
 * The Map › Grafo centred on one note: the dial (F6 T212, design §5.1). A run with
 * `--variant neighbours-5|11|24|40` draws the harness's set; a run without one draws the record's
 * eleven. The note's language follows the run's locale (pt-BR draws the record's titles). The dense dial
 * has a screen of its own, `map-dial-dense`.
 */
const library = (): NeighboursFixtureInput => {
  const variant = screenVariant<NeighboursFixtureInput>("neighbours")?.data;
  if (!variant) return dialSet("neighbours-11", screenLocale() === "pt-BR" ? "pt-BR" : "en");
  // The record's 40 frame draws the 40 strongest of 57 (the truncation note): the harness's set
  // counts only the 40 it carries.
  return variant.neighbours.length === 40 ? { ...variant, total: 57 } : variant;
};

const screen = dialScreen(library);

export const fixtures = screen.fixtures;
export const render = screen.render;
