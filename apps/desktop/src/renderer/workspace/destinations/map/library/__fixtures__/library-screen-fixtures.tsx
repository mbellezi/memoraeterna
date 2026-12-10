// The whole-library views' screens (F7): fictitious libraries in the shape `relations.library`
// answers (`scripts/fixtures/library-graph.ts` writes them), laid out by the product's own physics
// settled on the main thread, so a capture is the same on every machine.
import { useEffect, useRef, useState } from "react";
import type { NotePage } from "@app/domain";

import {
  RelationsLibraryResultSchema,
  type RelationsLibraryResult
} from "../../../../../../shared/ipc-relations-library";
import { createLivingScene, type LivingProbe } from "../../../../../components/graph/living/scene";
import { createSettledLayout } from "../../../../../components/graph/living/settled-layout";
import type {
  LivingGraphFactory,
  LivingMode,
  LivingPinStore
} from "../../../../../components/graph/living/types";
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
    // No library yet: a query standing in the panel finds nothing.
    empty: {
      "relations.library": () => null,
      "settings.getApp": settings,
      "search.omni": (input: SearchOmniInput): SearchOmniResult => ({
        requestId: input.requestId ?? "screens",
        items: [],
        degraded: [],
        tookMs: 4
      })
    }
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

/** The scene's canvas in the lens, where the person's pointer lands. */
const sceneCanvas = () => document.querySelector<HTMLElement>("[data-library-canvas] canvas");

/**
 * The captures' way onto a real note (`--interact hover=hover:[data-screen-note-hover]`): an
 * invisible target over the most connected note's dot, kept where the scene's probe says the dot is.
 * The pointer moved onto it is handed to the scene's canvas at the same place, as the person's would
 * be, and the target steps aside, so the scene sees the pointer rest on the note and the lens shows
 * its card. A capture hook of the screens only: the product never draws it.
 */
function NoteHoverTarget({ probe }: { probe: () => LivingProbe | null }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [spent, setSpent] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => {
      const scene = probe();
      const canvas = sceneCanvas();
      if (!scene || !canvas) return;
      const dot = scene.screenOf(scene.hub());
      if (!dot) return;
      const box = canvas.getBoundingClientRect();
      const next = { x: Math.round(box.left + dot.x), y: Math.round(box.top + dot.y) };
      setAt((current) =>
        current && current.x === next.x && current.y === next.y ? current : next
      );
    }, 150);
    return () => clearInterval(timer);
  }, [probe]);
  if (!at || spent) return null;
  return (
    <div
      aria-hidden="true"
      data-screen-note-hover=""
      style={{
        position: "fixed",
        left: at.x - 5,
        top: at.y - 5,
        width: 10,
        height: 10,
        opacity: 0,
        zIndex: 60
      }}
      onPointerMove={(event) => {
        setSpent(true);
        sceneCanvas()?.dispatchEvent(
          new PointerEvent("pointermove", {
            clientX: event.clientX,
            clientY: event.clientY,
            pointerId: event.pointerId,
            pointerType: "mouse",
            bubbles: true
          })
        );
      }}
    />
  );
}

/**
 * The captures' way inside the globe (`--interact inside=click:[data-screen-globe-inside]`): an
 * invisible target in the page's corner whose press eases the scene's camera into the ball through
 * its probe (`zoomTo`, a share of the fitted distance), as the wheel would, so the scene reports the
 * eye inside and the lens shows its chip. A capture hook of the screens only: the product never draws it.
 */
function GlobeInsideTarget({ probe }: { probe: () => LivingProbe | null }) {
  return (
    <button
      type="button"
      aria-hidden="true"
      tabIndex={-1}
      data-screen-globe-inside=""
      style={{
        position: "fixed",
        left: 0,
        bottom: 0,
        width: 10,
        height: 10,
        opacity: 0,
        zIndex: 60,
        border: 0,
        padding: 0
      }}
      onClick={() => {
        const scene = probe();
        if (!scene) return;
        scene.nudge();
        // Nearer step by step until the eye is well inside the ball (half its radius from the middle).
        for (const ratio of globeInsideRatios) {
          scene.zoomTo(ratio, 0);
          if (scene.info().inside < 0.5) break;
        }
      }}
    />
  );
}

/** Shares of the fitted distance tried in turn to put the eye inside the ball (`info().inside` below 1). */
const globeInsideRatios = [0.3, 0.2, 0.14, 0.1, 0.07, 0.05, 0.03] as const;

/** The lens's scene, built here so the capture hook can ask its probe where a note is drawn. */
function useProbedScene() {
  const probe = useRef<LivingProbe | null>(null);
  const [factory] = useState((): LivingGraphFactory => (options) => {
    const graph = createLivingScene({
      ...options,
      createLayout: options.createLayout ?? createSettledLayout
    });
    probe.current = graph.probe;
    return graph;
  });
  const [read] = useState(() => () => probe.current);
  return { factory, read };
}

/** The lens in a screen, with the capture's hover target. */
function LibraryScreen(props: Parameters<typeof renderLibrary>[0]) {
  const scene = useProbedScene();
  return (
    <>
      {renderLens(props, scene.factory)}
      <NoteHoverTarget probe={scene.read} />
      {props.mode === "globe" ? <GlobeInsideTarget probe={scene.read} /> : null}
    </>
  );
}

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
  return <LibraryScreen {...options} />;
}

function renderLens(options: Parameters<typeof renderLibrary>[0], createGraph: LivingGraphFactory) {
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
          createGraph={createGraph}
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
