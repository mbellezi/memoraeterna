import { screenLocale, screenTranslator } from "../../../screen-locale";
import { screenVariant } from "../../../screen-variant";
import type { ScreenModule } from "../../../surfaces";
import {
  ramoFrame40,
  ramoNeighbourhood,
  ramoNotesPage,
  toRamoReads,
  type RamoFixtureInput,
  type RamoReads
} from "./__fixtures__/ramo-fixtures";
import { RamoLens, surfaceId } from "./RamoLens";

export const surface = surfaceId;

const t = screenTranslator();
const noop = () => undefined;

/**
 * Map › Ramo (F6 T216, design §5.3): one branch as an outline with the selected note's connections.
 * A run with `--variant ramo-19|ramo-40topics|ramo-300rows` draws the harness's branch; a run
 * without one draws the accepted 40-topic frame (the selected note at depth 5, the root in the
 * crumb). The fixture's open topics are the person's (`frame.open`); the default rule is tested in
 * `ramo-model.test.ts`. Read at render and answer time, never at import.
 */
const built = new Map<string, RamoReads>();
function reads(): RamoReads {
  const variant = screenVariant<RamoFixtureInput>("ramo");
  const language = variant?.language ?? (screenLocale() === "pt-BR" ? "pt-BR" : "en");
  const key = `${variant?.name ?? "frame40"}:${language}`;
  let value = built.get(key);
  if (!value) {
    value = toRamoReads(variant?.data ?? ramoFrame40(language), language);
    built.set(key, value);
  }
  return value;
}

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "topics.shape": () => reads().shape,
    "topics.notes": (input: { id: string; limit?: number }) => ramoNotesPage(reads(), input),
    "objects.neighborhood": (input: { objectId: string }) => ramoNeighbourhood(reads(), input)
  },
  // A tree with no areas: the note's area is not there (the empty state, not "no place").
  empty: {
    "topics.shape": () => {
      const shape = reads().shape;
      return {
        ...shape,
        nodes: shape.nodes.filter((node) => node.depth === 0),
        summary: { ...shape.summary, items: 0, topics: 0 }
      };
    },
    "topics.notes": () => ({ items: [], nextCursor: null }),
    "objects.neighborhood": (input: { objectId: string }) => ramoNeighbourhood(reads(), input)
  }
};

export function render() {
  const data = reads();
  return (
    <div className="min-h-[720px] bg-background px-6 py-5 max-[1179px]:px-4">
      <RamoLens
        t={t}
        active
        scope={{ kind: "note", id: data.selectedId }}
        onOpenNote={noop}
        onOpenTopic={noop}
        onCenter={noop}
        onShowTree={noop}
        frame={{ surface, open: data.open }}
      />
    </div>
  );
}
