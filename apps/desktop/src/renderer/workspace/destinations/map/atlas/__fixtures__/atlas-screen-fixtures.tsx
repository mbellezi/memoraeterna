// The Atlas screens' answers beside the map (F7): a chosen note's relations and a chosen topic's
// page, drawn from the fixture library itself so every row has a place on the map.
import type { ObjectNeighborhood, TopicPage } from "@app/domain";

import { TopicsAtlasSchema, type TopicsAtlas } from "../../../../../../shared/ipc-topics-atlas";
import { screenTranslator } from "../../../../screen-locale";
import type { ScreenModule } from "../../../../surfaces";
import { AtlasLens } from "../AtlasLens";
import library from "./atlas-library.json";

export const atlasLibrary = (): TopicsAtlas => TopicsAtlasSchema.parse(library);

const types = ["supports", "extends", "example_of", "contradicts", "depends_on", "related"];

/** The note the screens choose: one in the middle of the first area's first topic. */
export const chosenNoteId = (atlas: TopicsAtlas) => atlas.notes[40]!.id;
export const chosenTopicId = (atlas: TopicsAtlas) => atlas.topics[1]!.id;

/** Ten relations of a note: four to its own topic, the rest across the map, of every kind. */
export function neighbourhoodOf(atlas: TopicsAtlas, noteId: string): ObjectNeighborhood {
  const focus = atlas.notes.find((note) => note.id === noteId)!;
  const near = atlas.notes.filter((note) => note.topicId === focus.topicId && note.id !== noteId);
  const far = atlas.notes.filter((note) => note.topicId !== focus.topicId);
  const others = [
    ...near.slice(0, 4),
    ...[11, 97, 173, 251, 333, 419].map((at) => far[at % far.length]!)
  ];
  const node = (note: (typeof atlas.notes)[number], depth: 0 | 1) => ({
    id: note.id,
    kind: "note" as const,
    title: note.title,
    ideaStatement: note.title,
    language: "pt-BR",
    depth,
    place: null
  });
  return {
    focus: noteId,
    depth: 1,
    nodes: [node(focus, 0), ...others.map((note) => node(note, 1))],
    edges: others.map((other, at) => {
      const [lo, hi] = [noteId, other.id].sort() as [string, string];
      return {
        id: `00000000-0000-4000-8000-${(0xe0000 + at).toString(16).padStart(12, "0")}`,
        lo,
        hi,
        direction:
          at % 3 === 0 ? "unknown" : (at % 2 === 0) === (lo === noteId) ? "lo_to_hi" : "hi_to_lo",
        type: types[at % types.length]!,
        state: at === 9 ? "suggested" : "applied",
        band: null,
        confidence: "unknown"
      };
    }),
    neighbourTotal: others.length,
    truncated: false
  } as ObjectNeighborhood;
}

/** The parts of a topic's page the Atlas reads: its neighbours, its kinds and its central notes. */
export function pageOf(atlas: TopicsAtlas, topicId: string): TopicPage {
  const topic = atlas.topics.find((item) => item.id === topicId)!;
  const others = atlas.topics.filter((item) => item.areaId !== topic.areaId && item.depth === 2);
  return {
    relatedTopics: [3, 9, 14, 20, 27].map((at, rank) => ({
      id: others[at % others.length]!.id,
      title: others[at % others.length]!.title,
      relationCount: 31 - rank * 6,
      suggestedCount: rank
    })),
    relationStances: {
      supports: 26,
      contrasts: 7,
      extends: 19,
      similar_to: 4,
      depends_on: 9,
      clarifies: 3,
      mentions: 2,
      related: 12
    },
    centralNotes: atlas.notes
      .filter((note) => note.topicId === topicId)
      .slice(0, 5)
      .map((note, rank) => ({ id: note.id, title: note.title, relationCount: 9 - rank }))
  } as unknown as TopicPage;
}

export const atlasFixtures: ScreenModule["fixtures"] = {
  success: { "topics.atlas": atlasLibrary },
  // A library with no tree, or a tree with no note: the read answers null.
  empty: { "topics.atlas": () => null }
};

const noop = () => undefined;

/** The lens in the Map page's box, with a note, a topic or nothing chosen. */
export function renderAtlas(surface: string, chosen: "note" | "topic" | null) {
  const atlas = atlasLibrary();
  return (
    // As tall as the window, the lens bounded inside it.
    <div className="flex h-full min-h-0 flex-col bg-background px-6 py-5 max-[1179px]:px-4">
      <AtlasLens
        t={screenTranslator()}
        active
        onOpenNote={noop}
        onOpenTopic={noop}
        readNeighborhood={(noteId) => Promise.resolve(neighbourhoodOf(atlasLibrary(), noteId))}
        readPage={(topicId) => Promise.resolve(pageOf(atlasLibrary(), topicId))}
        frame={{
          surface,
          ...(chosen === "note"
            ? { selection: { kind: "note" as const, id: chosenNoteId(atlas) } }
            : chosen === "topic"
              ? { selection: { kind: "topic" as const, id: chosenTopicId(atlas) } }
              : {})
        }}
      />
    </div>
  );
}
