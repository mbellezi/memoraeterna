import type { DocumentDivisionCandidate, ImportEstimate } from "@app/domain";

import type {
  EnrichmentCandidate,
  FileImportProgress,
  FileMetadataExtractionResult,
  FileStructurePreview,
  StructureReadingDescription,
  StructureReadingResult
} from "../../../../shared/ipc";

/**
 * The data the rebuilt import's screen modules answer from the fake `window.app` (the design's own
 * samples: "Os sertões" for the structure, "O Alienista" for a read). Only screen modules and tests
 * import this file.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Chapters IV and V of the sample, each in its own sentences (the excerpt never repeats itself). */
const fourth = [
  "Grandes rios, de fato, que ali nasceram, correm para o sul e para o norte, e os sertões descem em degraus ",
  "para o vale do São Francisco. O clima regula tudo: a terra é feita pelo céu que a castiga. ",
  "Ao norte, a terra se ergue em chapadas largas, cortadas por rios que secam metade do ano. ",
  "Quem atravessa a região aprende cedo a ler o céu antes de seguir caminho. "
].join("");
const fifth = [
  "V. A seca. As secas aparecem num ciclo que os sertanejos sabem de cor; vêm, demoram e vão, ",
  "deixando a caatinga como um cemitério de árvores. ",
  "Quando a chuva volta, tudo renasce em poucos dias, e o sertão parece outro. "
].join("");

/** The root text: each division's range is a slice of it; the boundary at "V. A seca" is a split. */
export const sertoesMarkdown = [
  "Nota preliminar. ".repeat(20),
  "Preliminares. ".repeat(40),
  "Capítulo II. ".repeat(40),
  "Capítulo III. ".repeat(40),
  "Fig. 3. ".repeat(10),
  fourth,
  fifth,
  "O homem. ".repeat(40),
  "A luta. ".repeat(40),
  "Notas à 2ª edição. ".repeat(20)
].join("");

function ranges(): number[] {
  const lengths = [
    "Nota preliminar. ".length * 20,
    "Preliminares. ".length * 40,
    "Capítulo II. ".length * 40,
    "Capítulo III. ".length * 40,
    "Fig. 3. ".length * 10,
    fourth.length + fifth.length,
    "O homem. ".length * 40,
    "A luta. ".length * 40,
    "Notas à 2ª edição. ".length * 20
  ];
  const starts = [0];
  for (const length of lengths) starts.push(starts.at(-1)! + length);
  return starts;
}

const starts = ranges();
const division = (
  n: number,
  partial: Partial<DocumentDivisionCandidate> & Pick<DocumentDivisionCandidate, "title" | "kind">
): DocumentDivisionCandidate => ({
  id: id(100 + n),
  parentId: null,
  level: 0,
  position: n,
  startSelector: {},
  endSelector: {},
  confidence: 0.92,
  evidence: [{ kind: "heading", source: "detector", score: 0.92, metadata: {} }],
  reviewStatus: "proposed",
  isProcessable: true,
  metadata: {},
  ...partial
});

const terra = id(150);
const homem = id(151);
const luta = id(152);

/**
 * "Os sertões" in the detector's shape (structure-detection.ts): each part carries the range that
 * spans its chapters and is not processable, the chapters are; a figure skipped, a low-confidence
 * pair with a boundary inside it.
 */
export const sertoesStructure: FileStructurePreview = {
  rootMarkdown: sertoesMarkdown,
  boundaries: [
    {
      offset: starts[5]! + fourth.length,
      label: "V. A seca",
      kind: "heading",
      page: 79
    }
  ],
  divisions: [
    division(0, {
      title: "Nota preliminar",
      kind: "frontmatter",
      startPage: 7,
      endPage: 10,
      markdownStart: starts[0],
      markdownEnd: starts[1]
    }),
    division(1, {
      id: terra,
      title: "A terra",
      kind: "part",
      startPage: 11,
      endPage: 96,
      markdownStart: starts[1],
      markdownEnd: starts[6],
      isProcessable: false
    }),
    division(2, {
      title: "Preliminares",
      kind: "chapter",
      parentId: terra,
      level: 1,
      startPage: 11,
      endPage: 24,
      markdownStart: starts[1],
      markdownEnd: starts[2]
    }),
    division(3, {
      title: "Capítulo II",
      kind: "chapter",
      parentId: terra,
      level: 1,
      startPage: 25,
      endPage: 42,
      markdownStart: starts[2],
      markdownEnd: starts[3]
    }),
    division(4, {
      title: "Capítulo III",
      kind: "chapter",
      parentId: terra,
      level: 1,
      startPage: 43,
      endPage: 60,
      markdownStart: starts[3],
      markdownEnd: starts[4]
    }),
    division(5, {
      title: "Fig. 3 — Esboço geológico do sertão",
      kind: "unknown",
      parentId: terra,
      level: 1,
      startPage: 58,
      endPage: 58,
      markdownStart: starts[4],
      markdownEnd: starts[5],
      reviewStatus: "rejected",
      isProcessable: false
    }),
    division(6, {
      title: "Capítulos IV e V",
      kind: "chapter",
      parentId: terra,
      level: 1,
      confidence: 0.38,
      startPage: 61,
      endPage: 96,
      markdownStart: starts[5],
      markdownEnd: starts[6]
    }),
    division(7, {
      id: homem,
      title: "O homem",
      kind: "part",
      startPage: 97,
      endPage: 232,
      markdownStart: starts[6],
      markdownEnd: starts[7],
      isProcessable: false
    }),
    division(10, {
      title: "O sertanejo",
      kind: "chapter",
      parentId: homem,
      level: 1,
      startPage: 97,
      endPage: 160,
      markdownStart: starts[6],
      markdownEnd: starts[6]! + "O homem. ".length * 20
    }),
    division(11, {
      title: "Antônio Conselheiro",
      kind: "chapter",
      parentId: homem,
      level: 1,
      startPage: 161,
      endPage: 232,
      markdownStart: starts[6]! + "O homem. ".length * 20,
      markdownEnd: starts[7]
    }),
    division(8, {
      id: luta,
      title: "A luta",
      kind: "part",
      startPage: 233,
      endPage: 597,
      markdownStart: starts[7],
      markdownEnd: starts[8],
      isProcessable: false
    }),
    division(12, {
      title: "Canudos",
      kind: "chapter",
      parentId: luta,
      level: 1,
      startPage: 233,
      endPage: 410,
      markdownStart: starts[7],
      markdownEnd: starts[7]! + "A luta. ".length * 20
    }),
    division(13, {
      title: "A última expedição",
      kind: "chapter",
      parentId: luta,
      level: 1,
      startPage: 411,
      endPage: 597,
      markdownStart: starts[7]! + "A luta. ".length * 20,
      markdownEnd: starts[8]
    }),
    division(9, {
      title: "Notas à 2ª edição",
      kind: "backmatter",
      startPage: 598,
      endPage: 612,
      markdownStart: starts[8],
      markdownEnd: starts[9]
    })
  ]
};

/**
 * Frame 3a's blocking problem: "Notas à 2ª edição" starts on p. 590, inside "A luta" (233–597),
 * so its text overlaps the last chapter's; the fix starts it on p. 598 (where the clean sample has
 * it).
 */
export const sertoesWithProblem: FileStructurePreview = {
  ...sertoesStructure,
  divisions: sertoesStructure.divisions.map((item) =>
    item.title === "Notas à 2ª edição"
      ? { ...item, startPage: 590, markdownStart: starts[8]! - "A luta. ".length * 3 }
      : item
  )
};

/** A division whose parent is not in the list (a merge gone wrong): "Mover para o nível principal". */
export const sertoesMissingParent: FileStructurePreview = {
  ...sertoesStructure,
  divisions: sertoesStructure.divisions.map((item) =>
    item.title === "Notas à 2ª edição" ? { ...item, parentId: id(999), level: 1 } : item
  )
};

/** The owner's reader of the AI reading's samples (Codex Luna, on the ChatGPT subscription). */
export const readerModel = "gpt-5.6-luna";

/**
 * What the AI reads of "Os sertões" (F7, the structure reading): the same document, its divisions
 * with ids of their own, each marked as the model's proposal, and the pair the detector left whole
 * split at "V. A seca" (where the boundary is); the figure caption stays out. Eleven chapters
 * against the automatic ten, all ten of whose starts it shares.
 */
export function sertoesAiReading(
  structure: FileStructurePreview = sertoesStructure
): Extract<StructureReadingResult, { ok: true }> {
  const fresh = new Map(structure.divisions.map((item, index) => [item.id, id(400 + index)]));
  const marked = (item: DocumentDivisionCandidate): DocumentDivisionCandidate => ({
    ...item,
    id: fresh.get(item.id) ?? item.id,
    parentId: item.parentId === null ? null : (fresh.get(item.parentId) ?? item.parentId),
    confidence: 0.8,
    evidence: [{ kind: "ai-proposal", source: readerModel, score: 0.8, metadata: {} }],
    metadata: { derivedFrom: "ai-proposal" }
  });
  const divisions: DocumentDivisionCandidate[] = [];
  for (const item of structure.divisions) {
    if (item.title !== "Capítulos IV e V") {
      divisions.push(marked(item));
      continue;
    }
    const split = starts[5]! + fourth.length;
    divisions.push(
      { ...marked(item), title: "Capítulo IV", endPage: 78, markdownEnd: split },
      {
        ...marked(item),
        id: id(499),
        title: "Capítulo V — A seca",
        startPage: 79,
        markdownStart: split
      }
    );
  }
  return {
    ok: true,
    divisions: divisions.map((item, position) => ({ ...item, position })),
    boundaries: [],
    warnings: [],
    note: "O sumário do PDF separa os capítulos IV e V; a legenda da figura não é uma divisão.",
    noteLanguage: "pt-BR",
    confidence: "medium",
    rejectedLines: 2,
    demotedLines: 0,
    rejectedTitles: ["Índice das gravuras", "Mapa do sertão da Bahia"],
    demotedTitles: [],
    usage: { model: readerModel, inputTokens: 5800, outputTokens: 900, costUsd: null, seconds: 14 }
  };
}

/**
 * A reading that differs at four points: it leaves "Nota preliminar" out, names the first chapter
 * otherwise, splits the pair at "V. A seca" and joins the two chapters of "O homem".
 */
export function sertoesAiReadingSeveral(): Extract<StructureReadingResult, { ok: true }> {
  const base = sertoesAiReading();
  const conselheiro = base.divisions.find((item) => item.title === "Antônio Conselheiro")!;
  const divisions = base.divisions
    .filter((item) => item.title !== "Nota preliminar" && item.title !== "Antônio Conselheiro")
    .map((item) =>
      item.title === "Preliminares"
        ? { ...item, title: "Capítulo I — Preliminares" }
        : item.title === "O sertanejo"
          ? {
              ...item,
              title: "O sertanejo e o Conselheiro",
              endPage: conselheiro.endPage,
              markdownEnd: conselheiro.markdownEnd
            }
          : item
    );
  return {
    ...base,
    divisions: divisions.map((item, position) => ({ ...item, position })),
    note: "Sem título para a nota preliminar; os dois capítulos de O homem formam um só no sumário.",
    rejectedLines: 0,
    rejectedTitles: [],
    demotedLines: 1,
    demotedTitles: ["Fig. 3 — Esboço geológico do sertão"]
  };
}

/**
 * A reading that differs from the automatic one at one point of one kind, for the review's tags
 * and its sentence: "merge" joins the two chapters of "O homem"; "retitle" names the first chapter
 * otherwise; "otherStart" starts "Capítulo III" a few lines later (p. 44); "skip" skips "Nota
 * preliminar"; "parts" keeps every chapter but puts the two of "O homem" under "A terra".
 */
export function sertoesAiReadingOf(
  kind: "merge" | "retitle" | "otherStart" | "skip" | "parts" | "partsSplit" | "skipOverlap"
): Extract<StructureReadingResult, { ok: true }> {
  const base = sertoesAiReading();
  // The automatic reading's divisions, each the AI's own: the pair is not split here.
  const fresh = new Map(
    sertoesStructure.divisions.map((item, index) => [item.id, id(400 + index)])
  );
  const marked = (item: DocumentDivisionCandidate): DocumentDivisionCandidate => ({
    ...item,
    id: fresh.get(item.id) ?? item.id,
    parentId: item.parentId === null ? null : (fresh.get(item.parentId) ?? item.parentId),
    confidence: 0.8,
    evidence: [{ kind: "ai-proposal", source: readerModel, score: 0.8, metadata: {} }],
    metadata: { derivedFrom: "ai-proposal" }
  });
  // "partsSplit" starts from the reading that splits "Capítulos IV e V".
  let divisions = kind === "partsSplit" ? base.divisions : sertoesStructure.divisions.map(marked);
  const named = (title: string) => divisions.find((item) => item.title === title)!;
  if (kind === "merge") {
    const conselheiro = named("Antônio Conselheiro");
    divisions = divisions
      .filter((item) => item !== conselheiro)
      .map((item) =>
        item.title === "O sertanejo"
          ? {
              ...item,
              title: "O sertanejo e o Conselheiro",
              endPage: conselheiro.endPage,
              markdownEnd: conselheiro.markdownEnd
            }
          : item
      );
  } else if (kind === "retitle")
    divisions = divisions.map((item) =>
      item.title === "Preliminares" ? { ...item, title: "Capítulo I — Preliminares" } : item
    );
  else if (kind === "otherStart")
    divisions = divisions.map((item) =>
      item.title === "Capítulo III"
        ? { ...item, startPage: 44, markdownStart: (item.markdownStart ?? 0) + 40 }
        : item
    );
  else if (kind === "skip")
    divisions = divisions.map((item) =>
      item.title === "Nota preliminar"
        ? { ...item, isProcessable: false, reviewStatus: "rejected" as const }
        : item
    );
  // "skipOverlap": the note skipped and "Preliminares" started inside its text, so including the
  // note again in the AI's tab makes two divisions hold the same text: the editor's own problem.
  else if (kind === "skipOverlap")
    divisions = divisions.map((item) =>
      item.title === "Nota preliminar"
        ? { ...item, isProcessable: false, reviewStatus: "rejected" as const }
        : item.title === "Preliminares"
          ? { ...item, startPage: 10, markdownStart: starts[1]! - 60 }
          : item
    );
  else {
    const terra = named("A terra").id;
    const homem = named("O homem").id;
    divisions = divisions
      .filter((item) => item.id !== homem)
      .map((item) => (item.parentId === homem ? { ...item, parentId: terra } : item));
  }
  return {
    ...base,
    divisions: divisions.map((item, position) => ({ ...item, position })),
    note: {
      merge: "O sumário traz O sertanejo e Antônio Conselheiro como um só capítulo.",
      retitle: "O sumário chama o primeiro capítulo de Capítulo I — Preliminares.",
      otherStart: "O capítulo III começa depois da epígrafe, na p. 44.",
      skip: "A nota preliminar é do editor, não do livro: fica de fora.",
      parts:
        "Os capítulos de O homem continuam a descrição da terra; o sumário não os separa em outra parte.",
      partsSplit:
        "O sumário separa os capítulos IV e V, e os capítulos de O homem continuam a descrição da terra.",
      skipOverlap:
        "A nota preliminar é do editor; as Preliminares começam com a epígrafe, ainda na p. 10."
    }[kind],
    rejectedLines: 0,
    rejectedTitles: []
  };
}

/** The AI read exactly what the detector read: the same units, starts and titles. */
export function sertoesSameReading(): Extract<StructureReadingResult, { ok: true }> {
  return {
    ...sertoesAiReading(),
    divisions: sertoesStructure.divisions,
    note: "",
    rejectedLines: 0,
    rejectedTitles: []
  };
}

/**
 * A draft kept from the AI's reading ("Continuar depois" on its tab) and opened again: the stored
 * structure's divisions carry the AI's evidence.
 */
export const sertoesKeptAiReading: FileStructurePreview = {
  ...sertoesStructure,
  divisions: sertoesAiReading().divisions
};

/** What `describeStructureReading` answers when a reading can be asked, by how the route bills. */
export function readingDescription(
  billing: "subscription" | "per_token" | "per_token_unknown" | "local"
): StructureReadingDescription {
  return {
    available: true,
    reader: {
      model:
        billing === "local" ? "qwen3-8b-mlx" : billing === "subscription" ? readerModel : "gpt-4.1",
      profileName: null,
      runsOn: billing === "local" ? "this_computer" : "provider",
      providerName:
        billing === "local" ? null : billing === "subscription" ? "ChatGPT / Codex" : "OpenAI",
      ownRoute: billing !== "subscription"
    },
    evidence: { lines: 214, characters: 9100, navigation: "pdf-outline", followingChars: 60 },
    tokens: { inputAtMost: 9400, outputAtMost: 3000 },
    cost:
      billing === "local"
        ? { billing: "local" }
        : billing === "subscription"
          ? { billing: "subscription" }
          : { billing: "per_token", usdAtMost: 0.0342, known: billing === "per_token" }
  };
}

/** "O Alienista" read: what `extractFileMetadata` answers for the design's book. */
export const alienistaFile: FileMetadataExtractionResult = {
  fileToken: id(301),
  fileName: "o-alienista.pdf",
  mimeType: "application/pdf",
  draft: {
    sourceType: "Book",
    warnings: [],
    values: {
      title: "O Alienista",
      creators: [{ name: "Machado de Assis", role: "author" }],
      language: "pt-BR",
      publicationDate: "1882",
      pageCount: 96
    },
    provenance: {
      title: { source: "extracted" },
      creators: { source: "extracted" }
    }
  },
  preview: {
    text:
      "Capítulo I — De como Itaguaí ganhou uma casa de orates\n\nAs crônicas da vila de Itaguaí dizem que em tempos remotos vivera ali " +
      "um certo médico, o Dr. Simão Bacamarte, filho da nobreza da terra e o maior dos médicos do Brasil, de Portugal e das Espanhas.",
    truncated: true
  }
};

const minutesAgo = (now: number, minutes: number) => new Date(now - minutes * 60_000).toISOString();

/**
 * What `budget.estimateImport` answers for the screens that draw the cost line (EST), by the variant
 * the module is captured in: the subscription route the owner uses when no variant names another;
 * "metered" and its siblings "meteredNoReview" and "meteredSearchable" (a priced model, the price
 * known; the modules differ in the review option and the mode), "meteredEstimated" (the price is a
 * guess), "meteredUnderCent" (an amount that rounds below a cent), "local", "none" (no writing model), "estimateLoading" (the read never lands) and
 * "estimateError" (it fails). The sample price is a round number, not a table's.
 */
export function estimateFixture(variant: string | null) {
  return (input: { chunkCount: number }): ImportEstimate | Promise<ImportEstimate> => {
    switch (variant) {
      case "meteredUnderCent":
        return { billing: "per_token", usd: 0.004, known: true, priceTableVersion: "screens" };
      case "metered":
      case "meteredNoReview":
      case "meteredSearchable":
      case "meteredEstimated":
        return {
          billing: "per_token",
          usd: Math.round(input.chunkCount * 0.011 * 100) / 100,
          known: variant !== "meteredEstimated",
          priceTableVersion: "screens"
        };
      case "local":
        return { billing: "local" };
      case "none":
        return { billing: "none" };
      case "estimateLoading":
        return new Promise<ImportEstimate>(() => undefined);
      case "estimateError":
        throw new Error("fake window.app: budget.estimateImport fails");
      default:
        return { billing: "subscription" };
    }
  };
}

/**
 * "Adicionadas hoje e ontem" (frame 1b): what `library.rows` answers, newest first, timed from the
 * capture's own clock so "agora", the hours and "ontem" read as the frame does.
 */
export function recentLibraryRows() {
  const now = Date.now();
  const today = new Date(now);
  const yesterdayNoon = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - 1,
    12
  ).toISOString();
  const row = (
    n: number,
    title: string,
    type: string,
    addedAt: string,
    status: string,
    noteCount: number
  ) => ({
    id: id(500 + n),
    title,
    type,
    authors: [],
    addedAt,
    updatedAt: addedAt,
    status,
    reason: null,
    noteCount,
    place: null,
    hasCover: false
  });
  return {
    rows: [
      row(1, "O Alienista", "Book", minutesAgo(now, 1), "processing", 3),
      row(2, "A memória como reconstrução", "PersonalNote", minutesAgo(now, 35), "ready", 19),
      row(3, "O elogio da leitura lenta", "WebArticle", minutesAgo(now, 66), "ready", 6),
      row(4, "Memórias póstumas de Brás Cubas", "Book", yesterdayNoon, "ready", 21)
    ],
    total: 4
  };
}

/** The live progress of the import still generating notes ("gerando notas · 3 de 13"). */
export const recentProgress = {
  run: {
    status: "running",
    stage: "atomic_notes",
    startedAt: new Date(0).toISOString(),
    completedAt: null,
    failedStage: null
  },
  needsYou: null,
  paused: false,
  steps: {
    read: { state: "done", pages: 96 },
    chunks: { state: "done", indexed: 40 },
    notes: { state: "running", soFar: 3, estimate: 13 }
  }
};

/** A read at page 41 of 96 (frame 2a). */
export const readingProgress: FileImportProgress = {
  requestId: id(401),
  stage: "processing_pages",
  progress: 0.43,
  completedPages: 41,
  totalPages: 96
};

/** One catalogue record for the ISBN of "Memórias póstumas de Brás Cubas" (frames 4a and 4b). */
export const brasCubasRecord: EnrichmentCandidate = {
  id: "OL7353617M",
  provider: "open-library",
  title: "Memórias póstumas de Brás Cubas",
  creators: [{ name: "Machado de Assis", role: "author" }],
  year: 1881,
  edition: "Penguin-Companhia",
  coverUrl: "https://covers.openlibrary.org/b/isbn/9788582850350-M.jpg",
  values: {
    title: "Memórias póstumas de Brás Cubas",
    creators: [{ name: "Machado de Assis", role: "author" }],
    publisher: "Penguin-Companhia",
    publicationDate: "2014",
    isbn13: "9788582850350",
    language: "pt-BR",
    pageCount: 288
  },
  provenance: {}
};

/** The same ISBN's record at the other provider, without a cover (frame 4a's second row). */
export const brasCubasGoogle: EnrichmentCandidate = {
  id: "gb-8582850350",
  provider: "google-books",
  title: brasCubasRecord.title,
  creators: brasCubasRecord.creators,
  year: 2014,
  edition: "Penguin-Companhia",
  values: { ...brasCubasRecord.values },
  provenance: {}
};

/** Another edition of the same work (frame 4a's "outras edições"). */
export const brasCubasOther: EnrichmentCandidate = {
  ...brasCubasRecord,
  id: "OL24229110M",
  provider: "google-books",
  year: 1997,
  edition: "Ática",
  values: {
    ...brasCubasRecord.values,
    publisher: "Ática",
    publicationDate: "1997",
    isbn13: "9788508045388",
    pageCount: 208
  }
};

/** A third edition, with no ISBN in its record. */
export const brasCubasAntofagica: EnrichmentCandidate = {
  ...brasCubasRecord,
  id: "OL31800212M",
  year: 2019,
  edition: "Antofágica",
  values: {
    ...brasCubasRecord.values,
    publisher: "Antofágica",
    publicationDate: "2019",
    isbn13: undefined,
    pageCount: 320
  }
};

/**
 * The cover `knowledge.getAssetDataUrl` answers for the applied record: a drawn stand-in (the
 * capture loads nothing from the network), the proportions of a paperback.
 */
export const coverDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(
  [
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300" viewBox="0 0 200 300">',
    '<rect width="200" height="300" fill="#e8e1d3"/>',
    '<rect x="16" y="16" width="168" height="268" fill="none" stroke="#7a2e2e" stroke-width="2"/>',
    '<text x="100" y="120" font-family="Georgia" font-size="18" text-anchor="middle" fill="#3b2a20">Memórias</text>',
    '<text x="100" y="146" font-family="Georgia" font-size="18" text-anchor="middle" fill="#3b2a20">póstumas de</text>',
    '<text x="100" y="172" font-family="Georgia" font-size="18" text-anchor="middle" fill="#3b2a20">Brás Cubas</text>',
    '<text x="100" y="240" font-family="Georgia" font-size="12" text-anchor="middle" fill="#7a2e2e">MACHADO DE ASSIS</text>',
    "</svg>"
  ].join("")
)}`;

/** A personal note's text (frames 5b-5d). */
export const lectureNote = [
  "# Aula 7 — Memória de trabalho e atenção",
  "Prof.ª Helena Duarte · Psicologia Cognitiva II · 12 de novembro",
  "",
  "A memória de trabalho é o sistema que mantém e manipula, por alguns segundos, a informação de que precisamos " +
    "para pensar. Diferente da memória de curto prazo, ela não só guarda: trabalha sobre o que guarda.",
  "",
  "## O modelo de Baddeley e Hitch (1974)",
  "- **Alça fonológica**: mantém sons e palavras por repetição subvocal.",
  "- **Esboço visuoespacial**: imagens, posições e trajetos.",
  "- **Executivo central**: dirige a atenção e decide o que entra.",
  "- **Retentor episódico** (2000): junta as partes num episódio."
].join("\n");
