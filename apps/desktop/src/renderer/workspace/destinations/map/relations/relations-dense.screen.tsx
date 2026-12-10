import { createSettledLayout } from "../../../../components/graph/living/settled-layout";
import { screenLocale, screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { toBranchResult, type DensityInput } from "./__fixtures__/density-fixtures";
import { unconnectedBranch } from "./branch-fixtures";
import { forgetBranchViews, RelationsLens } from "./RelationsLens";
import { densityScopeId, settledLayout } from "./screen-fixtures";

export const surface = "map-relations-dense";

const t = screenTranslator();
const noop = () => undefined;

const settings = { graphWheelZoomSensitivity: 1 };

const id = (n: number) => `00000000-0000-4000-8000-${String(700000000000 + n).padStart(12, "0")}`;

/**
 * The live deep library's branch as the critics saw it (T233 round 3): 40 notes under one area,
 * four topics of 20, 9, 7 and 4 notes, so it opens on the notes view, and 93 suggestions, most of
 * them inside the biggest topic (the cluster that drew as one blob). Deterministic: no random input.
 */
export function denseClusterInput(language: "pt-BR" | "en"): DensityInput {
  const pt = language === "pt-BR";
  const topics = [
    {
      name: pt ? "Replicação da curva do esquecimento" : "Replicating the forgetting curve",
      n: 20
    },
    { name: pt ? "Métodos e generalização de Ebbinghaus" : "Ebbinghaus's methods", n: 9 },
    { name: pt ? "Modelagem matemática do esquecimento" : "Modelling forgetting", n: 7 },
    { name: pt ? "Variações temporais da retenção" : "Retention over time", n: 4 }
  ].map((topic, index) => ({ ...topic, id: id(900 + index), colourIndex: index }));
  const notes: { id: string; title: string; topicId: string; degree: number }[] = [];
  topics.forEach((topic, topicIndex) => {
    for (let k = 0; k < topic.n; k += 1)
      notes.push({
        id: id(topicIndex * 100 + k),
        title: pt
          ? `Nota ${k + 1} sobre ${topic.name.toLowerCase()}`
          : `Note ${k + 1} on ${topic.name.toLowerCase()}`,
        topicId: topic.id,
        degree: 0
      });
  });
  const kinds = ["extends", "supports", "exampleOf", "extends", "related"] as const;
  const relations: DensityInput["relations"][number][] = [];
  const link = (a: number, b: number) => {
    if (a === b || relations.length >= 93) return;
    relations.push({
      id: id(5000 + relations.length),
      from: notes[a]!.id,
      to: notes[b]!.id,
      kind: kinds[relations.length % kinds.length]!,
      suggested: true
    });
  };
  // Inside the biggest topic: each note to the next three (a dense mesh), then a few hubs.
  for (let a = 0; a < 20; a += 1) for (let step = 1; step <= 3; step += 1) link(a, (a + step) % 20);
  for (let a = 3; a < 20; a += 4) link(0, a);
  // The smaller topics: a chain each, and a few lines between topics.
  for (const [from, to] of [
    [20, 29],
    [29, 36],
    [36, 40]
  ] as const)
    for (let a = from; a < to - 1; a += 1) link(a, a + 1);
  for (let k = 0; relations.length < 93; k += 1) link((k * 7) % 20, 20 + ((k * 5) % 20));
  const degree = new Map<string, number>();
  for (const relation of relations) {
    degree.set(relation.from, (degree.get(relation.from) ?? 0) + 1);
    degree.set(relation.to, (degree.get(relation.to) ?? 0) + 1);
  }
  for (const note of notes) note.degree = degree.get(note.id) ?? 0;
  return {
    variant: "dense-cluster",
    topics: topics.map((topic) => ({
      id: topic.id,
      name: topic.name,
      colourIndex: topic.colourIndex
    })),
    notes,
    relations,
    hubs: [],
    total: notes.length
  };
}

const answer = () => {
  const language = screenLocale() === "pt-BR" ? "pt-BR" : "en";
  return toBranchResult(denseClusterInput(language), language).result;
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "relations.branch": answer,
    "settings.getApp": settings
  },
  empty: {
    "relations.branch": unconnectedBranch(),
    "settings.getApp": settings
  }
};

export function render() {
  forgetBranchViews();
  return (
    <div className="flex h-full min-h-0 flex-col bg-background px-6 py-5 max-[1179px]:px-4">
      <RelationsLens
        t={t}
        active
        scope={{ kind: "topic", id: densityScopeId }}
        onOpenNote={noop}
        onShowTree={noop}
        createLayout={settledLayout}
        createElastic={createSettledLayout}
        frame={{ surface }}
      />
    </div>
  );
}
