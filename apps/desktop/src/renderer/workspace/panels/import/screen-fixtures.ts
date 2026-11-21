import type { DocumentDivisionCandidate } from "@app/domain";

import type {
  EnrichmentCandidate,
  FileImportProgress,
  FileMetadataExtractionResult,
  FileStructurePreview
} from "../../../../shared/ipc";

/**
 * The data the rebuilt import's screen modules answer from the fake `window.app` (the design's own
 * samples: "Os sertões" for the structure, "O Alienista" for a read). Only screen modules and tests
 * import this file.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const intro =
  "Grandes rios, de fato, que ali nasceram, correm para o sul e para o norte, e os sertões descem em degraus " +
  "para o vale do São Francisco. O clima regula tudo: a terra é feita pelo céu que a castiga. ";
const drought =
  "V. A seca. As secas aparecem num ciclo que os sertanejos sabem de cor; vêm, demoram e vão, deixando a caatinga como um cemitério de árvores. ";

/** The root text: each division's range is a slice of it; the boundary at "V. A seca" is a split. */
export const sertoesMarkdown = [
  "Nota preliminar. ".repeat(20),
  "Preliminares. ".repeat(40),
  "Capítulo II. ".repeat(40),
  "Capítulo III. ".repeat(40),
  "Fig. 3. ".repeat(10),
  intro.repeat(3),
  drought.repeat(3),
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
    intro.length * 3 + drought.length * 3,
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
      offset: starts[5]! + intro.length * 3,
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
      startPage: 590,
      endPage: 612,
      markdownStart: starts[8],
      markdownEnd: starts[9]
    })
  ]
};

/**
 * Frame 3a's blocking problem: "Notas à 2ª edição" starts on p. 590, inside "A luta" (233–597),
 * so its text overlaps the last chapter's; the fix starts it on p. 598.
 */
export const sertoesWithProblem: FileStructurePreview = {
  ...sertoesStructure,
  divisions: sertoesStructure.divisions.map((item) =>
    item.title === "Notas à 2ª edição"
      ? { ...item, markdownStart: starts[8]! - "A luta. ".length * 3 }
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
      publicationDate: "1882"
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
