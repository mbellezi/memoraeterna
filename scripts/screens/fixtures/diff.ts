/**
 * The Inbox alluvial's fixtures: a structure proposal as the topics before it, the topics after it
 * and the flows of notes between them. The numbers all come from the flows: each block's notes are
 * the sum of its flows, a block's change is after minus before, and the impact numbers are sums of
 * moved and renamed flows.
 *
 * `diff-6` shapes the record's `gen-diff.mjs` proposal (a new "Medidas de retenção", a renamed
 * "Espaçamento e revisão", two blocks that leave) but its "Antes" side is derived from the same
 * library as `topics-30`, not from the mock's own counts (round-4 product critic D3): the four topics
 * of "Memória e aprendizagem" (46, 38, 31, 26) and its 27 direct notes, which the proposal reads as
 * two unfiled clusters, "Tópico sem nome" (21) and "Efeito de testagem" (6); 168 notes in all, the
 * area's total in `topics-30`. `diff-12` reorganises three areas of `topics-300` (Memória e
 * aprendizagem, Filosofia da mente, Música) with 12 blocks on each side, 1,140 notes. The number in
 * the name is the blocks on the larger side (the "Antes" side at 6, both sides at 12).
 */
import { text, type FixtureLanguage, type Text } from "./lang";

export interface DiffBlock {
  id: string;
  name: string;
  notes: number;
  /** After minus before; a new block's change is all its notes. */
  delta: number | null;
  /** `new` blocks are not in "Antes"; `renamed` ones were another name; `leaves` ones are not in "Depois". */
  tag: "new" | "renamed" | null;
  leaves: boolean;
  /** One line that says what happened to the block, from the flows. */
  why: string;
}

export interface DiffFlow {
  from: string;
  to: string;
  notes: number;
  /** The notes change topic. A flow with a new name and no move is a rename. */
  moved: boolean;
}

export interface DiffFixture {
  variant: "diff-6" | "diff-12";
  title: string;
  /** The area or areas the proposal reorganises. */
  scope: string;
  before: DiffBlock[];
  after: DiffBlock[];
  flows: DiffFlow[];
  /** Notes whose topic changes. */
  movedNotes: number;
  /** Notes with a new path: moved plus renamed. */
  newPathNotes: number;
  totalNotes: number;
}

export const diffVariantNames = ["diff-6", "diff-12"] as const;
export type DiffVariantName = (typeof diffVariantNames)[number];

interface BlockDraft {
  id: string;
  name: Text;
  /** The name before, for a renamed block. */
  was?: Text;
  tag?: "new" | "renamed";
  why: Text;
}

interface Spec {
  title: Text;
  scope: Text;
  before: readonly { id: string; name: Text }[];
  after: readonly BlockDraft[];
  flows: readonly [from: string, to: string, notes: number, moved: boolean][];
}

const n = (pt: string, en: string): Text => [pt, en];

const six: Spec = {
  title: n("Reorganizar Memória e aprendizagem", "Reorganise Memory and learning"),
  scope: n("Memória e aprendizagem", "Memory and learning"),
  before: [
    { id: "mod", name: n("Modelos da curva do esquecimento", "Forgetting-curve models") },
    {
      id: "pro",
      name: n("Procedimentos experimentais de memória", "Memory experimental procedures")
    },
    { id: "rep", name: n("Repetição espaçada", "Spaced repetition") },
    { id: "lin", name: n("Linguagem e memória", "Language and memory") },
    { id: "sem", name: n("Tópico sem nome", "Unnamed topic") },
    { id: "efe", name: n("Efeito de testagem", "Testing effect") }
  ],
  after: [
    {
      id: "mod",
      name: n("Modelos da curva do esquecimento", "Forgetting-curve models"),
      why: n("6 vão para Medidas de retenção", "6 go to Retention measures")
    },
    {
      id: "med",
      name: n("Medidas de retenção", "Retention measures"),
      tag: "new",
      why: n(
        "6 de Modelos da curva, 3 de Tópico sem nome",
        "6 from Forgetting-curve models, 3 from Unnamed topic"
      )
    },
    {
      id: "pro",
      name: n("Procedimentos experimentais de memória", "Memory experimental procedures"),
      why: n(
        "junta 10 de Tópico sem nome e Efeito de testagem, que sai",
        "takes 10 from Unnamed topic and Testing effect, which leaves"
      )
    },
    {
      id: "lin",
      name: n("Linguagem e memória", "Language and memory"),
      why: n("sem mudança", "no change")
    },
    {
      id: "esp",
      name: n("Espaçamento e revisão", "Spacing and review"),
      was: n("Repetição espaçada", "Spaced repetition"),
      tag: "renamed",
      why: n(
        "era Repetição espaçada; +8 de Tópico sem nome",
        "was Spaced repetition; +8 from Unnamed topic"
      )
    }
  ],
  flows: [
    ["mod", "mod", 40, false],
    ["mod", "med", 6, true],
    ["pro", "pro", 38, false],
    ["rep", "esp", 31, false],
    ["lin", "lin", 26, false],
    ["sem", "med", 3, true],
    ["sem", "esp", 8, true],
    ["sem", "pro", 10, true],
    ["efe", "pro", 6, true]
  ]
};

const twelve: Spec = {
  title: n("Reorganizar três áreas", "Reorganise three areas"),
  scope: n(
    "Memória e aprendizagem, Filosofia da mente e Música",
    "Memory and learning, Philosophy of mind and Music"
  ),
  before: [
    { id: "pra", name: n("Prática de recuperação", "Retrieval practice") },
    { id: "mod", name: n("Modelos da curva do esquecimento", "Forgetting-curve models") },
    { id: "sono", name: n("Sono e consolidação", "Sleep and consolidation") },
    { id: "esp", name: n("Repetição espaçada", "Spaced repetition") },
    { id: "trab", name: n("Memória de trabalho", "Working memory") },
    { id: "lin", name: n("Linguagem e memória", "Language and memory") },
    { id: "proc", name: n("Procedimentos experimentais", "Experimental procedures") },
    { id: "mp", name: n("Memória pessoal", "Personal memory") },
    { id: "con", name: n("Consciência", "Consciousness") },
    { id: "per", name: n("Percepção", "Perception") },
    { id: "teo", name: n("Teoria musical", "Music theory") },
    { id: "pmu", name: n("Prática e memória musical", "Musical practice and memory") }
  ],
  after: [
    {
      id: "pra",
      name: n("Prática de recuperação", "Retrieval practice"),
      why: n("20 vão para Ensino e testagem em sala", "20 go to Teaching and classroom testing")
    },
    {
      id: "ens",
      name: n("Ensino e testagem em sala", "Teaching and classroom testing"),
      tag: "new",
      why: n(
        "20 de Prática de recuperação, 20 de Repetição espaçada",
        "20 from Retrieval practice, 20 from Spaced repetition"
      )
    },
    {
      id: "mod",
      name: n("Modelos da curva do esquecimento", "Forgetting-curve models"),
      why: n("recebe 22 de Procedimentos experimentais", "takes 22 from Experimental procedures")
    },
    {
      id: "sono",
      name: n("Sono e consolidação", "Sleep and consolidation"),
      why: n("sem mudança", "no change")
    },
    {
      id: "esp",
      name: n("Repetição espaçada", "Spaced repetition"),
      why: n("20 vão para Ensino e testagem em sala", "20 go to Teaching and classroom testing")
    },
    {
      id: "trab",
      name: n("Memória de trabalho", "Working memory"),
      why: n("sem mudança", "no change")
    },
    {
      id: "lin",
      name: n("Linguagem e memória", "Language and memory"),
      why: n("sem mudança", "no change")
    },
    {
      id: "proc",
      name: n("Procedimentos experimentais", "Experimental procedures"),
      why: n("22 vão para Modelos da curva", "22 go to Forgetting-curve models")
    },
    {
      id: "mp2",
      name: n("Identidade e memória pessoal", "Identity and personal memory"),
      was: n("Memória pessoal", "Personal memory"),
      tag: "renamed",
      why: n("era Memória pessoal", "was Personal memory")
    },
    {
      id: "cp",
      name: n("Consciência e percepção", "Consciousness and perception"),
      was: n("Consciência", "Consciousness"),
      tag: "renamed",
      why: n(
        "era Consciência; +30 de Percepção, que sai",
        "was Consciousness; +30 from Perception, which leaves"
      )
    },
    {
      id: "teo",
      name: n("Teoria musical", "Music theory"),
      why: n("sem mudança", "no change")
    },
    {
      id: "pm2",
      name: n("Prática e leitura musical", "Musical practice and reading"),
      was: n("Prática e memória musical", "Musical practice and memory"),
      tag: "renamed",
      why: n("era Prática e memória musical", "was Musical practice and memory")
    }
  ],
  flows: [
    ["pra", "pra", 206, false],
    ["pra", "ens", 20, true],
    ["mod", "mod", 120, false],
    ["sono", "sono", 116, false],
    ["esp", "esp", 83, false],
    ["esp", "ens", 20, true],
    ["trab", "trab", 91, false],
    ["lin", "lin", 82, false],
    ["proc", "proc", 60, false],
    ["proc", "mod", 22, true],
    ["mp", "mp2", 98, false],
    ["con", "cp", 52, false],
    ["per", "cp", 30, true],
    ["teo", "teo", 74, false],
    ["pmu", "pm2", 66, false]
  ]
};

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

function build(
  variant: DiffFixture["variant"],
  spec: Spec,
  language: FixtureLanguage
): DiffFixture {
  const flows: DiffFlow[] = spec.flows.map(([from, to, notes, moved]) => ({
    from,
    to,
    notes,
    moved
  }));
  const out = (id: string) => sum(flows.filter((flow) => flow.from === id).map((f) => f.notes));
  const into = (id: string) => sum(flows.filter((flow) => flow.to === id).map((f) => f.notes));
  const afterIds = new Set(spec.after.map((block) => block.id));
  const before: DiffBlock[] = spec.before.map((block) => {
    const keptFlow = flows.some((flow) => flow.from === block.id && flow.to === block.id);
    const renamedInto = spec.after.find(
      (after) =>
        after.was !== undefined &&
        flows.some((f) => f.from === block.id && f.to === after.id && !f.moved)
    );
    return {
      id: block.id,
      name: text(block.name, language),
      notes: out(block.id),
      delta: null,
      tag: null,
      leaves: !afterIds.has(block.id) && !keptFlow && renamedInto === undefined,
      why: ""
    };
  });
  const beforeNotes = new Map(before.map((block) => [block.id, block.notes]));
  const after: DiffBlock[] = spec.after.map((block) => {
    const notes = into(block.id);
    const was = beforeNotes.get(block.id);
    const renamedFrom = flows.find((f) => f.to === block.id && !f.moved && f.from !== block.id);
    const base = was ?? (renamedFrom ? beforeNotes.get(renamedFrom.from) : undefined);
    return {
      id: block.id,
      name: text(block.name, language),
      notes,
      delta: notes - (base ?? 0),
      tag: block.tag ?? null,
      leaves: false,
      why: text(block.why, language)
    };
  });
  const moved = sum(flows.filter((flow) => flow.moved).map((flow) => flow.notes));
  const renamed = sum(
    flows.filter((flow) => !flow.moved && flow.from !== flow.to).map((flow) => flow.notes)
  );
  return {
    variant,
    title: text(spec.title, language),
    scope: text(spec.scope, language),
    before,
    after,
    flows,
    movedNotes: moved,
    newPathNotes: moved + renamed,
    totalNotes: sum(before.map((block) => block.notes))
  };
}

export function buildDiff(variant: DiffVariantName, language: FixtureLanguage): DiffFixture {
  return build(variant, variant === "diff-6" ? six : twelve, language);
}
