import type { ObjectLocateResult, ObjectRef, ObjectSummary } from "@app/domain";

import { sourceDetailSchema, type SourceDetail } from "../../../../shared/ipc";
import type { LibraryPart, LibrarySourceProgress } from "../../../../shared/ipc-library";
import { removeDraft, writeDraft } from "../import/composer/draft-store";
import { doneProgress, runningProgress } from "./source-panel-fixtures";

/**
 * The workbench's fixtures (D47, T240; T237's frames 1a-1g and 2a): a book with 7 of its 12
 * planned chapters written (chapter 9 generating notes, chapter 6 waiting as a draft), an empty
 * book, an issue with its articles, and a chapter's own page. Synthetic: a Brazilian reader's
 * library in pt-BR, the English editions in the other languages. The book's note count is its rows'.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const minute = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

export const workbenchBookId = id(401);
export const workbenchEmptyId = id(402);
export const workbenchIssueId = id(403);
export const workbenchBookAddress = `memora://source/${workbenchBookId}`;
export const workbenchEmptyAddress = `memora://source/${workbenchEmptyId}`;
export const workbenchIssueAddress = `memora://source/${workbenchIssueId}`;

type Locale = "pt" | "en";
const pick = (locale: string): Locale => (locale.startsWith("pt") ? "pt" : "en");

const bookCopy = {
  pt: {
    title: "Uma breve história do tempo",
    publisher: "Intrínseca",
    language: "pt-BR",
    chapters: [
      "Nossa imagem do universo",
      "Espaço e tempo",
      "O universo em expansão",
      "O princípio da incerteza",
      "As partículas elementares e as forças da natureza",
      "Buracos negros",
      "Buracos negros não são tão negros",
      "A origem e o destino do universo",
      "A seta do tempo",
      "Buracos de minhoca e viagem no tempo",
      "A unificação da física",
      "Conclusão"
    ],
    summary:
      "Hawking parte da imagem antiga do universo e chega à relatividade geral e à mecânica quântica. " +
      "O livro mostra por que o universo teve um começo e por que os buracos negros emitem radiação.",
    notes: "Nota do capítulo"
  },
  en: {
    title: "A Brief History of Time",
    publisher: "Bantam",
    language: "en",
    chapters: [
      "Our Picture of the Universe",
      "Space and Time",
      "The Expanding Universe",
      "The Uncertainty Principle",
      "Elementary Particles and the Forces of Nature",
      "Black Holes",
      "Black Holes Ain’t So Black",
      "The Origin and Fate of the Universe",
      "The Arrow of Time",
      "Wormholes and Time Travel",
      "The Unification of Physics",
      "Conclusion"
    ],
    summary:
      "Hawking starts from the ancient picture of the universe and arrives at general relativity and quantum mechanics. " +
      "The book shows why the universe had a beginning and why black holes give off radiation.",
    notes: "Chapter note"
  }
} as const;

/** The plan's pages per chapter: [first, last]. */
const chapterPages: Array<[number, number]> = [
  [11, 24],
  [25, 46],
  [47, 64],
  [65, 74],
  [75, 92],
  [93, 116],
  [117, 132],
  [133, 162],
  [163, 174],
  [175, 186],
  [187, 204],
  [205, 212]
];

/** Written chapters: number → [state, notes]. 6, 8, 10, 11 and 12 are planned; 6 holds a draft. */
const written: Array<[number, LibraryPart["processingStatus"], number]> = [
  [1, "succeeded", 9],
  [2, "succeeded", 14],
  [3, "succeeded", 11],
  [4, "succeeded", 0],
  [5, "failed", 0],
  [7, "succeeded", 12],
  [9, "running", 4]
];

export const chapterId = (number: number) => id(410 + number);

/**
 * The ideas of the chapters a page shows (1, 7 and 9), newest first; the others' notes keep a plain
 * label (only the book's Notas tab lists them).
 */
const chapterIdeas: Record<Locale, Record<number, string[]>> = {
  pt: {
    1: [
      "Aristóteles via a Terra redonda pela sombra dela nos eclipses",
      "Uma teoria só é boa se prevê observações futuras",
      "Nenhuma teoria física pode ser provada, só refutada",
      "Ptolomeu precisou de epiciclos para manter a Terra no centro",
      "Copérnico pôs o Sol no centro e simplificou as órbitas",
      "A lei da gravitação de Newton explica as órbitas elípticas"
    ],
    7: [
      "A área do horizonte de eventos nunca diminui",
      "A entropia de um buraco negro mede a área do seu horizonte",
      "Buracos negros emitem radiação por efeito quântico",
      "Um buraco negro pequeno evapora mais depressa que um grande",
      "Pares de partículas virtuais nascem junto ao horizonte",
      "A radiação de Hawking liga a gravidade à termodinâmica"
    ],
    9: [
      "A desordem cresce no mesmo sentido em que o universo se expande",
      "Lembramos o passado porque a entropia cresce para o futuro",
      "A seta psicológica do tempo segue a seta termodinâmica",
      "Num universo em contração a desordem continuaria crescendo"
    ]
  },
  en: {
    1: [
      "Aristotle took the Earth to be round from its shadow in eclipses",
      "A theory is good only if it predicts future observations",
      "No physical theory can be proved, only disproved",
      "Ptolemy needed epicycles to keep the Earth at the centre",
      "Copernicus put the Sun at the centre and simplified the orbits",
      "Newton’s law of gravitation explains elliptical orbits"
    ],
    7: [
      "The area of the event horizon never decreases",
      "A black hole’s entropy measures the area of its horizon",
      "Black holes give off radiation through a quantum effect",
      "A small black hole evaporates faster than a large one",
      "Pairs of virtual particles appear next to the horizon",
      "Hawking radiation ties gravity to thermodynamics"
    ],
    9: [
      "Disorder grows in the same direction as the universe expands",
      "We remember the past because entropy grows toward the future",
      "The psychological arrow of time follows the thermodynamic one",
      "In a contracting universe disorder would still grow"
    ]
  }
};

/** What a chapter's page says it argues: its summary (none while its notes are still running). */
const chapterSummaries: Record<Locale, Record<number, string>> = {
  pt: {
    1:
      "Da Terra redonda de Aristóteles ao universo de Newton, o capítulo mostra que uma teoria vale " +
      "pelo que prevê e só pode ser refutada.",
    7:
      "A área do horizonte de eventos nunca diminui e, seguindo Bekenstein, mede a entropia do buraco negro. " +
      "Daí a conclusão do capítulo: buracos negros emitem radiação e, com o tempo, evaporam."
  },
  en: {
    1:
      "From Aristotle’s round Earth to Newton’s universe, the chapter shows that a theory is worth " +
      "what it predicts and can only be disproved.",
    7:
      "The area of the event horizon never decreases and, following Bekenstein, measures the black hole’s entropy. " +
      "Hence the chapter’s conclusion: black holes give off radiation and, in time, evaporate."
  }
};
/** The first and the last written chapters' pages (a neighbour unavailable at each end). */
export const workbenchFirstAddress = `memora://source/${id(411)}`;
export const workbenchLastAddress = `memora://source/${id(419)}`;
export const workbenchPartId = chapterId(7);
export const workbenchPartAddress = `memora://source/${workbenchPartId}`;

/**
 * A part's `updatedAt` as `library.parts` writes it: Postgres keeps microseconds, so the read says
 * "…06.123417Z", not `toISOString`'s three digits (the order editor must compare to the millisecond).
 */
export const microIso = (at: number) => iso(at).replace(/Z$/u, "417Z");

export function bookParts(
  locale: string,
  now: number = Date.now(),
  /** Chapter 4 was saved as a second "3" (a number typed twice): two parts share one number. */
  sharedNumber = false
): LibraryPart[] {
  const copy = bookCopy[pick(locale)];
  return written.map(([number, status, notes], index) => ({
    id: chapterId(number),
    title: copy.chapters[number - 1]!,
    type: "BookChapter",
    structurePosition: null,
    number: sharedNumber && number === 4 ? "3" : String(number),
    firstPage: String(chapterPages[number - 1]![0]),
    noteCount: notes,
    processingStatus: status,
    createdAt: iso(now - (40 - index) * 24 * 60 * minute),
    updatedAt: microIso(now - (30 - index) * 60 * minute)
  }));
}

const note = (n: number, title: string, sourceItemId: string, at: number) => ({
  id: id(5000 + n),
  title,
  bodyMarkdown: `${title}.`,
  ideaStatement: `${title}.`,
  language: "pt-BR",
  status: "active" as const,
  sourceItemId,
  sourceSpanId: null,
  evidenceChunkId: id(9000 + n),
  generationModel: "local-model",
  generationPromptVersion: "v1",
  humanProtected: false,
  createdAt: iso(at),
  updatedAt: iso(at)
});

/** The book: a container made by hand, with no text of its own, its plan and its notes. */
export function bookDetail(locale: string, now: number = Date.now()): SourceDetail {
  const copy = bookCopy[pick(locale)];
  let n = 0;
  const notes = written.flatMap(([number, , count]) =>
    Array.from({ length: count }, (_, index) => {
      n += 1;
      const idea = chapterIdeas[pick(locale)][number]?.[index];
      const title = idea ?? `${copy.notes} ${number}.${index + 1}`;
      return note(n, title, chapterId(number), now - n * minute);
    })
  );
  return sourceDetailSchema.parse({
    id: workbenchBookId,
    type: "Book",
    title: copy.title,
    subtitle: null,
    sourceUri: null,
    language: copy.language,
    summary: null,
    metadata: {
      descriptor: {
        type: "Book",
        title: copy.title,
        creators: [{ name: "Stephen Hawking", role: "author" }],
        publisher: copy.publisher,
        publicationDate: "2015",
        isbn13: "9788580576450",
        pageCount: 256,
        language: copy.language,
        tableOfContents: copy.chapters.map((title, index) => ({
          number: String(index + 1),
          title,
          pages: { start: String(chapterPages[index]![0]), end: String(chapterPages[index]![1]) }
        }))
      }
    },
    updatedAt: iso(now - 2 * minute),
    history: [
      {
        id: id(499),
        title: copy.title,
        createdAt: iso(now - 40 * 24 * 60 * minute),
        isCurrent: true
      }
    ],
    breadcrumbs: [{ id: workbenchBookId, title: copy.title }],
    assets: [],
    documents: [],
    summaries: [],
    atomicNotes: notes,
    relations: []
  });
}

/** A part's page: chapter `number` of the book (7 by default), with its own notes and pages. */
export function chapterDetail(locale: string, now: number = Date.now(), number = 7): SourceDetail {
  const copy = bookCopy[pick(locale)];
  const title = copy.chapters[number - 1]!;
  const book = bookDetail(locale, now);
  const partId = chapterId(number);
  const [start, end] = chapterPages[number - 1]!;
  return sourceDetailSchema.parse({
    ...book,
    id: partId,
    type: "BookChapter",
    title,
    parentSourceItemId: workbenchBookId,
    breadcrumbs: [
      { id: workbenchBookId, title: copy.title },
      { id: partId, title }
    ],
    metadata: {
      descriptor: {
        type: "BookChapter",
        title,
        parentSourceItemId: workbenchBookId,
        creators: [{ name: "Stephen Hawking", role: "author" }],
        chapterNumber: String(number),
        pages: { start: String(start), ...(end ? { end: String(end) } : {}) },
        language: copy.language
      }
    },
    summary: chapterSummaries[pick(locale)][number] ?? null,
    history: [{ id: id(498), title, createdAt: iso(now - 20 * 24 * 60 * minute), isCurrent: true }],
    atomicNotes: book.atomicNotes.filter((each) => each.sourceItemId === partId)
  });
}

/** A new book with no part and no plan (frame 1b). */
export function emptyBookDetail(locale: string, now: number = Date.now()): SourceDetail {
  const title = pick(locale) === "pt" ? "Raízes do Brasil" : "Roots of Brazil";
  return sourceDetailSchema.parse({
    ...bookDetail(locale, now),
    id: workbenchEmptyId,
    title,
    metadata: {
      descriptor: {
        type: "Book",
        title,
        creators: [{ name: "Sérgio Buarque de Holanda", role: "author" }],
        publisher: "Companhia das Letras",
        publicationDate: "2016",
        language: pick(locale) === "pt" ? "pt-BR" : "en"
      }
    },
    breadcrumbs: [{ id: workbenchEmptyId, title }],
    atomicNotes: []
  });
}

const issueCopy = {
  pt: {
    title: "Quatro Cinco Um, nº 88",
    publication: "Quatro Cinco Um",
    articles: [
      ["A crítica e o algoritmo", 6, 11],
      ["O romance depois da internet", 12, 19],
      ["Machado em tradução", 20, 27],
      ["Cartografias da memória", 28, 35],
      ["O ensaio como forma de pensar", 36, 43],
      ["Poesia e arquivo", 44, 49]
    ] as Array<[string, number, number]>,
    summary:
      "A edição discute como a crítica literária muda quando a leitura passa por algoritmos, e o que a tradução de Machado revela sobre o romance brasileiro."
  },
  en: {
    title: "Quatro Cinco Um, no. 88",
    publication: "Quatro Cinco Um",
    articles: [
      ["Criticism and the Algorithm", 6, 11],
      ["The Novel after the Internet", 12, 19],
      ["Machado in Translation", 20, 27],
      ["Cartographies of Memory", 28, 35],
      ["The Essay as a Way of Thinking", 36, 43],
      ["Poetry and the Archive", 44, 49]
    ] as Array<[string, number, number]>,
    summary:
      "The issue asks how literary criticism changes when reading passes through algorithms, and what translating Machado shows about the Brazilian novel."
  }
} as const;

/** Written articles: plan index → [state, notes]. */
const writtenArticles: Array<[number, LibraryPart["processingStatus"], number]> = [
  [1, "succeeded", 2],
  [2, "succeeded", 1],
  [4, "succeeded", 0]
];

export function issueParts(locale: string, now: number = Date.now()): LibraryPart[] {
  const copy = issueCopy[pick(locale)];
  return writtenArticles.map(([index, status, notes], at) => ({
    id: id(460 + index),
    title: copy.articles[index]![0],
    type: "StandaloneArticle",
    structurePosition: null,
    number: null,
    firstPage: String(copy.articles[index]![1]),
    noteCount: notes,
    processingStatus: status,
    createdAt: iso(now - (10 - at) * 24 * 60 * minute),
    updatedAt: microIso(now - (9 - at) * 60 * minute)
  }));
}

/** The issue's notes, as ideas (each note is one idea of an article). */
const issueIdeas = {
  pt: [
    "A recomendação por algoritmo muda o que a crítica escolhe ler",
    "O romance contemporâneo escreve para a leitura em fragmentos",
    "Traduzir Machado é traduzir a ironia do narrador"
  ],
  en: [
    "Algorithmic recommendation changes what criticism chooses to read",
    "The contemporary novel is written for reading in fragments",
    "Translating Machado means translating the narrator’s irony"
  ]
} as const;

/** An issue imported with its own text (its PDF): a summary to roll up, and it is stale. */
export function issueDetail(locale: string, now: number = Date.now()): SourceDetail {
  const copy = issueCopy[pick(locale)];
  let n = 100;
  const ideas = issueIdeas[pick(locale)];
  const notes = writtenArticles.flatMap(([index, , count]) =>
    Array.from({ length: count }, () => {
      n += 1;
      return note(n, ideas[(n - 101) % ideas.length]!, id(460 + index), now - n * minute);
    })
  );
  return sourceDetailSchema.parse({
    id: workbenchIssueId,
    type: "PeriodicalIssue",
    title: copy.title,
    subtitle: null,
    sourceUri: null,
    language: pick(locale) === "pt" ? "pt-BR" : "en",
    summary: copy.summary,
    metadata: {
      summaryStale: true,
      descriptor: {
        type: "PeriodicalIssue",
        title: copy.title,
        publicationTitle: copy.publication,
        issue: "88",
        publicationDate: "2026-10",
        language: pick(locale) === "pt" ? "pt-BR" : "en",
        tableOfContents: copy.articles.map(([title, start, end]) => ({
          title,
          pages: { start: String(start), end: String(end) }
        }))
      }
    },
    updatedAt: iso(now - 3 * minute),
    history: [
      {
        id: id(497),
        title: copy.title,
        createdAt: iso(now - 12 * 24 * 60 * minute),
        isCurrent: true
      }
    ],
    breadcrumbs: [{ id: workbenchIssueId, title: copy.title }],
    assets: [],
    documents: [
      {
        id: id(496),
        title: copy.title,
        canonicalMarkdown: `# ${copy.title}\n\n${copy.summary}\n`,
        language: pick(locale) === "pt" ? "pt-BR" : "en",
        chunks: [],
        assets: []
      }
    ],
    summaries: [],
    atomicNotes: notes,
    relations: []
  });
}

/** The draft of chapter 6, kept yesterday evening (the slot "Continuar" names, D1). */
export function chapterSixDraft(locale: string, now: number = Date.now()) {
  const copy = bookCopy[pick(locale)];
  const yesterday = new Date(now - 24 * 60 * minute);
  yesterday.setHours(22, 14, 0, 0);
  return {
    kind: "BookChapter" as const,
    title: copy.chapters[5]!,
    titleEdited: false,
    text:
      pick(locale) === "pt"
        ? "O termo buraco negro é de origem muito recente."
        : "The term black hole is of very recent origin.",
    fields: { chapterNumber: "6", parentSourceItemId: workbenchBookId },
    savedAt: yesterday.toISOString()
  };
}

/** The strip of a source whose run is done, with as many notes as its rows say. */
function doneWith(notes: number): NonNullable<LibrarySourceProgress> {
  const done = doneProgress();
  return {
    ...done,
    steps: {
      ...done.steps,
      notes: { state: "done", soFar: notes, estimate: notes },
      placed: { state: "done", count: notes },
      relations: { state: "done", count: 0 }
    },
    sections: []
  };
}

/** The strip of a part whose run is still writing notes: `notes` so far of about ten. */
function writingWith(notes: number): NonNullable<LibrarySourceProgress> {
  const running = runningProgress();
  return {
    ...running,
    steps: {
      ...running.steps,
      read: { state: "done", pages: 12 },
      chunks: { state: "done", indexed: 64 },
      notes: { state: "running", soFar: notes, estimate: 10 },
      placed: { state: "running", count: notes }
    },
    sections: []
  };
}

const locatePath: ObjectRef[] = [
  { kind: "topic", id: id(480), title: "" },
  { kind: "topic", id: id(481), title: "Física" },
  { kind: "topic", id: id(482), title: "Cosmologia" }
];

function located(address: string): ObjectLocateResult {
  const sourceId = address.replace(/^memora:\/\/source\//u, "").split("#")[0] ?? "";
  const own: ObjectRef = { kind: "source", id: sourceId, title: "" };
  return {
    object: own,
    primaryPath: [...locatePath, own],
    alsoIn: [],
    citedBy: [],
    counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 0, children: 0 }
  };
}

const summaryOf = (address: string, title: string): ObjectSummary => ({
  address,
  kind: "source",
  title,
  status: "current",
  preview: "",
  updatedAt: iso(Date.now())
});

export interface WorkbenchFixtureOptions {
  locale: string;
  /** What `library.parts` answers: the parts, or a failure, or a read that never ends. */
  parts?: "ready" | "error" | "pending";
  /** What `ingestion.editSource` answers, call by call ("ok", or the refusal's message). */
  edits?: string[];
  progress?: () => LibrarySourceProgress;
  /** The book is the empty one (frame 1b): no part, no plan. */
  emptyBook?: boolean;
  /** Two of the book's chapters share the number 3 (the order editor opens on them). */
  sharedNumber?: boolean;
  /** No source answers (a gone source). */
  gone?: boolean;
  /**
   * The book's chapter 6 waits as yesterday's draft: written into window storage when the parts are
   * read (the composer keeps it there), so each screen state starts from its own drafts.
   */
  draft?: boolean;
  /**
   * Chapters a paste just saved (T242 W1): the book's parts read answers them too, as main does after
   * the save (just made, notes still to come), so the count, the tab and the bar include them.
   */
  alsoWritten?: readonly number[];
}

/** Chapters just made by a paste: their plan titles, no notes yet, waiting to run. */
function justMade(locale: string, numbers: readonly number[], now: number): LibraryPart[] {
  const copy = bookCopy[pick(locale)];
  return numbers.map((number) => ({
    id: chapterId(number),
    title: copy.chapters[number - 1]!,
    type: "BookChapter",
    structurePosition: null,
    number: String(number),
    firstPage: String(chapterPages[number - 1]![0]),
    noteCount: 0,
    processingStatus: "pending",
    createdAt: iso(now - minute),
    updatedAt: microIso(now - minute)
  }));
}

/**
 * What a fake `window.app` answers for the workbench screens: the book, its chapters, the empty
 * book and the issue by id, the parts of each container 100 at a time (one page here).
 */
export function workbenchFixtures(options: WorkbenchFixtureOptions) {
  const { locale } = options;
  const details = () => {
    const now = Date.now();
    if (options.gone) return new Map<string, SourceDetail>();
    return new Map<string, SourceDetail>([
      [
        workbenchBookId,
        options.emptyBook
          ? { ...emptyBookDetail(locale, now), id: workbenchBookId }
          : bookDetail(locale, now)
      ],
      [workbenchPartId, chapterDetail(locale, now)],
      [chapterId(1), chapterDetail(locale, now, 1)],
      [chapterId(9), chapterDetail(locale, now, 9)],
      [workbenchEmptyId, emptyBookDetail(locale, now)],
      [workbenchIssueId, issueDetail(locale, now)]
    ]);
  };
  const edits = [...(options.edits ?? [])];
  return {
    "knowledge.getSourceDetail": (sourceId: string) => details().get(sourceId) ?? null,
    "library.sourceProgress": ({ sourceId }: { sourceId: string }) => {
      if (options.progress) return options.progress();
      const detail = details().get(sourceId);
      if (!detail) return null;
      // A container made by hand (no text of its own) has never run: the read answers with no run
      // (strip "none"), not null; its notes are its parts'.
      const container = ["Book", "AcademicPaper", "PeriodicalIssue"].includes(detail.type);
      // Chapter 9 is still writing its notes: its page says so, as its row on the book's list does.
      if (sourceId === chapterId(9)) return writingWith(detail.atomicNotes.length);
      if (detail.atomicNotes.length === 0 || (container && detail.documents.length === 0))
        return { ...doneWith(0), run: null };
      return doneWith(detail.atomicNotes.length);
    },
    "library.parts": ({ parentId }: { parentId: string }) => {
      if (parentId === workbenchBookId) {
        removeDraft(workbenchBookId);
        if (options.draft) writeDraft(chapterSixDraft(locale), workbenchBookId);
      }
      if (options.parts === "error") throw new Error("parts_unavailable");
      if (options.parts === "pending") return new Promise(() => undefined);
      return {
        parts:
          parentId === workbenchBookId
            ? options.emptyBook
              ? []
              : [
                  ...bookParts(locale, Date.now(), options.sharedNumber === true),
                  ...justMade(locale, options.alsoWritten ?? [], Date.now())
                ]
            : parentId === workbenchIssueId
              ? issueParts(locale)
              : []
      };
    },
    "ingestion.editSource": ({ sourceItemId }: { sourceItemId: string }) => {
      const next = edits.shift() ?? "ok";
      if (next !== "ok") throw new Error(next);
      return { sourceItemId, documentId: null, contentChanged: false };
    },
    "ingestion.process": () => ({ batchId: id(470), queued: [] }),
    "library.rows": () => ({ rows: [], total: 48 }),
    "budget.estimateImport": () => ({ billing: "local" }),
    "viewHistory.record": () => undefined,
    "knowledge.listSourceRelations": () => ({ relations: [], hasMore: false, total: 0 }),
    "objects.get": ({ address }: { address: string }) => summaryOf(address, ""),
    "objects.resolveMany": ({ addresses }: { addresses: string[] }) => ({
      items: Object.fromEntries(addresses.map((address) => [address, summaryOf(address, "")])),
      missing: []
    }),
    "objects.locate": ({ address }: { address: string }) => located(address)
  };
}

export { runningProgress };
