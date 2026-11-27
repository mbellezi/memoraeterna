import { screenLocale, screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { ramoTopicAreaId, ramoTopicPage, ramoTopicShape } from "./__fixtures__/ramo-topic-fixtures";
import { RamoLens } from "./RamoLens";
import { ramoFillPage } from "./ramo-model";

/**
 * Map › Ramo opened on a topic whose subtopics are leaves, before a note is picked (T233 V2 round 3,
 * the live deep base's first view: "Curva do esquecimento", four closed subtopics, read as a bare
 * list). The largest subtopic opens by itself so notes are there to pick, the crumb says "você está
 * aqui", the connections column's place says the next action, and the readout offers the first
 * notes as buttons. The smallest subtopic's page carries a note placed there as a SECONDARY place
 * (its home is the largest topic): it is never listed twice, and "+N" counts current notes primarily
 * placed (`directNotes`), the headline's set.
 */
export const surface = "map-ramo-topic";

const t = screenTranslator();
const noop = () => undefined;
const language = () => (screenLocale() === "pt-BR" ? "pt-BR" : "en");
const shape = () => ramoTopicShape(language());

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "topics.shape": () => shape(),
    "topics.notes": (input: { id: string; limit?: number }) => ({
      items: ramoTopicPage(language(), input.id, input.limit ?? ramoFillPage),
      nextCursor: null
    })
  },
  // A tree with no areas: the topic is not there (the empty state).
  empty: {
    "topics.shape": () => {
      const whole = shape();
      return {
        ...whole,
        nodes: whole.nodes.filter((node) => node.depth === 0),
        summary: { ...whole.summary, items: 0, notes: 0, topics: 0 }
      };
    },
    "topics.notes": () => ({ items: [], nextCursor: null })
  }
};

export function render() {
  return (
    // The Map page's box: as tall as the window, the lens bounded inside it (round 3b).
    <div className="flex h-full min-h-0 flex-col bg-background px-6 py-5 max-[1179px]:px-4">
      <RamoLens
        t={t}
        active
        scope={{ kind: "topic", id: ramoTopicAreaId }}
        onOpenNote={noop}
        onOpenTopic={noop}
        onCenter={noop}
        onShowTree={noop}
        frame={{ surface }}
      />
    </div>
  );
}
