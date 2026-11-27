import type { TopicItemLeaf, TopicShape } from "@app/domain";

import { shapeId, shapeNode } from "../../shape/shape-fixtures";

/**
 * The live deep base's first Ramo view as a fixture (T233 V2 round 3): "Curva do esquecimento" and
 * its four leaf subtopics (20, 9, 7 and 4 notes); the smallest one's page also carries a note whose
 * primary place is the largest one (a secondary placement, never listed twice).
 */
/** The topic the screen opens the Ramo on: an area whose four subtopics are leaves. */
export const ramoTopicAreaId = shapeId(400);
const pt = {
  area: "Curva do esquecimento",
  topics: [
    ["Replicação da curva do esquecimento", 20],
    ["Métodos e generalização de Ebbinghaus", 9],
    ["Modelagem matemática do esquecimento", 7],
    ["Variações temporais da retenção", 4]
  ] as const,
  notes: [
    "A medida de 24 horas foi replicada",
    "As curvas de esquecimento replicadas apresentaram forte semelhança",
    "Definição da medida de economia",
    "Importância das replicações de estudos clássicos",
    "O método da economia e a memória implícita",
    "Perguntas investigadas pela replicação",
    "Possível aumento descontínuo após 24 horas",
    "Replicação da curva clássica do esquecimento",
    "Replicação da curva do esquecimento de Ebbinghaus",
    "Um único participante, como no estudo original",
    "Listas de sílabas sem sentido",
    "Intervalos de retenção de vinte minutos a trinta e um dias"
  ],
  other: "Nota do tópico"
};
const en = {
  area: "Forgetting curve",
  topics: [
    ["Replication of the forgetting curve", 20],
    ["Ebbinghaus's methods and generalisation", 9],
    ["Mathematical models of forgetting", 7],
    ["Retention over time", 4]
  ] as const,
  notes: [
    "The 24-hour measure was replicated",
    "The replicated forgetting curves were strongly alike",
    "Definition of the savings measure",
    "Why replications of classic studies matter",
    "The savings method and implicit memory",
    "Questions the replication asked",
    "A possible jump after 24 hours",
    "Replication of the classic forgetting curve",
    "Replication of Ebbinghaus's forgetting curve",
    "A single participant, as in the original study",
    "Lists of nonsense syllables",
    "Retention intervals from twenty minutes to thirty-one days"
  ],
  other: "Note of the topic"
};

const words = (language: "pt-BR" | "en") => (language === "pt-BR" ? pt : en);

/** `topics.shape` of the whole tree: the library root, the area, its four leaf subtopics. */
export function ramoTopicShape(language: "pt-BR" | "en"): TopicShape {
  const { area, topics } = words(language);
  const notes = topics.reduce((sum, [, count]) => sum + count, 0);
  return {
    generation: 1,
    summary: {
      items: notes,
      notes,
      topics: topics.length + 1,
      meanDepth: 2,
      reachable: 1,
      unsortedShare: 0,
      needsVector: 0,
      soft: 0,
      hard: 0
    },
    nodes: [
      shapeNode(399, null, 0, null, notes, { directItems: 0, children: 1 }),
      shapeNode(400, 399, 1, area, notes, { directItems: 0, children: topics.length }),
      ...topics.map(([title, count], index) => shapeNode(401 + index, 400, 2, title, count))
    ],
    truncated: false,
    warnings: [],
    changedToday: []
  };
}

const leaf = (id: string, title: string, role: "primary" | "secondary"): TopicItemLeaf => ({
  kind: "note",
  id,
  title,
  role,
  unsorted: false,
  sourceTitle: null,
  provenance: "ai"
});

/** A topic's first page as main orders it: primary placements first, then secondary ones. */
export function ramoTopicPage(
  language: "pt-BR" | "en",
  topicId: string,
  limit: number
): TopicItemLeaf[] {
  const { topics, notes, other } = words(language);
  const index = topics.findIndex((_, i) => shapeId(401 + i) === topicId);
  if (index < 0) return [];
  const count = topics[index]![1];
  const primary = Array.from({ length: count }, (_, i) =>
    leaf(
      shapeId(500 + index * 100 + i),
      index === 0 ? (notes[i] ?? `${other} ${i + 1}`) : `${other} ${index + 1}.${i + 1}`,
      "primary"
    )
  );
  // The smallest topic also holds the largest one's first note, placed there as a second place.
  const secondary = index === topics.length - 1 ? [leaf(shapeId(500), notes[0]!, "secondary")] : [];
  return [...primary, ...secondary].slice(0, limit);
}
