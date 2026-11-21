import type { SweepGeometry, SweepGroup, SweepItem } from "../label-board";

/**
 * The design record's round-3 dial fixtures (`docs/design/f6-mockups/gen-relations.mjs:32-125`,
 * `mapFrame`): the 11- and 40-neighbour sets around "A medida de savings…", their kinds, bands and
 * suggestions, and the frame the record drew them in (1440 × 900: sheet 104-984, figure 128-960,
 * the dial centred at 544, 540 between the standfirst and the "Como ler" line). The LabelBoard's
 * sweep tests and the primitives screen place these labels; the record's statistics are the
 * reference (11: 0 cuts, widths 186-224, leaders ≤ 129 px; 40: all named, the shortest cut keeps 4
 * words, leaders ≤ 133 px).
 */
export type Band = "alta" | "média" | "baixa";
export type FixtureKind = "sup" | "ext" | "exa" | "dep" | "rel" | "con";

export interface FixtureNeighbour {
  kind: FixtureKind;
  title: string;
  band: Band;
  path: readonly string[];
  suggested: boolean;
}

const MEM = "Memória e aprendizagem";
const MOD = "Modelos da curva do esquecimento";
const PROC = "Procedimentos experimentais de memória";

export const round3Centre = {
  title: "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem",
  path: [MEM, MOD, "Medida de savings"]
} as const;

const n = (
  kind: FixtureKind,
  title: string,
  band: Band,
  path: readonly string[],
  suggested = false
): FixtureNeighbour => ({ kind, title, band, path, suggested });

export const round3Neighbours11: readonly FixtureNeighbour[] = [
  n("sup", "Ebbinghaus reaprendeu listas de sílabas sem sentido", "alta", [
    MEM,
    MOD,
    "Replicações de Ebbinghaus"
  ]),
  n("sup", "A economia na reaprendizagem cai rápido nas primeiras horas", "alta", [
    MEM,
    MOD,
    "Ajustes exponenciais e de potência"
  ]),
  n("sup", "Replicação de Murre e Dros confirma a curva de 1885", "média", [
    MEM,
    MOD,
    "Replicações de Ebbinghaus"
  ]),
  n(
    "sup",
    "Reaprender é mais rápido mesmo sem lembrança consciente",
    "baixa",
    [MEM, "Linguagem e memória"],
    true
  ),
  n("ext", "Curvas de potência ajustam melhor que exponenciais", "média", [
    MEM,
    MOD,
    "Ajustes exponenciais e de potência"
  ]),
  n("ext", "Espaçar revisões aproveita a economia residual", "média", [MEM, "Repetição espaçada"]),
  n(
    "exa",
    "Dados FAIR permitem reanalisar as curvas de 1885",
    "baixa",
    ["Ciência aberta", "Princípios FAIR para dados"],
    true
  ),
  n("dep", "Sílabas sem sentido controlam o conhecimento prévio", "alta", [
    MEM,
    PROC,
    "Sílabas sem sentido"
  ]),
  n("dep", "Critério de domínio: duas repetições sem erro", "baixa", [
    MEM,
    PROC,
    "Sílabas sem sentido"
  ]),
  n("rel", "Em “A Cartomante”, Camilo volta a crer no que esquecera", "média", [
    "Literatura brasileira",
    "Machado de Assis",
    "A Cartomante"
  ]),
  n(
    "con",
    "Savings superestima a retenção em listas curtas",
    "média",
    [MEM, MOD, "Medida de savings"],
    true
  )
];

const group = (kind: FixtureKind, rows: readonly (readonly [string, Band, boolean?])[]) =>
  rows.map(([title, band, suggested]) => n(kind, title, band, [MEM], suggested ?? false));

export const round3Neighbours40: readonly FixtureNeighbour[] = [
  ...group("sup", [
    ["Ebbinghaus reaprendeu listas de sílabas sem sentido", "alta"],
    ["A economia na reaprendizagem cai rápido nas primeiras horas", "alta"],
    ["Replicação de Murre e Dros confirma a curva de 1885", "média"],
    ["Nelson mediu savings em itens que ninguém lembrava", "alta"],
    ["A medida independe do material aprendido", "média"],
    ["Replicações online reproduzem a economia de 1885", "alta"],
    ["Listas longas geram mais economia por item", "média"],
    ["Savings aparece até 30 dias depois da lista", "média"],
    ["Savings é robusto em línguas sem relação com o alemão", "média"],
    ["Savings cresce com o número de repetições iniciais", "média"],
    ["Reaprender é mais rápido mesmo sem lembrança consciente", "baixa", true],
    ["Pacientes amnésicos ainda mostram economia ao reaprender", "baixa"],
    ["A economia aparece também em tarefas motoras", "baixa", true]
  ]),
  ...group("ext", [
    ["Medidas indiretas detectam memória que a recordação não vê", "alta"],
    ["Curvas de potência ajustam melhor que exponenciais", "média"],
    ["Espaçar revisões aproveita a economia residual", "média"],
    ["Reaprender fortalece o traço mais que estudar de novo", "média"],
    ["Savings orienta o intervalo da próxima revisão", "média"],
    ["A lei de Jost decorre da economia desigual", "baixa"],
    ["A economia prevê o esquecimento de longo prazo", "baixa"]
  ]),
  ...group("exa", [
    ["Reaprender a tocar uma peça depois de anos", "média"],
    ["Voltar a falar a língua da infância", "média"],
    ["Reaprender o caminho de casa após uma mudança", "baixa"],
    ["Dados FAIR permitem reanalisar as curvas de 1885", "baixa", true]
  ]),
  ...group("dep", [
    ["Sílabas sem sentido controlam o conhecimento prévio", "alta"],
    ["Critério de domínio: duas repetições sem erro", "média"],
    ["Listas equivalentes em dificuldade", "média"],
    ["Controle da ordem de apresentação", "baixa"],
    ["Medir o tempo de cada sessão", "baixa"]
  ]),
  ...group("rel", [
    ["Em “A Cartomante”, Camilo volta a crer no que esquecera", "média"],
    ["Linguagem e memória em falantes de herança", "média"],
    ["Repetição espaçada no ensino de música", "média"],
    ["Fermentação lática como saber transmitido de novo", "baixa"],
    ["Hábitos de estudo de estudantes de medicina", "baixa"],
    ["Memória coletiva e reaprendizagem de tradições", "baixa"],
    ["O Alienista e a memória da vila de Itaguaí", "baixa"],
    ["O esquecimento em Borges e a memória total de Funes", "baixa"]
  ]),
  ...group("con", [
    ["Reconhecimento mede outra coisa que a economia", "média"],
    ["Savings superestima a retenção em listas curtas", "média", true],
    ["A curva de 1885 não vale para material com sentido", "baixa", true]
  ])
];

/** Sector order, clockwise from 12 o'clock (design §5.1). */
export const round3KindOrder: readonly FixtureKind[] = ["sup", "ext", "exa", "dep", "rel", "con"];

const bandIndex: Readonly<Record<Band, number>> = { alta: 0, média: 1, baixa: 2 };

/** The record's ring radii (full ≤12, dense 13-40). */
export const round3Rings = {
  full: { alta: 128, média: 164, baixa: 200 },
  dense: { alta: 112, média: 144, baixa: 176 }
} as const;

/** The record's frame for the dial at 1440 (gen-relations.mjs `mapFrame` and `DIAL`). */
export function round3Geometry(dense: boolean): SweepGeometry {
  return {
    cx: 544,
    cy: 540,
    top: 261,
    bottom: 818,
    left: 128,
    right: 960,
    labelRadius: dense ? 210 : 230,
    corridor: 64,
    maxWidth: dense ? 244 : 224
  };
}

/** The record's kind headers (round 4: "esta nota depende de 5", every other "apoiam esta nota · 4"). */
const headerWords: Readonly<Record<FixtureKind, readonly [string, string]>> = {
  sup: ["apoia esta nota", "apoiam esta nota"],
  ext: ["estende esta nota", "estendem esta nota"],
  exa: ["é exemplo desta nota", "são exemplos desta nota"],
  dep: ["esta nota depende de", "esta nota depende de"],
  rel: ["relacionada", "relacionadas"],
  con: ["contradiz esta nota", "contradizem esta nota"]
};

function headerOf(kind: FixtureKind, count: number): string {
  const [one, many] = headerWords[kind];
  return kind === "dep" ? `${one} ${count}` : `${count === 1 ? one : many} · ${count}`;
}

/** The leaf topic of a neighbour, or the other branch's area; nothing when it shares the centre's topic. */
function metaOf(item: FixtureNeighbour): string {
  const same = item.path.join("›") === round3Centre.path.join("›");
  const cross = item.path[0] !== round3Centre.path[0];
  const place = same ? null : cross ? `↗ ${item.path[0]}` : `em ${item.path.at(-1)}`;
  return [item.suggested ? "sugerida" : null, place].filter(Boolean).join(" · ");
}

/** The id of a fixture neighbour: its kind and its index in the set. */
export const fixtureId = (item: FixtureNeighbour, index: number) =>
  `${item.kind}-${String(index).padStart(2, "0")}`;

/**
 * The sweep's groups for a fixture: sorted by kind, band, then title (pt-BR collation), the first
 * neighbour selected at ≤12 and none at 13-40 (design §5.1, `gen-relations.mjs:803`).
 */
export function round3Groups(
  list: readonly FixtureNeighbour[],
  words: {
    header?: (kind: FixtureKind, count: number) => string;
    meta?: (item: FixtureNeighbour) => string;
    title?: (item: FixtureNeighbour) => string;
  } = {}
): SweepGroup[] {
  const header = words.header ?? headerOf;
  const meta = words.meta ?? metaOf;
  const title = words.title ?? ((item: FixtureNeighbour) => item.title);
  const dense = list.length > 12;
  const rings = dense ? round3Rings.dense : round3Rings.full;
  const indexed = list.map((item, index) => ({ item, id: fixtureId(item, index) }));
  const groups: SweepGroup[] = [];
  let first = true;
  for (const kind of round3KindOrder) {
    const members = indexed
      .filter(({ item }) => item.kind === kind)
      .sort(
        (a, b) =>
          bandIndex[a.item.band] - bandIndex[b.item.band] ||
          a.item.title.localeCompare(b.item.title, "pt-BR")
      );
    if (members.length === 0) continue;
    const items: SweepItem[] = members.map(({ item, id }) => {
      const metaText = dense ? "" : meta(item);
      const sweepItem: SweepItem = {
        id,
        title: title(item),
        ring: rings[item.band],
        strength: bandIndex[item.band],
        selected: !dense && first
      };
      first = false;
      return metaText ? { ...sweepItem, meta: metaText } : sweepItem;
    });
    groups.push({ id: kind, header: header(kind, members.length), items });
  }
  return groups;
}

/** The fixture's titles and places in English, for the `en` captures (T201's fixtures do the same). */
export const round3TitlesEn: Readonly<Record<string, string>> = {
  [round3Centre.title]: "The savings measure estimates how much earlier learning eases relearning",
  "Ebbinghaus reaprendeu listas de sílabas sem sentido":
    "Ebbinghaus relearned lists of nonsense syllables",
  "A economia na reaprendizagem cai rápido nas primeiras horas":
    "Relearning savings drop fast in the first hours",
  "Replicação de Murre e Dros confirma a curva de 1885":
    "Murre and Dros's replication confirms the 1885 curve",
  "Nelson mediu savings em itens que ninguém lembrava":
    "Nelson measured savings on items nobody remembered",
  "A medida independe do material aprendido": "The measure does not depend on the learned material",
  "Replicações online reproduzem a economia de 1885":
    "Online replications reproduce the 1885 savings",
  "Listas longas geram mais economia por item": "Long lists yield more savings per item",
  "Savings aparece até 30 dias depois da lista": "Savings shows up to 30 days after the list",
  "Savings é robusto em línguas sem relação com o alemão":
    "Savings is robust in languages unrelated to German",
  "Savings cresce com o número de repetições iniciais":
    "Savings grows with the number of initial repetitions",
  "Reaprender é mais rápido mesmo sem lembrança consciente":
    "Relearning is faster even without conscious recall",
  "Pacientes amnésicos ainda mostram economia ao reaprender":
    "Amnesic patients still show savings when relearning",
  "A economia aparece também em tarefas motoras": "Savings also appears in motor tasks",
  "Medidas indiretas detectam memória que a recordação não vê":
    "Indirect measures detect memory that recall does not see",
  "Curvas de potência ajustam melhor que exponenciais": "Power curves fit better than exponentials",
  "Espaçar revisões aproveita a economia residual": "Spacing reviews exploits the residual savings",
  "Reaprender fortalece o traço mais que estudar de novo":
    "Relearning strengthens the trace more than studying again",
  "Savings orienta o intervalo da próxima revisão":
    "Savings guides the interval to the next review",
  "A lei de Jost decorre da economia desigual": "Jost's law follows from uneven savings",
  "A economia prevê o esquecimento de longo prazo": "Savings predicts long-term forgetting",
  "Reaprender a tocar uma peça depois de anos": "Relearning to play a piece after years",
  "Voltar a falar a língua da infância": "Speaking the childhood language again",
  "Reaprender o caminho de casa após uma mudança": "Relearning the way home after moving",
  "Dados FAIR permitem reanalisar as curvas de 1885": "FAIR data allow reanalysing the 1885 curves",
  "Sílabas sem sentido controlam o conhecimento prévio":
    "Nonsense syllables control for prior knowledge",
  "Critério de domínio: duas repetições sem erro": "Mastery criterion: two error-free repetitions",
  "Listas equivalentes em dificuldade": "Lists of equivalent difficulty",
  "Controle da ordem de apresentação": "Control of presentation order",
  "Medir o tempo de cada sessão": "Timing each session",
  "Em “A Cartomante”, Camilo volta a crer no que esquecera":
    "In “The Fortune Teller”, Camilo comes to believe again what he had forgotten",
  "Linguagem e memória em falantes de herança": "Language and memory in heritage speakers",
  "Repetição espaçada no ensino de música": "Spaced repetition in music teaching",
  "Fermentação lática como saber transmitido de novo":
    "Lactic fermentation as knowledge passed on again",
  "Hábitos de estudo de estudantes de medicina": "Study habits of medical students",
  "Memória coletiva e reaprendizagem de tradições":
    "Collective memory and the relearning of traditions",
  "O Alienista e a memória da vila de Itaguaí":
    "The Alienist and the memory of the town of Itaguaí",
  "O esquecimento em Borges e a memória total de Funes":
    "Forgetting in Borges and the total memory of Funes",
  "Reconhecimento mede outra coisa que a economia":
    "Recognition measures something other than savings",
  "Savings superestima a retenção em listas curtas":
    "Savings overestimates retention in short lists",
  "A curva de 1885 não vale para material com sentido":
    "The 1885 curve does not hold for meaningful material"
};

export const round3PlacesEn: Readonly<Record<string, string>> = {
  "Memória e aprendizagem": "Memory and learning",
  "Modelos da curva do esquecimento": "Forgetting-curve models",
  "Medida de savings": "Savings measure",
  "Replicações de Ebbinghaus": "Ebbinghaus replications",
  "Ajustes exponenciais e de potência": "Exponential and power fits",
  "Linguagem e memória": "Language and memory",
  "Repetição espaçada": "Spaced repetition",
  "Ciência aberta": "Open science",
  "Princípios FAIR para dados": "FAIR principles for data",
  "Procedimentos experimentais de memória": "Memory experimental procedures",
  "Sílabas sem sentido": "Nonsense syllables",
  "Literatura brasileira": "Brazilian literature",
  "Machado de Assis": "Machado de Assis",
  "A Cartomante": "The Fortune Teller",
  "Alimentação e cultura": "Food and culture"
};
