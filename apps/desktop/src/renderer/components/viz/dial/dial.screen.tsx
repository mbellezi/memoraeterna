import { topicIdOfPath } from "../__fixtures__/id-fixtures";
import type { NeighboursFixtureInput } from "../__fixtures__/neighbours-fixtures";
import { screenLocale, screenTranslator } from "../../../workspace/screen-locale";
import { screenVariant } from "../../../workspace/screen-variant";
import type { ScreenModule } from "../../../workspace/surfaces";
import { RelationsLens } from "../../../workspace/destinations/map/relations/RelationsLens";
import { dialNeighbourhood, dialRelationDetail, dialSet } from "./__fixtures__/dial-fixtures";
import { dialSurfaceId } from "./Dial";

export const surface = dialSurfaceId;

const t = screenTranslator();
const noop = () => undefined;

/**
 * The Map › Grafo centred on one note: the dial (F6 T212, design §5.1). A run with
 * `--variant neighbours-5|11|24|40` draws the harness's set; a run without one draws the record's
 * eleven. The note's language follows the run's locale (pt-BR draws the record's titles).
 */
const library = (): NeighboursFixtureInput => {
  const variant = screenVariant<NeighboursFixtureInput>("neighbours")?.data;
  if (!variant) return dialSet("neighbours-11", screenLocale() === "pt-BR" ? "pt-BR" : "en");
  // The record's 40 frame draws the 40 strongest of 57 (the truncation note): the harness's set
  // counts only the 40 it carries.
  return variant.neighbours.length === 40 ? { ...variant, total: 57 } : variant;
};

const answers = {
  "objects.relationDetail": (request: { relationIds: readonly string[]; noteId?: string }) =>
    dialRelationDetail(library(), request)
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...answers,
    "objects.neighborhood": () => dialNeighbourhood(library())
  },
  empty: {
    ...answers,
    "objects.neighborhood": () => {
      const input = library();
      return dialNeighbourhood({ ...input, neighbours: [] });
    }
  },
  // The neighbourhood read fails, the note itself is there: the error keeps its topic and title
  // (T212 round 4).
  error: {
    "objects.locate": () => {
      const centre = library().center;
      const topics = centre.path.map((title, index) => ({
        kind: "topic" as const,
        id: topicIdOfPath(centre.path.slice(0, index + 1)),
        title
      }));
      return {
        object: { kind: "note" as const, id: centre.id, title: centre.title },
        primaryPath: [...topics, { kind: "note" as const, id: centre.id, title: centre.title }],
        alsoIn: [],
        citedBy: [],
        counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 0, children: 0 }
      };
    }
  }
};

export function render() {
  const centre = library().center.id;
  return (
    // The Map page's chain around the Grafo (MapRoot): the window bounds the page, the page scrolls inside it.
    <div className="h-full min-h-0 overflow-y-auto bg-background px-6 py-5 max-[1179px]:px-4">
      <RelationsLens
        t={t}
        active
        scope={{ kind: "note", id: centre }}
        onOpenNote={noop}
        onShowTree={noop}
        onCenter={noop}
        frame={{ surface }}
      />
    </div>
  );
}
