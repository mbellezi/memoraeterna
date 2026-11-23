import { topicIdOfPath } from "../__fixtures__/id-fixtures";
import type { NeighboursFixtureInput } from "../__fixtures__/neighbours-fixtures";
import { screenTranslator } from "../../../workspace/screen-locale";
import type { ScreenModule } from "../../../workspace/surfaces";
import { RelationsLens } from "../../../workspace/destinations/map/relations/RelationsLens";
import { dialNeighbourhood, dialRelationDetail } from "./__fixtures__/dial-fixtures";
import { dialSurfaceId } from "./Dial";

const t = screenTranslator();
const noop = () => undefined;

/**
 * What the Map › Grafo's dial screens share (F6 T212; XFIX): the fake `window.app` answers for a set of
 * neighbours and the page around the lens. `map-dial` reads the record's eleven (or a variant), and
 * `map-dial-dense` the record's forty, so a full run reads the dense regime (13-40 neighbours: leaders, dots)
 * with no variant to remember.
 */
export function dialScreen(library: () => NeighboursFixtureInput, surface: string = dialSurfaceId) {
  const answers = {
    "objects.relationDetail": (request: { relationIds: readonly string[]; noteId?: string }) =>
      dialRelationDetail(library(), request)
  };
  const fixtures: ScreenModule["fixtures"] = {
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
  const render = () => (
    // The Map page's chain around the Grafo (MapRoot): the window bounds the page, the page scrolls inside it.
    <div className="flex h-full min-h-0 flex-col bg-background px-6 py-5 max-[1179px]:px-4">
      <RelationsLens
        t={t}
        active
        scope={{ kind: "note", id: library().center.id }}
        onOpenNote={noop}
        onShowTree={noop}
        onCenter={noop}
        frame={{ surface }}
      />
    </div>
  );
  return { fixtures, render };
}
