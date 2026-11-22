import {
  confidenceBand,
  type NotePage,
  type NotePageRelation,
  type RelationDetail
} from "@app/domain";

import { PanelBodyStand } from "../../workspace/panel-body-stand";
import { screenLocale, screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { toObjectNeighborhood } from "../viz/__fixtures__/neighbours-fixtures";
import { dialSet } from "../viz/dial/__fixtures__/dial-fixtures";
import { evidenceItem, fixtureAt, fixtureId, notePage, relationItem } from "./note-page-fixtures";
import { NotePage as NotePageScreen } from "./NotePage";

export const surface = "note-page";

const t = screenTranslator();
const noop = () => undefined;

/**
 * One fixture for both tabs of the Relations section (F6 T212 round 3): the record's eleven around
 * the savings note, in the run's language (pt-BR draws the record's Portuguese, any other language
 * its English), so the List tab and the Graph tab's small dial show the same relations and a pt-BR
 * capture holds no English string.
 */
const language = screenLocale() === "pt-BR" ? "pt-BR" : "en";
const set = (() => {
  const input = dialSet("neighbours-11", language);
  return { ...input, center: { ...input.center, id: fixtureId(1) } };
})();
const pt = language === "pt-BR";
const words = pt
  ? {
      body: "O estudo mediu a economia em vários intervalos.\n\nA curva é íngreme no começo.",
      source: "Um estudo fictício sobre memória",
      excerpt: "A retenção caiu rápido na primeira hora e devagar depois.",
      otherExcerpt: "Quem revê no dia seguinte esquece menos do que quem revê uma semana depois.",
      explanation:
        "As duas notas tratam da mesma curva: uma mede a queda do esquecimento, a outra mostra como a revisão espaçada a achata.",
      longExplanation: [
        "As duas notas descrevem o mesmo fenômeno por lados diferentes.",
        "A primeira registra que quem revê no dia seguinte esquece bem menos do que quem revê uma semana depois;",
        "a segunda mede a economia na reaprendizagem e mostra que ela cai rápido nas primeiras horas e devagar depois.",
        "Juntas, apoiam a ideia de que a revisão espaçada achata a curva do esquecimento, porque cada revisão recomeça a queda de um ponto mais alto.",
        "A relação não depende de uma ordem: qualquer das duas notas ajuda a ler a outra."
      ].join(" "),
      library: "Exemplos fictícios",
      also: "Recordação",
      back: "Voltar à biblioteca",
      writer: "modelo-escritor",
      decider: "modelo-decisor"
    }
  : {
      body: "The fictional study measured savings at several delays.\n\nThe curve is steep at first.",
      source: "A fictional memory study",
      excerpt: "Retention fell quickly in the first hour and slowly afterwards.",
      otherExcerpt: "Those who review the next day forget less than those who review a week later.",
      explanation:
        "Both notes are about the same curve: one measures how forgetting falls, the other shows how spaced review flattens it.",
      longExplanation: [
        "The two notes describe the same phenomenon from two sides.",
        "The first records that those who review the next day forget far less than those who review a week later;",
        "the second measures the savings in relearning and shows that they fall fast in the first hours and slowly afterwards.",
        "Together they support the idea that spaced review flattens the forgetting curve, because each review restarts the fall from a higher point.",
        "The relation does not depend on an order: either note helps read the other."
      ].join(" "),
      library: "Fictional classics",
      also: "Recall",
      back: "Back to library",
      writer: "writer-model",
      decider: "decider-model"
    };

/** The neighbourhood's edges as the page's relations: the same notes, kinds and directions. */
const answer = toObjectNeighborhood(set);
const relations: NotePageRelation[] = answer.edges.map((edge, index) => {
  const otherId = edge.lo === set.center.id ? edge.hi : edge.lo;
  const other = set.neighbours.find((each) => each.id === otherId)!;
  const fromThis =
    edge.direction === "lo_to_hi"
      ? edge.lo === set.center.id
      : edge.direction === "hi_to_lo"
        ? edge.hi === set.center.id
        : null;
  return relationItem({
    id: edge.id,
    type: edge.type,
    direction: fromThis === null ? "unknown" : fromThis ? "outgoing" : "incoming",
    state: edge.state === "kept" ? "kept" : edge.state === "suggested" ? "suggested" : "applied",
    band: edge.band,
    // A calibrated probability for the relations the neighbourhood sorts as strong or middling.
    probability: edge.confidence === "high" ? 0.91 : edge.confidence === "medium" ? 0.72 : null,
    decidedBy: { model: words.decider, kind: "local" },
    // The first two relations carry what their card quotes and says: a stored explanation (the
    // second a long one) and a passage.
    explainedBy: index < 2 ? { model: words.writer, kind: "local" } : null,
    explanation:
      index === 0
        ? { text: words.explanation, writtenBy: words.writer }
        : index === 1
          ? { text: words.longExplanation, writtenBy: words.writer }
          : null,
    other: {
      ...relationItem().other,
      id: other.id,
      title: other.title,
      ideaStatement: other.title,
      language: pt ? "pt" : "en",
      sourceItemId: fixtureId(200 + index),
      sourceTitle: words.source,
      passage:
        index < 2
          ? {
              chunkId: fixtureId(300 + index),
              sourceSpanId: null,
              chunkIndex: 4,
              excerpt: words.otherExcerpt,
              language: pt ? "pt" : "en"
            }
          : null
    }
  });
});

/** Yesterday at 23:14, local time: "ontem, 23:14" on every run. */
const writtenAt = (() => {
  const day = new Date();
  day.setDate(day.getDate() - 1);
  day.setHours(23, 14, 0, 0);
  return day.toISOString();
})();

/** What `objects.relationDetail` answers for a relation of the page, seen from the page's note. */
function detailOf(relation: NotePageRelation): RelationDetail {
  const thisId = fixtureId(1);
  const [lo, hi] = [thisId, relation.other.id].sort() as [string, string];
  const outgoing = relation.direction === "outgoing";
  const evidence = page().evidence.items[0]!;
  const passage = (id: string) =>
    id === thisId
      ? { sourceId: evidence.sourceItemId, chunkId: evidence.chunkId, excerpt: evidence.excerpt }
      : relation.other.passage
        ? {
            sourceId: relation.other.sourceItemId ?? fixtureId(3),
            chunkId: relation.other.passage.chunkId,
            excerpt: relation.other.passage.excerpt
          }
        : null;
  const keep = (id: string) => {
    const found = passage(id);
    return found ? { ...found, anchor: `passage=${found.chunkId}` } : null;
  };
  return {
    id: relation.id,
    kind: "note",
    lo,
    hi,
    direction:
      relation.direction === "unknown"
        ? "unknown"
        : outgoing === (thisId === lo)
          ? "lo_to_hi"
          : "hi_to_lo",
    type: relation.type,
    state: relation.state === "withdrawn" ? "suggested" : relation.state,
    confidence: confidenceBand(relation.probability),
    probability: relation.probability,
    decider: { key: words.decider, kind: "model" },
    ownerVerdictAt: relation.state === "kept" ? fixtureAt : null,
    passages: { lo: keep(lo), hi: keep(hi) },
    explanation: relation.explanation?.text ?? null,
    writer: relation.explanation ? { kind: "local", model: words.writer, writtenAt } : null,
    directionShown: relation.direction !== "unknown",
    otherPath: pt
      ? ["Memória e aprendizagem", "Modelos da curva do esquecimento"]
      : ["Memory and learning", "Forgetting-curve models"]
  };
}

const page = (overrides: Partial<NotePage> = {}): NotePage => {
  const base = notePage();
  return notePage({
    note: {
      ...base.note,
      title: set.center.title,
      ideaStatement: set.center.title,
      bodyMarkdown: words.body,
      language: pt ? "pt" : "en",
      generationModel: words.writer,
      createdAt: fixtureAt,
      updatedAt: fixtureAt
    },
    evidence: {
      items: [
        evidenceItem({
          sourceTitle: words.source,
          excerpt: words.excerpt,
          language: pt ? "pt" : "en"
        })
      ],
      total: 1
    },
    placement: {
      ...base.placement,
      object: { kind: "note", id: fixtureId(1), title: set.center.title },
      primaryPath: [
        { kind: "topic", id: fixtureId(40), title: "" },
        ...set.center.path.map((title, index) => ({
          kind: "topic" as const,
          id: fixtureId(41 + index),
          title
        })),
        { kind: "note", id: fixtureId(1), title: set.center.title }
      ],
      alsoIn: [{ kind: "topic", id: fixtureId(7), title: words.also }]
    },
    relations: { items: relations, total: relations.length },
    ...overrides
  });
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "notes.page": page(),
    "notes.relations": { items: relations, total: relations.length },
    "objects.locate": null,
    "viewHistory.record": null,
    "knowledge.reviewNote": null,
    "objects.neighborhood": () => answer,
    // The row's card reads the relation's detail when it opens.
    "objects.relationDetail": (input: { relationIds: string[] }) => ({
      relations: relations.filter((each) => input.relationIds.includes(each.id)).map(detailOf),
      missing: []
    })
  },
  empty: {
    // A note that nothing supports or connects yet: no evidence and no relations.
    "notes.page": page({
      evidence: { items: [], total: 0 },
      relations: { items: [], total: 0 }
    }),
    "notes.relations": { items: [], total: 0 },
    "objects.locate": null,
    "viewHistory.record": null
  }
};

export function render() {
  return (
    <PanelBodyStand>
      <NotePageScreen
        noteId={fixtureId(1)}
        active
        backLabel={words.back}
        t={t}
        onBack={noop}
        onOpenNote={noop}
        onOpenPassage={noop}
        onNavigate={noop}
      />
    </PanelBodyStand>
  );
}
