import type { ObjectLocateResult, ObjectRef, ObjectSummary } from "@app/domain";

import { sourceDetailSchema, type SourceDetail } from "../../../../shared/ipc";
import type { LibrarySourceProgress } from "../../../../shared/ipc-library";
import type { QuestionView } from "../../../../shared/ipc-questions";

/**
 * One synthetic source for the Source panel's tests and its screen module: an article that is
 * being turned into notes, with five sections, seven notes (the newest not placed yet), two note
 * connections and a text with pages. The values that depend on the clock (when the run started,
 * when the newest note arrived) are worked out from `now`, so "agora mesmo" is true whenever the
 * fixture is read.
 */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const sourceFixtureAddress = `memora://source/${uuid(1)}`;
export const sourceFixtureTitle = "Complete streets: lessons from two Andean cities";

const minute = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

const paragraphs = [
  "Both cities redesigned avenues to share the street between pedestrians, bicycles and buses.",
  "In Bogotá the protected lanes were built first; in Medellín the crossings came before the lanes.",
  "Traffic did not worsen after the car lanes were reduced, and the effect held over three years.",
  "Continuous sidewalks at the corners slowed the cars more than any sign did."
];
const sectionTitles = ["Introduction", "Bogotá", "Medellín", "Results"];
const markdown = `# ${sourceFixtureTitle}\n\n${paragraphs
  .map((paragraph, index) => `## ${sectionTitles[index]}\n\n${paragraph}`)
  .join("\n\n")}\n`;
const chunkIds = paragraphs.map((_, index) => uuid(10 + index));
const spanIds = paragraphs.map((_, index) => uuid(20 + index));

/** The notes, newest first; `age` is how long before `now` each arrived. */
const noteSpecs = [
  ["Protected bike lanes attract more women cyclists", 20_000, 3],
  ["A bus-only lane did not worsen traffic in three years", 2.5 * minute, 2],
  ["Tree cover lowers the pavement temperature by up to 8 °C", 3 * minute, 2],
  ["Crossings every 120 metres raise the use of local shops", 3.5 * minute, 1],
  ["Continuous sidewalks slow the cars at the corners", 4 * minute, 1],
  ["Fewer car lanes did not increase congestion", 4.4 * minute, 0],
  ["Short blocks lengthen the routes people walk", 4.8 * minute, 0]
] as const;

export const noteIds = noteSpecs.map((_, index) => uuid(31 + index));

/**
 * A division of the article: the two oldest notes were made from it, as a paper imported in
 * divisions keeps its notes (the journeys' E6 paper: 1 root, 17 divisions, 85 notes). Their
 * passages are in the division's own text, which the source's read does not carry.
 */
export const sourcePart = { id: uuid(5), title: "Appendix: street counts" } as const;
const partNotes = new Set([5, 6]);
const partChunkIds = [uuid(15), uuid(16)];

const topic = (n: number, title: string): ObjectRef => ({ kind: "topic", id: uuid(n), title });
const urbanPath = [topic(100, ""), topic(101, "Urban planning"), topic(102, "Active mobility")];
const transitPath = [...urbanPath, topic(103, "Public transport")];
/** Where the Ebbinghaus paper of the passage screens rests: its own subject, not the article's. */
const memoryPath = [topic(100, ""), topic(104, "Psychology"), topic(105, "Memory")];

/** The primary path of each note's place; the newest one has none yet. */
const notePaths = new Map<string, ObjectRef[]>([
  [noteIds[0] as string, []],
  [noteIds[1] as string, transitPath],
  [noteIds[2] as string, urbanPath],
  [noteIds[3] as string, urbanPath],
  [noteIds[4] as string, urbanPath],
  [noteIds[5] as string, urbanPath],
  [noteIds[6] as string, urbanPath]
]);

export function sourceFixture(now: number = Date.now()): SourceDetail {
  const started = now - 5 * minute;
  return sourceDetailSchema.parse({
    id: uuid(1),
    type: "AcademicPaper",
    title: sourceFixtureTitle,
    subtitle: null,
    sourceUri: "https://example.org/complete-streets",
    language: "en",
    summary: null,
    metadata: {
      descriptor: {
        type: "AcademicPaper",
        title: sourceFixtureTitle,
        creators: [{ name: "R. Andrade" }, { name: "L. Quispe" }],
        year: 2023,
        venue: "Journal of Urban Studies",
        volume: "12",
        pageCount: 24,
        language: "en",
        tags: ["streets", "mobility"]
      }
    },
    updatedAt: iso(now),
    history: [{ id: uuid(2), title: sourceFixtureTitle, createdAt: iso(started), isCurrent: true }],
    breadcrumbs: [{ id: uuid(1), title: sourceFixtureTitle }],
    assets: [
      {
        id: uuid(61),
        originalFileName: "complete-streets.pdf",
        mimeType: "application/pdf",
        role: "original"
      }
    ],
    documents: [
      {
        id: uuid(2),
        title: sourceFixtureTitle,
        canonicalMarkdown: markdown,
        language: "en",
        chunks: paragraphs.map((content, index) => {
          const start = markdown.indexOf(content);
          return {
            id: chunkIds[index],
            content,
            chunkIndex: index,
            sourceSpanId: spanIds[index],
            startOffset: start,
            endOffset: start + content.length,
            page: index >= 2 ? 7 + index : null
          };
        }),
        assets: []
      }
    ],
    summaries: [],
    atomicNotes: noteSpecs.map(([title, age], index) => ({
      id: noteIds[index],
      title,
      bodyMarkdown: `${title}.`,
      ideaStatement: `${title}.`,
      language: "en",
      status: "active",
      sourceItemId: partNotes.has(index) ? sourcePart.id : uuid(1),
      sourceSpanId: partNotes.has(index) ? null : spanIds[index % spanIds.length],
      evidenceChunkId: partNotes.has(index)
        ? partChunkIds[index - 5]
        : chunkIds[index % chunkIds.length],
      generationModel: "local-model",
      generationPromptVersion: "v1",
      humanProtected: false,
      createdAt: iso(now - age),
      updatedAt: iso(now - age)
    })),
    relations: [
      {
        id: uuid(41),
        sourceAtomicNoteId: noteIds[5],
        targetAtomicNoteId: noteIds[1],
        sourceTitle: noteSpecs[5][0],
        targetTitle: noteSpecs[1][0],
        sourceStatus: "active",
        targetStatus: "active",
        direction: "lo_to_hi",
        relationType: "supports",
        band: "apply",
        calibration: "frozen",
        state: "applied",
        finalScore: 0.9,
        explanation: "Both report that taking lanes from cars did not raise congestion."
      },
      {
        id: uuid(42),
        sourceAtomicNoteId: noteIds[4],
        targetAtomicNoteId: noteIds[3],
        sourceTitle: noteSpecs[4][0],
        targetTitle: noteSpecs[3][0],
        sourceStatus: "active",
        targetStatus: "active",
        direction: "symmetric",
        relationType: "related",
        band: "suggest",
        calibration: "provisional",
        state: "suggested",
        finalScore: 0.7,
        explanation: "Both describe what changes at the corner."
      }
    ]
  });
}

/** The strip's values while the run is writing notes: the design's 7 of about 18, 6 placed. */
export function runningProgress(now: number = Date.now()): NonNullable<LibrarySourceProgress> {
  return {
    run: {
      status: "running",
      stage: "atomicNotes",
      startedAt: iso(now - 5 * minute),
      completedAt: null,
      failedStage: null
    },
    needsYou: null,
    paused: false,
    steps: {
      read: { state: "done", pages: 24 },
      chunks: { state: "done", indexed: 142 },
      notes: { state: "running", soFar: 7, estimate: 18 },
      placed: { state: "running", count: 6 },
      summary: { state: "running" },
      relations: { state: "pending", count: 0 }
    },
    sections: [
      { title: "Introduction", share: 0.1667, notes: 1, state: "done" },
      { title: "Bogotá", share: 0.2333, notes: 3, state: "done" },
      { title: "Medellín", share: 0.2667, notes: 3, state: "reading" },
      { title: "Results", share: 0.2, notes: 0, state: "pending" },
      { title: "Conclusion", share: 0.1333, notes: 0, state: "pending" }
    ]
  };
}

/** A finished run: every step done, the ruler complete. */
export function doneProgress(now: number = Date.now()): NonNullable<LibrarySourceProgress> {
  const running = runningProgress(now);
  return {
    ...running,
    run: {
      ...(running.run as NonNullable<typeof running.run>),
      status: "succeeded",
      completedAt: iso(now - minute)
    },
    steps: {
      read: { state: "done", pages: 24 },
      chunks: { state: "done", indexed: 142 },
      notes: { state: "done", soFar: 18, estimate: 18 },
      placed: { state: "done", count: 18 },
      summary: { state: "done" },
      // The fixture's two relations, one applied and one suggested, as the Conexões tab lists them.
      relations: { state: "done", count: 1, suggested: 1 }
    },
    sections: running.sections.map((section) => ({ ...section, state: "done" as const }))
  };
}

/**
 * A converted paper as the journeys' E6 import stores it (gate U2 read it raw): sections under
 * `##`, a pipe table, a converter's `<!-- image -->` markers and `doi:` lines. The cited passage
 * is the long Results passage, far enough down that a landing has to scroll to it.
 */
const paperIntro = [
  "The forgetting curve describes how quickly a list of nonsense syllables is lost after it was " +
    "learned once. The original study measured it on a single subject over thirty-one days, " +
    "with the method of savings.",
  "Replications have been rare, because the procedure is long and tiring. This one keeps the " +
    "original intervals and the original material as closely as the record allows, and adds a " +
    "few hours of sleep between two of them.",
  "One participant learned and relearned seventy lists of thirteen syllables each, under controlled conditions, at a fixed time of the day."
];
const paperResults = [
  "Savings fell quickly in the first hour and slowly after the first day. The original " +
    "experiment dates from 1880 and the replication was done more than a century later, yet " +
    "the two curves share many characteristics: a steep fall, a plateau and a small rise after " +
    "one night of sleep.",
  "Table 1. Average number of repetitions until once correct.",
  [
    "|          |   n | Learning |   SD | Relearning |   SD |",
    "|----------|-----|----------|------|------------|------|",
    "| 20 min   |  10 |    30.77 | 2.90 |      16.26 | 2.27 |",
    "| 1 hour   |  10 |    30.64 | 2.28 |      19.22 | 1.56 |",
    "| 9 hours  |   9 |    31.07 | 2.08 |      22.48 | 2.67 |",
    "| 1 day    |  10 |    31.22 | 2.34 |      21.33 | 2.11 |",
    "| 6 days   |  10 |    31.21 | 3.19 |      25.97 | 3.37 |",
    "| 31 days  |  10 |    29.44 | 2.26 |      28.23 | 3.48 |"
  ].join("\n"),
  "doi:10.0000/example.t001",
  "<!-- image -->",
  "Table 2. Time spent learning and relearning each list, with the savings it gave."
];
const paperMarkdown = [
  "# Replication of the forgetting curve",
  "## Introduction",
  ...paperIntro,
  "## Method",
  "Each list was read aloud at the pace of a metronome until it could be recited once without error. The same list was relearned after one of seven intervals.",
  "<!-- image -->",
  "## Results",
  ...paperResults,
  "## Discussion",
  "The curve replicates. The rise after a night of sleep is the one feature the original did not report, and it is the one most worth a second look."
].join("\n\n");
const paperPassage = paperResults.join("\n\n");
export const paperChunkId = uuid(17);
export const paperAddress = `${sourceFixtureAddress}#passage=${paperChunkId}`;
/**
 * A passage the text cannot place (its span has no offsets): the landing opens the passage list
 * on it. It opens a section with its heading, as most of the E6 paper's passages do, and the
 * passage after it holds only a converter's image marker.
 */
export const paperListedChunkId = uuid(71);
export const paperListedAddress = `${sourceFixtureAddress}#passage=${paperListedChunkId}`;
const paperMethod = [
  "## Method",
  "Each list was read aloud at the pace of a metronome until it could be recited once without error."
].join("\n\n");

/** The source of `sourceFixture`, finished, with the converted paper as its text. */
export function paperFixture(now: number = Date.now()): SourceDetail {
  const base = sourceFixture(now);
  const start = paperMarkdown.indexOf(paperPassage);
  const document = base.documents[0]!;
  return {
    ...base,
    title: "Replication and Analysis of Ebbinghaus' Forgetting Curve",
    documents: [
      {
        ...document,
        canonicalMarkdown: paperMarkdown,
        chunks: [
          {
            id: uuid(18),
            content: paperIntro.join("\n\n"),
            chunkIndex: 0,
            sourceSpanId: null,
            startOffset: paperMarkdown.indexOf(paperIntro[0]!),
            endOffset: paperMarkdown.indexOf(paperIntro[0]!) + paperIntro.join("\n\n").length,
            page: null
          },
          {
            id: paperListedChunkId,
            content: paperMethod,
            chunkIndex: 4,
            sourceSpanId: null,
            startOffset: null,
            endOffset: null,
            page: null
          },
          {
            id: uuid(72),
            content: "<!-- image -->",
            chunkIndex: 5,
            sourceSpanId: null,
            startOffset: null,
            endOffset: null,
            page: null
          },
          {
            id: paperChunkId,
            content: paperPassage,
            chunkIndex: 11,
            sourceSpanId: null,
            startOffset: start,
            endOffset: start + paperPassage.length,
            page: null
          }
        ]
      }
    ]
  };
}

/** The Question whose second citation lands on the paper's Results passage (`#passage`). */
export const paperQuestionAddress = `memora://question/${uuid(90)}`;

export function paperQuestionFixture(): QuestionView {
  const cite = (ordinal: number, chunk: string) => ({
    ordinal,
    address: sourceFixtureAddress,
    anchor: { passage: chunk },
    unavailable: false,
    stale: false
  });
  return {
    id: uuid(90),
    text: "How does what we remember fade as time passes after learning something new?",
    language: "en",
    scope: { kind: "library" },
    privacy: "allow_remote",
    mode: "text",
    createdAt: "2026-11-20T20:12:00.000Z",
    updatedAt: "2026-11-20T20:13:00.000Z",
    status: "complete",
    answers: [
      {
        version: 1,
        status: "complete",
        model: { provider: "openai", model: "gpt", lane: "remote" },
        completedAt: "2026-11-20T20:13:00.000Z",
        stale: false,
        paragraphs: [
          {
            markdown:
              "Most of a list is lost in the first hour [e1], then slowly [e2], as the method says [e3].",
            citations: [cite(1, uuid(18)), cite(2, paperChunkId), cite(3, paperListedChunkId)]
          }
        ]
      }
    ]
  };
}

const summaryOf = (address: string, empty: boolean): ObjectSummary => ({
  address,
  kind: "source",
  title: empty ? "" : address.endsWith(sourcePart.id) ? sourcePart.title : sourceFixtureTitle,
  status: "current",
  preview: empty ? "" : (paragraphs[0] ?? ""),
  updatedAt: iso(Date.now())
});

function located(
  address: string,
  empty: boolean,
  sourcePath: readonly ObjectRef[]
): ObjectLocateResult {
  const noteId = [...notePaths.keys()].find((id) => address.endsWith(id));
  const own: ObjectRef = noteId
    ? { kind: "note", id: noteId, title: "" }
    : { kind: "source", id: uuid(1), title: sourceFixtureTitle };
  const path = noteId ? (notePaths.get(noteId) ?? []) : empty ? [] : sourcePath;
  return {
    object: own,
    primaryPath: path.length === 0 ? [] : [...path, own],
    alsoIn: [],
    citedBy: [],
    counts: {
      alsoIn: 0,
      citedBy: 0,
      notes: noteIds.length,
      passages: paragraphs.length,
      children: 0
    }
  };
}

/** What a fake `window.app` answers for the Source panel (success or empty). */
export function sourcePanelFixtures(
  empty: boolean,
  progress: () => LibrarySourceProgress = runningProgress,
  detail: () => SourceDetail = sourceFixture
) {
  // The paper of the passage screens is a psychology paper: the ribbon shows its own place.
  const sourcePath = detail === paperFixture ? memoryPath : urbanPath;
  return {
    "knowledge.getSourceDetail": () => (empty ? null : detail()),
    "library.sourceProgress": () => (empty ? null : progress()),
    "library.rows": () => ({ rows: [], total: 48 }),
    "budget.estimateImport": () => ({ billing: "local" }),
    "viewHistory.record": () => undefined,
    "knowledge.listSourceRelations": () => ({ relations: [], hasMore: false, total: 0 }),
    "objects.get": ({ address }: { address: string }) => summaryOf(address, empty),
    "objects.resolveMany": ({ addresses }: { addresses: string[] }) => ({
      items: Object.fromEntries(addresses.map((address) => [address, summaryOf(address, empty)])),
      missing: []
    }),
    "objects.locate": ({ address }: { address: string }) => located(address, empty, sourcePath),
    "questions.get": () => (empty ? null : paperQuestionFixture())
  };
}

/**
 * A long text read in many small sections (a book chapter cut at every heading): the ruler merges
 * the runs of sections that would draw under 6 px into "+N seções".
 */
export function manySectionsProgress(now: number = Date.now()): NonNullable<LibrarySourceProgress> {
  const base = runningProgress(now);
  const small = Array.from({ length: 34 }, (_, index) => ({
    title: `Subseção ${index + 1}`,
    share: 0.012,
    notes: index < 6 ? 1 : 0,
    state: (index < 8 ? "done" : index === 8 ? "reading" : "pending") as
      "done" | "reading" | "pending"
  }));
  return {
    ...base,
    sections: [
      { title: "Introdução", share: 0.2, notes: 2, state: "done" },
      ...small,
      { title: "Discussão", share: 0.2, notes: 0, state: "pending" },
      { title: "Conclusão", share: 0.192, notes: 0, state: "pending" }
    ]
  };
}

/** The same source with a connection of each state a row names: applied, suggested and kept. */
export function relationStatesFixture(now: number = Date.now()): SourceDetail {
  const base = sourceFixture(now);
  const [applied, suggested] = base.relations;
  return {
    ...base,
    relations: [
      applied!,
      suggested!,
      {
        ...applied!,
        id: uuid(43),
        sourceAtomicNoteId: noteIds[2] as string,
        targetAtomicNoteId: noteIds[0] as string,
        sourceTitle: noteSpecs[2][0],
        targetTitle: noteSpecs[0][0],
        relationType: "extends",
        state: "kept",
        explanation: "You kept this one: shade and safe lanes both raise the use of the street."
      }
    ]
  };
}
