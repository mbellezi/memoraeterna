import {
  relationsBranchLimits,
  type RelationBranchStance,
  type RelationsBranchResult
} from "../../../../../../shared/ipc-relations-branch";

/**
 * `toBranchResult`: the harness's branch density fixtures (`scripts/screens/fixtures/density.ts`:
 * `density-10|100|1000`) as the `relations.branch` answer a screen's fake `window.app` returns, so
 * the Grafo's branch scope is drawn and measured on one library (F6 T201, T214) and a contract change
 * breaks a test (`scripts/screens/fixtures/contract.test.ts`) instead of a capture. The renderer
 * does not import from `scripts/`: the input types are structural copies of the harness's
 * `DensityFixture`, and the test passes the harness's own values. The answer is what the read model
 * gives: the 400 most connected notes at most, the relations among them, at most 2,000, and
 * `truncated` when the branch held more (the data never truncates, the answer does).
 */

export interface DensityInput {
  variant: string;
  topics: readonly { id: string; name: string; colourIndex: number }[];
  notes: readonly { id: string; title: string; topicId: string; degree: number }[];
  relations: readonly {
    id: string;
    from: string;
    to: string;
    kind: "supports" | "extends" | "exampleOf" | "dependsOn" | "related" | "contradicts";
    suggested: boolean;
  }[];
  hubs: readonly string[];
  total: number;
}

/** The scope topic every density branch hangs from, and the topics outside it that notes reach. */
export const densityScopeId = "00000000-0000-4000-8000-000000005999";
const outsideTopics = [
  { id: "00000000-0000-4000-8000-000000005901", title: ["Neurociência", "Neuroscience"] },
  {
    id: "00000000-0000-4000-8000-000000005902",
    title: ["Métodos de pesquisa", "Research methods"]
  },
  {
    id: "00000000-0000-4000-8000-000000005903",
    title: ["Psicologia da educação", "Educational psychology"]
  }
] as const;

const stanceOf: Record<DensityInput["relations"][number]["kind"], RelationBranchStance> = {
  supports: "supports",
  extends: "extends",
  exampleOf: "example_of",
  dependsOn: "depends_on",
  related: "related",
  contradicts: "contradicts"
};

/** The scope topic's own title, in the fixture's language. */
export const densityScopeTitle = (language: "pt-BR" | "en") =>
  language === "pt-BR" ? "Memória e aprendizagem" : "Memory and learning";

/**
 * Who gave a relation its direction (F6 ND17): a symmetric kind reads both ways; a suggestion the
 * decider has not directed has none (the typer's guess is never shown); the rest point from the
 * lower to the higher id on even rows and back on odd ones, so both readings are drawn.
 */
function directionOf(
  kind: DensityInput["relations"][number]["kind"],
  suggested: boolean,
  index: number
): RelationsBranchResult["edges"][number]["direction"] {
  if (kind === "related") return "symmetric";
  if (suggested && index % 3 === 0) return "unknown";
  return index % 2 === 0 ? "lo_to_hi" : "hi_to_lo";
}

export function toBranchResult(
  input: DensityInput,
  language: "pt-BR" | "en"
): { scopeId: string; scopeTitle: string; result: RelationsBranchResult } {
  const drawn = [...input.notes]
    .sort((a, b) => b.degree - a.degree || (a.id < b.id ? -1 : 1))
    .slice(0, relationsBranchLimits.noteMax);
  const ids = new Set(drawn.map((note) => note.id));
  const noteCount = new Map<string, number>();
  // The read's per-topic counts are of the whole branch, not of the notes it drew (D2).
  for (const note of input.notes)
    noteCount.set(note.topicId, (noteCount.get(note.topicId) ?? 0) + 1);
  const topicOf = new Map(drawn.map((note) => [note.id, note.topicId]));

  const relations = input.relations.filter(
    (relation) => ids.has(relation.from) && ids.has(relation.to)
  );
  const shown = relations.slice(0, relationsBranchLimits.relationMax);
  const edges = shown.map((relation, index) => {
    const [a, b] =
      relation.from < relation.to ? [relation.from, relation.to] : [relation.to, relation.from];
    return {
      id: relation.id,
      a,
      b,
      direction: directionOf(relation.kind, relation.suggested, index),
      type:
        relation.kind === "exampleOf"
          ? "example_of"
          : relation.kind === "dependsOn"
            ? "depends_on"
            : relation.kind,
      stance: stanceOf[relation.kind],
      band: relation.suggested ? ("suggest" as const) : ("apply" as const),
      suggested: relation.suggested
    };
  });

  const weights = new Map<string, { a: string; b: string; weight: number; suggested: number }>();
  for (const edge of edges) {
    const [first, second] = [topicOf.get(edge.a), topicOf.get(edge.b)];
    if (first === undefined || second === undefined || first === second) continue;
    const [a, b] = first < second ? [first, second] : [second, first];
    const entry = weights.get(`${a}|${b}`) ?? { a, b, weight: 0, suggested: 0 };
    entry.weight += 1;
    if (edge.suggested) entry.suggested += 1;
    weights.set(`${a}|${b}`, entry);
  }

  const outside =
    input.total >= 100
      ? outsideTopics.map((topic, index) => ({
          topicId: topic.id,
          title: language === "pt-BR" ? topic.title[0] : topic.title[1],
          edgeCount: 9 - index * 3,
          suggestedCount: index === 0 ? 2 : 0
        }))
      : [];

  return {
    scopeId: densityScopeId,
    scopeTitle: densityScopeTitle(language),
    result: {
      topics: [
        {
          id: densityScopeId,
          title: densityScopeTitle(language),
          colourIndex: 0,
          parentId: null,
          noteCount: 0
        },
        ...input.topics.map((topic) => ({
          id: topic.id,
          title: topic.name,
          colourIndex: topic.colourIndex % relationsBranchLimits.colourCount,
          parentId: densityScopeId,
          noteCount: noteCount.get(topic.id) ?? 0
        }))
      ],
      nodes: drawn.map((note) => ({
        id: note.id,
        title: note.title,
        topicId: note.topicId,
        degree: note.degree
      })),
      edges,
      outside,
      superEdges: [...weights.values()].sort((a, b) => b.weight - a.weight),
      truncated: input.total > drawn.length || relations.length > shown.length,
      noteTotal: input.total
    }
  };
}
