/**
 * The Árvore's fixtures: a library of areas, topics and subtopics with their note counts and the
 * notes that arrived in 7 days. `topics-30` and `topics-300` reproduce the design record's
 * `gen-shape.mjs` (`TREE30` and `TREE300`: same names, note counts, growth and flags; 30 nodes and
 * 412 notes, 300 nodes and 3,000 notes). `topics-1975` is the synthetic library at ENV-C's size
 * (14 areas, 211 topics, 1,750 subtopics, 18,632 notes) that the hoist is timed on.
 *
 * The names count tree nodes: areas, topics and subtopics (`deep` stands for nodes below the ones
 * the record draws, so the 300 set counts 300).
 */
import { createRandom, fixtureId, text, type FixtureLanguage, type Text } from "./lang";

export interface TreeNode {
  id: string;
  name: string;
  notes: number;
  /** Notes that arrived in the last 7 days. */
  growth: number;
  /** The row that stands for the topic's own notes ("notas diretas"). */
  direct: boolean;
  /** Nodes below this one that the record does not list (they open one level deeper). */
  deep: number;
  /** On the path from the selected note to the root. */
  onPath: boolean;
  /** The selected row. */
  selected: boolean;
  /** Over the size warning. */
  warn: boolean;
  /** The note the reader is on sits here ("aqui"). */
  here: boolean;
  children: TreeNode[];
}

export interface TreeFixture {
  variant: "topics-30" | "topics-300" | "topics-1975";
  areas: TreeNode[];
  nodeCount: number;
  noteCount: number;
  growthCount: number;
}

type Flag = "path" | "selected" | "warn" | "here";

interface Draft {
  name: Text;
  notes: number;
  grow: number;
  children: Draft[];
  direct?: true;
  deep?: number;
  flags?: readonly Flag[];
}

const n = (pt: string, en: string = pt): Text => [pt, en];

const T = (
  name: Text,
  notes: number,
  grow = 0,
  children: Draft[] = [],
  flags: readonly Flag[] = []
): Draft => ({ name, notes, grow, children, flags });

const directName: Text = n("notas diretas", "direct notes");
const D = (notes: number, grow = 0): Draft => ({
  name: directName,
  notes,
  grow,
  children: [],
  direct: true
});

const TREE30: Draft[] = [
  T(
    n("Memória e aprendizagem", "Memory and learning"),
    168,
    14,
    [
      T(
        n("Modelos da curva do esquecimento", "Forgetting-curve models"),
        46,
        11,
        [
          T(n("Medida de savings", "Savings measure"), 14, 9, [], ["here"]),
          T(n("Ajustes exponenciais e de potência", "Exponential and power fits"), 12),
          T(n("Replicações de Ebbinghaus", "Ebbinghaus replications"), 11, 2),
          D(9)
        ],
        ["path"]
      ),
      T(n("Procedimentos experimentais de memória", "Memory experimental procedures"), 38, 1, [
        T(n("Sílabas sem sentido", "Nonsense syllables"), 13),
        T(n("Intervalos de retenção", "Retention intervals"), 11, 1),
        D(14)
      ]),
      T(n("Repetição espaçada", "Spaced repetition"), 31, 2),
      T(n("Linguagem e memória", "Language and memory"), 26),
      D(27)
    ],
    ["path"]
  ),
  T(n("Literatura brasileira", "Brazilian literature"), 112, 8, [
    T(n("Machado de Assis"), 74, 7, [
      T(n("O Alienista", "The Alienist"), 24, 5),
      T(n("Dom Casmurro"), 19),
      T(n("A Cartomante", "The Fortune Teller"), 14, 2),
      D(17)
    ]),
    T(n("Realismo e naturalismo", "Realism and naturalism"), 22, 1),
    T(n("Crônica no século XIX", "Chronicle in the 19th century"), 16)
  ]),
  T(
    n("Ciência aberta", "Open science"),
    64,
    2,
    [
      T(n("Princípios FAIR para dados", "FAIR principles for data"), 18, 2),
      T(n("Reprodutibilidade", "Reproducibility"), 14),
      T(n("Pré-registro", "Preregistration"), 9),
      T(n("Revisão por pares aberta", "Open peer review"), 8),
      T(n("Licenças abertas", "Open licences"), 6),
      T(n("Repositórios", "Repositories"), 5),
      T(n("Citação de dados", "Data citation"), 4)
    ],
    ["selected", "warn"]
  ),
  T(n("Métodos de pesquisa", "Research methods"), 41, 1, [
    T(n("Estatística inferencial", "Inferential statistics"), 23, 1),
    T(n("Desenho experimental", "Experimental design"), 18)
  ]),
  T(n("Fermentação", "Fermentation"), 27, 0, [
    T(n("Fermentação lática", "Lactic fermentation"), 15),
    D(12)
  ])
];

/** The record's `split`: sizes fall by 0.8 per name, growth follows the sizes, the first name takes the remainder. */
function split(total: number, names: readonly Text[], grow: number): Draft[] {
  const count = names.length;
  const weights = names.map((_, index) => 0.8 ** index);
  const sum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((weight) => Math.max(3, Math.round((weight / sum) * total)));
  sizes[0] = (sizes[0] ?? 0) + total - sizes.reduce((a, b) => a + b, 0);
  const growth = sizes.map((size) => Math.floor((size / total) * grow));
  let left = grow - growth.reduce((a, b) => a + b, 0);
  for (let index = 0; left > 0; index = (index + 1) % count, left -= 1)
    growth[index] = (growth[index] ?? 0) + 1;
  return names.map((name, index) => ({
    name,
    notes: sizes[index] ?? 0,
    grow: growth[index] ?? 0,
    children: [],
    deep: index === 0 ? 3 : 0
  }));
}

const TP = (
  name: Text,
  notes: number,
  grow: number,
  names: readonly Text[],
  flags: readonly Flag[] = []
): Draft => T(name, notes, grow, split(notes, names, grow), flags);

const list = (...values: string[]): Text[] => values.map((value) => n(value));
const pairs = (...values: [string, string][]): Text[] => values.map(([pt, en]) => n(pt, en));

const TREE300: Draft[] = [
  T(
    n("Memória e aprendizagem", "Memory and learning"),
    820,
    30,
    [
      TP(
        n("Prática de recuperação", "Retrieval practice"),
        226,
        6,
        pairs(
          ["Efeito de testagem", "Testing effect"],
          ["Recordação livre", "Free recall"],
          ["Pistas de recuperação", "Retrieval cues"],
          ["Testes de múltipla escolha", "Multiple-choice tests"],
          ["Feedback imediato", "Immediate feedback"],
          ["Dificuldades desejáveis", "Desirable difficulties"],
          ["Testagem em sala", "Classroom testing"],
          ["Recuperação espaçada", "Spaced retrieval"],
          ["Erro e correção", "Error and correction"]
        ),
        ["warn"]
      ),
      TP(
        n("Modelos da curva do esquecimento", "Forgetting-curve models"),
        120,
        9,
        pairs(
          ["Medida de savings", "Savings measure"],
          ["Ajustes de potência", "Power-law fits"],
          ["Replicações de Ebbinghaus", "Ebbinghaus replications"],
          ["Decaimento e interferência", "Decay and interference"]
        ),
        ["path"]
      ),
      TP(
        n("Sono e consolidação", "Sleep and consolidation"),
        116,
        4,
        pairs(
          ["Sono de ondas lentas", "Slow-wave sleep"],
          ["Sonhos e memória", "Dreams and memory"],
          ["Cochilos", "Naps"],
          ["Privação de sono", "Sleep deprivation"]
        )
      ),
      TP(
        n("Repetição espaçada", "Spaced repetition"),
        103,
        5,
        pairs(
          ["Algoritmos de intervalo", "Interval algorithms"],
          ["Cartões de estudo", "Flashcards"],
          ["Revisão expandida", "Expanding review"],
          ["Espaçamento em sala", "Classroom spacing"]
        )
      ),
      TP(
        n("Memória de trabalho", "Working memory"),
        91,
        2,
        pairs(
          ["Modelo de Baddeley", "Baddeley's model"],
          ["Capacidade e carga", "Capacity and load"],
          ["Treino cognitivo", "Cognitive training"]
        )
      ),
      TP(
        n("Linguagem e memória", "Language and memory"),
        82,
        2,
        pairs(
          ["Vocabulário de segunda língua", "Second-language vocabulary"],
          ["Falantes de herança", "Heritage speakers"],
          ["Leitura e retenção", "Reading and retention"]
        )
      ),
      TP(
        n("Procedimentos experimentais", "Experimental procedures"),
        82,
        2,
        pairs(
          ["Sílabas sem sentido", "Nonsense syllables"],
          ["Paradigmas de reconhecimento", "Recognition paradigms"],
          ["Listas de palavras", "Word lists"]
        )
      )
    ],
    ["path", "warn"]
  ),
  T(n("Literatura brasileira", "Brazilian literature"), 610, 25, [
    TP(
      n("Poesia romântica", "Romantic poetry"),
      190,
      6,
      [
        ...list("Gonçalves Dias", "Álvares de Azevedo", "Castro Alves", "Casimiro de Abreu"),
        ...pairs(
          ["Fagundes Varela", "Fagundes Varela"],
          ["Indianismo", "Indianism"],
          ["Ultrarromantismo", "Ultra-romanticism"],
          ["Condoreirismo", "Condorism"],
          ["Poesia e escravidão", "Poetry and slavery"]
        )
      ],
      ["warn"]
    ),
    TP(
      n("Modernismo", "Modernism"),
      125,
      5,
      [
        ...pairs(["Semana de 22", "1922 Week"]),
        ...list("Mário de Andrade", "Oswald de Andrade"),
        ...pairs(
          ["Antropofagia", "Anthropophagy"],
          ["Geração de 45", "Generation of '45"],
          ["Regionalismo de 30", "Regionalism of the 1930s"],
          ["Poesia concreta", "Concrete poetry"]
        )
      ],
      ["warn"]
    ),
    TP(n("Machado de Assis"), 106, 8, [
      ...pairs(
        ["O Alienista", "The Alienist"],
        ["Dom Casmurro", "Dom Casmurro"],
        ["Memórias póstumas de Brás Cubas", "The Posthumous Memoirs of Brás Cubas"],
        ["A Cartomante", "The Fortune Teller"],
        ["Contos fluminenses", "Fluminense tales"]
      )
    ]),
    TP(
      n("Realismo e naturalismo", "Realism and naturalism"),
      82,
      3,
      pairs(
        ["Aluísio Azevedo", "Aluísio Azevedo"],
        ["Raul Pompeia", "Raul Pompeia"],
        ["O Cortiço", "The Slum"]
      )
    ),
    TP(
      n("Crônica", "Chronicle"),
      59,
      2,
      pairs(
        ["Rubem Braga", "Rubem Braga"],
        ["Crônica no século XIX", "Chronicle in the 19th century"]
      )
    ),
    TP(
      n("Clarice Lispector"),
      48,
      1,
      pairs(
        ["A hora da estrela", "The Hour of the Star"],
        ["Contos de Clarice", "Clarice's stories"]
      )
    )
  ]),
  T(n("Ciência aberta", "Open science"), 380, 30, [
    TP(
      n("Licenças abertas", "Open licences"),
      150,
      5,
      pairs(
        ["Creative Commons", "Creative Commons"],
        ["Licenças de software", "Software licences"],
        ["Domínio público", "Public domain"],
        ["Direitos autorais", "Copyright"],
        ["Dados sob licença", "Licensed data"],
        ["Licenças de código", "Code licences"],
        ["Atribuição", "Attribution"]
      ),
      ["warn"]
    ),
    TP(
      n("Reprodutibilidade", "Reproducibility"),
      83,
      6,
      pairs(
        ["Crise de replicação", "Replication crisis"],
        ["Relatórios registrados", "Registered reports"],
        ["Código aberto", "Open source"]
      )
    ),
    TP(
      n("Princípios FAIR", "FAIR principles"),
      62,
      11,
      pairs(
        ["Metadados", "Metadata"],
        ["Identificadores persistentes", "Persistent identifiers"],
        ["Vocabulários controlados", "Controlled vocabularies"]
      )
    ),
    TP(
      n("Pré-registro", "Preregistration"),
      38,
      4,
      pairs(["Planos de análise", "Analysis plans"], ["Registros clínicos", "Clinical registries"])
    ),
    TP(
      n("Revisão por pares aberta", "Open peer review"),
      27,
      2,
      pairs(["Revisão pública", "Public review"], ["Relatórios de revisão", "Review reports"])
    ),
    TP(
      n("Repositórios", "Repositories"),
      20,
      2,
      pairs(
        ["Zenodo e afins", "Zenodo and the like"],
        ["Repositórios institucionais", "Institutional repositories"]
      )
    )
  ]),
  // The headline's topic (Métodos bayesianos, +24) is its own row and carries the area's size warning.
  T(n("Métodos de pesquisa", "Research methods"), 340, 60, [
    TP(
      n("Métodos bayesianos", "Bayesian methods"),
      104,
      24,
      pairs(
        ["Inferência bayesiana", "Bayesian inference"],
        ["Modelos hierárquicos", "Hierarchical models"],
        ["Priors informativos", "Informative priors"],
        ["Fatores de Bayes", "Bayes factors"],
        ["Amostragem MCMC", "MCMC sampling"],
        ["Comparação de modelos", "Model comparison"],
        ["Bayes em psicologia", "Bayes in psychology"]
      ),
      ["warn"]
    ),
    TP(
      n("Desenho experimental", "Experimental design"),
      82,
      8,
      pairs(
        ["Grupos de controle", "Control groups"],
        ["Aleatorização", "Randomisation"],
        ["Tamanho da amostra", "Sample size"]
      )
    ),
    TP(
      n("Estatística inferencial", "Inferential statistics"),
      64,
      14,
      pairs(
        ["Testes de hipótese", "Hypothesis tests"],
        ["Intervalos de confiança", "Confidence intervals"],
        ["Tamanho de efeito", "Effect size"],
        ["Comparações múltiplas", "Multiple comparisons"]
      )
    ),
    TP(
      n("Métodos qualitativos", "Qualitative methods"),
      50,
      9,
      pairs(
        ["Entrevistas", "Interviews"],
        ["Etnografia", "Ethnography"],
        ["Análise de conteúdo", "Content analysis"]
      )
    ),
    TP(
      n("Visualização de dados", "Data visualisation"),
      25,
      3,
      pairs(
        ["Gráficos acessíveis", "Accessible charts"],
        ["Cores e legibilidade", "Colour and legibility"]
      )
    ),
    TP(
      n("Questionários", "Questionnaires"),
      15,
      2,
      pairs(["Escalas Likert", "Likert scales"], ["Validação de itens", "Item validation"])
    )
  ]),
  T(n("História da ciência", "History of science"), 300, 20, [
    TP(
      n("Pasteur e a microbiologia", "Pasteur and microbiology"),
      116,
      7,
      pairs(
        ["Pasteurização", "Pasteurisation"],
        ["Teoria dos germes", "Germ theory"],
        ["Vacinas", "Vaccines"],
        ["Fermentação e vida", "Fermentation and life"]
      )
    ),
    TP(
      n("Revolução científica", "Scientific revolution"),
      84,
      5,
      pairs(
        ["Galileu", "Galileo"],
        ["Newton", "Newton"],
        ["Instrumentos científicos", "Scientific instruments"]
      )
    ),
    TP(
      n("Ciência no Brasil", "Science in Brazil"),
      58,
      5,
      pairs(
        ["Oswaldo Cruz", "Oswaldo Cruz"],
        ["Museu Nacional", "National Museum"],
        ["Expedições", "Expeditions"]
      )
    ),
    TP(
      n("História da medicina", "History of medicine"),
      42,
      3,
      pairs(["Anestesia", "Anaesthesia"], ["Higiene hospitalar", "Hospital hygiene"])
    )
  ]),
  T(n("Fermentação", "Fermentation"), 230, 25, [
    TP(
      n("Fermentação lática", "Lactic fermentation"),
      83,
      16,
      pairs(["Chucrute", "Sauerkraut"], ["Kimchi", "Kimchi"], ["Iogurte", "Yoghurt"])
    ),
    TP(
      n("Fermentação alcoólica", "Alcoholic fermentation"),
      69,
      4,
      pairs(["Cerveja", "Beer"], ["Vinho", "Wine"], ["Hidromel", "Mead"])
    ),
    TP(
      n("Pães de fermentação natural", "Sourdough breads"),
      44,
      3,
      pairs(["Levain", "Levain"], ["Hidratação da massa", "Dough hydration"])
    ),
    TP(
      n("Kombucha e kefir", "Kombucha and kefir"),
      34,
      2,
      pairs(["Kombucha", "Kombucha"], ["Kefir de água", "Water kefir"])
    )
  ]),
  T(n("Filosofia da mente", "Philosophy of mind"), 180, 8, [
    TP(
      n("Memória pessoal", "Personal memory"),
      98,
      3,
      pairs(
        ["Identidade e memória", "Identity and memory"],
        ["Memória e testemunho", "Memory and testimony"],
        ["Esquecimento e perdão", "Forgetting and forgiveness"]
      )
    ),
    TP(
      n("Consciência", "Consciousness"),
      52,
      3,
      pairs(["Qualia", "Qualia"], ["Atenção e consciência", "Attention and consciousness"])
    ),
    TP(
      n("Percepção", "Perception"),
      30,
      2,
      pairs(["Ilusões", "Illusions"], ["Percepção e expectativa", "Perception and expectation"])
    )
  ]),
  T(n("Música", "Music"), 140, 14, [
    TP(
      n("Teoria musical", "Music theory"),
      74,
      8,
      pairs(["Harmonia", "Harmony"], ["Contraponto", "Counterpoint"])
    ),
    TP(
      n("Prática e memória musical", "Musical practice and memory"),
      66,
      6,
      pairs(
        ["Repetição no estudo", "Repetition in study"],
        ["Leitura à primeira vista", "Sight-reading"]
      )
    )
  ])
];
// The first subtopic of the first topic opens 9 more levels' worth of nodes (the record's `deep += 9`).
TREE300[0]!.children[0]!.children[0]!.deep = (TREE300[0]!.children[0]!.children[0]!.deep ?? 0) + 9;

/** The topics of the Árvore's 300 set, for the surfaces that build on its areas (the diff's 12 blocks). */
export const tree300Drafts: readonly Draft[] = TREE300;

function materialize(
  drafts: readonly Draft[],
  language: FixtureLanguage,
  next: () => string
): TreeNode[] {
  return drafts.map((draft) => ({
    id: next(),
    name: text(draft.name, language),
    notes: draft.notes,
    growth: draft.grow,
    direct: draft.direct === true,
    deep: draft.deep ?? 0,
    onPath: draft.flags?.includes("path") === true,
    selected: draft.flags?.includes("selected") === true,
    warn: draft.flags?.includes("warn") === true,
    here: draft.flags?.includes("here") === true,
    children: materialize(draft.children, language, next)
  }));
}

/** The nodes of a tree: areas, topics, subtopics and the `deep` ones; direct-notes rows are not nodes. */
export function countNodes(nodes: readonly TreeNode[]): number {
  return nodes.reduce(
    (sum, node) => sum + 1 + node.deep + countNodes(node.children.filter((child) => !child.direct)),
    0
  );
}

const sumOf = (nodes: readonly TreeNode[], key: "notes" | "growth"): number =>
  nodes.reduce((sum, node) => sum + node[key], 0);

function treeOf(variant: TreeFixture["variant"], areas: TreeNode[]): TreeFixture {
  return {
    variant,
    areas,
    nodeCount: countNodes(areas),
    noteCount: sumOf(areas, "notes"),
    growthCount: sumOf(areas, "growth")
  };
}

// ---------------------------------------------------------------------------------------------
// topics-1975: the synthetic library at ENV-C's size.

const areaNames30: readonly Text[] = [
  n("Memória e aprendizagem", "Memory and learning"),
  n("Literatura brasileira", "Brazilian literature"),
  n("Ciência aberta", "Open science"),
  n("Métodos de pesquisa", "Research methods"),
  n("História da ciência", "History of science"),
  n("Fermentação", "Fermentation"),
  n("Filosofia da mente", "Philosophy of mind"),
  n("Música", "Music"),
  n("Saúde e sono", "Health and sleep"),
  n("Educação", "Education"),
  n("Linguística", "Linguistics"),
  n("Ecologia", "Ecology"),
  n("Economia comportamental", "Behavioural economics"),
  n("Artes visuais", "Visual arts")
];

const subjects: readonly Text[] = [
  n("recuperação", "retrieval"),
  n("sono", "sleep"),
  n("linguagem", "language"),
  n("atenção", "attention"),
  n("percepção", "perception"),
  n("leitura", "reading"),
  n("escrita", "writing"),
  n("fermentação", "fermentation"),
  n("ritmo", "rhythm"),
  n("harmonia", "harmony"),
  n("dados", "data"),
  n("amostragem", "sampling"),
  n("replicação", "replication"),
  n("hábitos", "habits"),
  n("emoção", "emotion"),
  n("raciocínio", "reasoning"),
  n("decisão", "decision"),
  n("incerteza", "uncertainty"),
  n("risco", "risk"),
  n("cooperação", "cooperation"),
  n("redes", "networks"),
  n("paisagem", "landscape"),
  n("solo", "soil"),
  n("clima", "climate"),
  n("biodiversidade", "biodiversity"),
  n("cor", "colour"),
  n("forma", "form"),
  n("luz", "light"),
  n("narrativa", "narrative"),
  n("poesia", "poetry"),
  n("tradução", "translation"),
  n("sintaxe", "syntax"),
  n("fonologia", "phonology"),
  n("ensino", "teaching"),
  n("avaliação", "assessment"),
  n("currículo", "curriculum"),
  n("instrumentos", "instruments"),
  n("arquivos", "archives"),
  n("conceitos", "concepts"),
  n("identidade", "identity")
];

const facets: readonly Text[] = [
  n("Fundamentos", "foundations"),
  n("Métodos", "methods"),
  n("Aplicações", "applications"),
  n("História", "history"),
  n("Casos", "cases"),
  n("Teoria", "theory"),
  n("Ferramentas", "tools"),
  n("Medidas", "measures"),
  n("Modelos", "models"),
  n("Práticas", "practices")
];

const qualifiers: readonly Text[] = [
  n("em adultos", "in adults"),
  n("em crianças", "in children"),
  n("em sala", "in class"),
  n("em laboratório", "in the lab"),
  n("no campo", "in the field"),
  n("a longo prazo", "long term"),
  n("a curto prazo", "short term"),
  n("e erro", "and error"),
  n("e contexto", "and context"),
  n("e tempo", "and time"),
  n("e custo", "and cost"),
  n("e escala", "and scale"),
  n("e ruído", "and noise"),
  n("e viés", "and bias"),
  n("e confiança", "and confidence"),
  n("e acaso", "and chance")
];

const topicName = (index: number): Text => {
  const subject = subjects[index % subjects.length]!;
  const facet = facets[Math.floor(index / subjects.length) % facets.length]!;
  return [`${facet[0]} de ${subject[0]}`, `${subject[1]} ${facet[1]}`];
};

const subtopicName = (parent: number, k: number): Text => {
  const slot = (parent * 5 + k * 7) % (subjects.length * qualifiers.length);
  const subject = subjects[slot % subjects.length]!;
  const qualifier = qualifiers[Math.floor(slot / subjects.length)]!;
  return [`${subject[0]} ${qualifier[0]}`, `${subject[1]} ${qualifier[1]}`];
};

const library = { areas: 14, topics: 211, subtopics: 1750, notes: 18632 } as const;

function synthetic(): Draft[] {
  const random = createRandom(1975);
  // Topics per area: 15, with the one extra in the first area.
  const topicCounts = areaNames30.map((_, index) => (index === 0 ? 16 : 15));
  // Subtopics per topic: 8, with 62 topics at 9 (the first 62 in a stride of 3).
  let nine = library.subtopics - library.topics * 8;
  const subCounts: number[] = [];
  for (let topic = 0; topic < library.topics; topic += 1) {
    const extra = nine > 0 && topic % 3 === 0 ? 1 : 0;
    nine -= extra;
    subCounts.push(8 + extra);
  }
  // Notes: a heavy tail over the subtopics, scaled to the library's total by largest remainder.
  const weights = Array.from({ length: library.subtopics }, () => 0.15 + random.next() ** 3 * 4);
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((weight) => (weight / weightSum) * library.notes);
  const notes = raw.map((value) => Math.max(1, Math.floor(value)));
  let missing = library.notes - notes.reduce((a, b) => a + b, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let at = 0; missing > 0; at = (at + 1) % order.length, missing -= 1)
    notes[order[at]!.index] = (notes[order[at]!.index] ?? 0) + 1;

  let topicIndex = 0;
  let subIndex = 0;
  return areaNames30.map((areaName, area) => {
    const topics: Draft[] = [];
    for (let t = 0; t < (topicCounts[area] ?? 0); t += 1) {
      const subs: Draft[] = [];
      for (let k = 0; k < (subCounts[topicIndex] ?? 0); k += 1) {
        const size = notes[subIndex] ?? 1;
        // A third of the subtopics took new notes this week: 0-30 % of their notes.
        const grow = random.next() < 0.33 ? Math.floor(size * random.next() * 0.3) : 0;
        subs.push({ name: subtopicName(topicIndex, k), notes: size, grow, children: [] });
        subIndex += 1;
      }
      topics.push({
        name: topicName(topicIndex),
        notes: subs.reduce((sum, sub) => sum + sub.notes, 0),
        grow: subs.reduce((sum, sub) => sum + sub.grow, 0),
        children: subs
      });
      topicIndex += 1;
    }
    return {
      name: areaName,
      notes: topics.reduce((sum, topic) => sum + topic.notes, 0),
      grow: topics.reduce((sum, topic) => sum + topic.grow, 0),
      children: topics
    };
  });
}

export const treeVariantNames = ["topics-30", "topics-300", "topics-1975"] as const;
export type TreeVariantName = (typeof treeVariantNames)[number];

export function buildTree(variant: TreeVariantName, language: FixtureLanguage): TreeFixture {
  let counter = 0;
  const next = () => fixtureId(2000 + counter++);
  const drafts =
    variant === "topics-30" ? TREE30 : variant === "topics-300" ? TREE300 : synthetic();
  return treeOf(variant, materialize(drafts, language, next));
}
