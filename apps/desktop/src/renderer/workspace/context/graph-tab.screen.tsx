import { toObjectNeighborhood } from "../../components/viz/__fixtures__/neighbours-fixtures";
import type { NeighboursFixtureInput } from "../../components/viz/__fixtures__/neighbours-fixtures";
import { dialSet } from "../../components/viz/dial/__fixtures__/dial-fixtures";
import { screenLocale } from "../screen-locale";
import { screenVariant } from "../screen-variant";
import type { ScreenModule } from "../surfaces";
import { ContextColumn, contextFixtures, focusedNote, t } from "./context-fixtures";
import { GraphTab } from "./graph-tab";

export const surface = "context-graph";

/**
 * The context panel's Grafo tab: the small dial (F6 T212). A run with `--variant panel-8|panel-20`
 * draws the harness's set (the record's frame 3 is panel-8's eleven, less three); a run without one
 * draws the record's eleven.
 */
const library = (): NeighboursFixtureInput =>
  screenVariant<NeighboursFixtureInput>("panel")?.data ??
  dialSet("neighbours-11", screenLocale() === "pt-BR" ? "pt-BR" : "en");

const base = contextFixtures(false);

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...base,
    "objects.neighborhood": () => {
      const input = library();
      // The panel draws the focused note of the context fixtures: the variant's centre stands for it.
      const answer = toObjectNeighborhood({
        ...input,
        center: { ...input.center, id: focusedNote.id }
      });
      return answer;
    }
  },
  empty: contextFixtures(true)
};

const noop = () => undefined;

export function render() {
  return (
    <ContextColumn>
      <GraphTab
        t={t}
        address={focusedNote.address}
        kind="note"
        id={focusedNote.id}
        active
        onOpen={noop}
        onTab={noop}
        onLink={noop}
      />
    </ContextColumn>
  );
}
