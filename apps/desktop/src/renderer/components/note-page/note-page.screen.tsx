import type { NotePage, NotePageRelation } from "@app/domain";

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
    decidedBy: { model: words.decider, kind: "local" },
    // The first relation carries what its card quotes and says (a stored explanation, a passage).
    explanation: index === 0 ? { text: words.explanation, writtenBy: words.writer } : null,
    other: {
      ...relationItem().other,
      id: other.id,
      title: other.title,
      ideaStatement: other.title,
      language: pt ? "pt" : "en",
      sourceItemId: fixtureId(200 + index),
      sourceTitle: words.source,
      passage:
        index === 0
          ? {
              chunkId: fixtureId(300),
              sourceSpanId: null,
              chunkIndex: 4,
              excerpt: words.otherExcerpt,
              language: pt ? "pt" : "en"
            }
          : null
    }
  });
});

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
    "objects.neighborhood": () => answer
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
