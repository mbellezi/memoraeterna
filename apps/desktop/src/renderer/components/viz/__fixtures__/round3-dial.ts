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
export function round3Groups(list: readonly FixtureNeighbour[]): SweepGroup[] {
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
      const meta = dense ? "" : metaOf(item);
      const sweepItem: SweepItem = {
        id,
        title: item.title,
        ring: rings[item.band],
        strength: bandIndex[item.band],
        selected: !dense && first
      };
      first = false;
      return meta ? { ...sweepItem, meta } : sweepItem;
    });
    groups.push({ id: kind, header: headerOf(kind, members.length), items });
  }
  return groups;
}
