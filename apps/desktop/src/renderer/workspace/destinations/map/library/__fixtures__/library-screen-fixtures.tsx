// The whole-library views' screens (F7): fictitious libraries in the shape `relations.library`
// answers (`scripts/fixtures/library-graph.ts` writes them), laid out by the product's own physics
// settled on the main thread, so a capture is the same on every machine.
import type { NotePage } from "@app/domain";

import {
  RelationsLibraryResultSchema,
  type RelationsLibraryResult
} from "../../../../../../shared/ipc-relations-library";
import { createSettledLayout } from "../../../../../components/graph/living/settled-layout";
import type { LivingMode, LivingPinStore } from "../../../../../components/graph/living/types";
import { notePage } from "../../../../../components/note-page/note-page-fixtures";
import type { SearchOmniInput, SearchOmniResult } from "../../../../../../shared/ipc-search";
import { screenTranslator } from "../../../../screen-locale";
import type { ScreenModule } from "../../../../surfaces";
import { AddSourceContext } from "../../../../workspace-bridge";
import { foldText } from "../library-model";
import { createLibraryPinStore } from "../library-pins";
import { createTeachStore } from "../library-teach";
import { LibraryGraphLens } from "../LibraryGraphLens";
import medium from "./library-medium.json";
import tiny from "./library-tiny.json";

export const mediumLibrary = (): RelationsLibraryResult =>
  RelationsLibraryResultSchema.parse(medium);
export const tinyLibrary = (): RelationsLibraryResult => RelationsLibraryResultSchema.parse(tiny);

/**
 * The app's search over a fictitious library, as `search.omni` answers in full mode: the notes whose
 * title holds every word (accents and case aside) with a snippet, the topics whose name does, and
 * the source of the first note found; one note the read did not draw, to show "fora do desenho".
 */
/** A result's arms and score, best first. */
const ranked = (at: number) => ({
  arms: [{ arm: "title_trgm" as const, rank: at + 1 }],
  score: 1 / (at + 1)
});

export function omniOver(read: () => RelationsLibraryResult) {
  return (input: SearchOmniInput): SearchOmniResult => {
    const library = read();
    const words = foldText(input.query).split(" ");
    const holds = (title: string) => words.every((word) => foldText(title).includes(word));
    const notes = library.notes.filter((note) => holds(note.title)).slice(0, 30);
    const topics = library.topics.filter((topic) => holds(topic.title)).slice(0, 4);
    const source = notes.find((note) => note.sourceId !== null);
    return {
      requestId: input.requestId ?? "screens",
      items: [
        ...notes.map((note, at) => ({
          address: `memora://note/${note.id}`,
          kind: "note" as const,
          title: note.title,
          ...ranked(at),
          ...(at % 3 === 0
            ? {
                snippet: `… o que as fontes dizem sobre ${note.title.toLowerCase()} e onde discordam …`
              }
            : {})
        })),
        ...(notes.length > 0
          ? [
              {
                address: "memora://note/00000000-0000-4000-8000-00000000ffff",
                kind: "note" as const,
                title: `${input.query}: rascunho ainda sem conexões`,
                ...ranked(notes.length)
              }
            ]
          : []),
        ...topics.map((topic) => ({
          address: `memora://topic/${topic.id}`,
          kind: "topic" as const,
          title: topic.title,
          ...ranked(40)
        })),
        ...(source
          ? [
              {
                address: `memora://source/${source.sourceId}`,
                kind: "source" as const,
                title: "Caderno de leituras (PDF)",
                ...ranked(45)
              }
            ]
          : [])
      ],
      degraded: [],
      tookMs: 12
    };
  };
}

/** What the fake `window.app` answers: the library and the search, or none (no tree yet). */
export function libraryFixtures(read: () => RelationsLibraryResult): ScreenModule["fixtures"] {
  const settings = { graphWheelZoomSensitivity: 1 };
  return {
    success: {
      "relations.library": read,
      "settings.getApp": settings,
      "search.omni": omniOver(read)
    },
    empty: { "relations.library": () => null, "settings.getApp": settings }
  };
}

/** The first-time strip put away (the captures show the picture), unless a screen shows it. */
function teachShown(shown: boolean) {
  const store = createTeachStore(null);
  if (!shown) store.write(true);
  return store;
}

/** The chosen note's page: its summary and a short text, the relations' states from the library. */
function pageOf(library: RelationsLibraryResult, noteId: string): NotePage {
  const base = notePage();
  const note = library.notes.find((each) => each.id === noteId)!;
  return {
    ...base,
    note: {
      ...base.note,
      id: noteId,
      ideaStatement: `${note.title}: a ideia central em uma frase, como o resumo da nota a diz.`,
      bodyMarkdown:
        "A nota reúne o que as fontes dizem sobre o tema e onde elas discordam.\n\n" +
        "Os trechos citados ficam na página da nota, com as fontes de cada um."
    }
  };
}

const noop = () => undefined;

/** The lens in the Map page's box, the plane or the globe, with a note chosen or none. */
export function renderLibrary(options: {
  surface: string;
  mode: LivingMode;
  read: () => RelationsLibraryResult;
  /** The note chosen at first. */
  chosen?: string;
  /** The notes left in place; none by default. */
  pins?: LivingPinStore;
  /** A query in the panel's search at first. */
  query?: string;
  /** The canvas's first-time strip shown; put away by default. */
  teach?: boolean;
}) {
  const library = options.read();
  return (
    // As tall as the window, the lens bounded inside it; adding a source is offered (the empty state).
    <AddSourceContext.Provider value={noop}>
      <div className="flex h-full min-h-0 flex-col bg-background px-6 py-5 max-[1179px]:px-4">
        <LibraryGraphLens
          t={screenTranslator()}
          active
          mode={options.mode}
          onOpenNote={noop}
          onOpenTopic={noop}
          onCentreNote={noop}
          createLayout={createSettledLayout}
          pinStore={options.pins ?? createLibraryPinStore(null)}
          teachStore={teachShown(options.teach ?? false)}
          readNote={(noteId) => Promise.resolve(pageOf(library, noteId))}
          frame={{
            surface: options.surface,
            ...(options.chosen ? { selected: options.chosen } : {}),
            ...(options.query ? { query: options.query } : {})
          }}
        />
      </div>
    </AddSourceContext.Provider>
  );
}
