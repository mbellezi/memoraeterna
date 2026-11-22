/**
 * The Inbox's calibration-sample fixtures (F6 CALSAMP): an Inbox that holds only the low-confidence
 * samples the opt-in setting lists, three of them, one of each shape, with the variant's own sample
 * first (so it is the selected row and the detail beside it):
 *
 * - `inbox-sample-typed`: a verdict that maps to a write type (`supports`);
 * - `inbox-sample-untyped`: a verdict the typer would have typed (`related`), kept untyped;
 * - `inbox-sample-contradiction`: a `contrasts` verdict, listed as a contradiction.
 *
 * Titles and previews stand for the person's own notes, in pt-BR and English; the interface words
 * come from `@app/i18n`. Pure: the same answer on every run; no Node import (this file runs in the
 * screens page).
 */
import type { InboxItem } from "../../../packages/domain/src/inbox";
import { fixtureId, text, type FixtureLanguage, type Text } from "./lang";

export const inboxVariantNames = [
  "inbox-sample-typed",
  "inbox-sample-untyped",
  "inbox-sample-contradiction"
] as const;
export type InboxVariantName = (typeof inboxVariantNames)[number];

/** What the Inbox screen module reads: the open items, in list order, and each note's preview. */
export interface InboxSampleFixture {
  items: InboxItem[];
  previews: Record<string, string>;
  topic: string;
}

interface Note {
  id: string;
  title: Text;
  preview: Text;
}

const note = (n: number, title: Text, preview: Text): Note => ({
  id: fixtureId(n),
  title,
  preview
});

interface Sample {
  kind: "suggestion" | "contradiction";
  relationType: string | null;
  at: string;
  /** The judged direction's subject first, as the Inbox lists it. */
  notes: readonly [Note, Note];
}

const samples: Readonly<Record<InboxVariantName, Sample>> = {
  "inbox-sample-typed": {
    kind: "suggestion",
    relationType: "supports",
    at: "2026-11-20T09:12:00.000000Z",
    notes: [
      note(
        701,
        ["O efeito de teste melhora a retenção", "The testing effect improves retention"],
        [
          "Tentar lembrar uma resposta, mesmo errando, fixa melhor o conteúdo do que reler o mesmo texto.",
          "Trying to recall an answer, even wrongly, fixes the content better than rereading the same text."
        ]
      ),
      note(
        702,
        [
          "Revisões espaçadas fortalecem a memória de longo prazo",
          "Spaced reviews strengthen long-term memory"
        ],
        [
          "Rever um assunto em intervalos crescentes mantém a lembrança por meses com menos tempo de estudo.",
          "Reviewing a subject at growing intervals keeps it for months with less study time."
        ]
      )
    ]
  },
  "inbox-sample-untyped": {
    kind: "suggestion",
    relationType: null,
    at: "2026-11-20T10:40:00.000000Z",
    notes: [
      note(
        703,
        ["Sono profundo e consolidação de memórias", "Deep sleep and memory consolidation"],
        [
          "Durante o sono de ondas lentas, o cérebro repassa o que foi aprendido no dia.",
          "During slow-wave sleep the brain replays what was learned during the day."
        ]
      ),
      note(
        704,
        ["Pausas curtas durante o estudo", "Short breaks while studying"],
        [
          "Alguns minutos de descanso entre blocos de leitura reduzem a fadiga e o esquecimento.",
          "A few minutes of rest between reading blocks reduce fatigue and forgetting."
        ]
      )
    ]
  },
  "inbox-sample-contradiction": {
    kind: "contradiction",
    relationType: "contradicts",
    at: "2026-11-20T11:05:00.000000Z",
    notes: [
      note(
        705,
        ["Estudar em blocos é mais eficaz que intercalar", "Blocked study beats interleaving"],
        [
          "Praticar um tipo de problema de cada vez dá a sensação de domínio mais depressa.",
          "Practising one kind of problem at a time gives a sense of mastery sooner."
        ]
      ),
      note(
        706,
        [
          "Prática intercalada supera a prática em blocos",
          "Interleaved practice outperforms blocked practice"
        ],
        [
          "Misturar tipos de problema obriga a escolher a estratégia, e a retenção é maior uma semana depois.",
          "Mixing problem types forces choosing the strategy, and retention is higher a week later."
        ]
      )
    ]
  }
};

function sampleItem(sample: Sample, language: FixtureLanguage): InboxItem {
  const [first, second] = sample.notes;
  const [lo, hi] = [first.id, second.id].sort();
  return {
    kind: sample.kind,
    id: `${lo}:${hi}`,
    risk: "low",
    variant: "sample",
    at: sample.at,
    params:
      sample.kind === "suggestion"
        ? { relationType: sample.relationType, probability: null }
        : { relationType: sample.relationType },
    objects: sample.notes.map((entry) => ({
      kind: "note" as const,
      id: entry.id,
      title: text(entry.title, language)
    })),
    changeSet: null,
    actions: ["apply", "dismiss"]
  };
}

export function buildInbox(name: InboxVariantName, language: FixtureLanguage): InboxSampleFixture {
  const own = samples[name];
  // The variant's own sample is the oldest, so it leads the list and is selected.
  const others = inboxVariantNames
    .filter((other) => other !== name)
    .map((other, index) => ({ ...samples[other], at: `2026-11-21T0${index + 1}:00:00.000000Z` }));
  const ordered = [{ ...own, at: "2026-11-20T08:00:00.000000Z" }, ...others];
  const previews: Record<string, string> = {};
  for (const sample of ordered)
    for (const entry of sample.notes) previews[entry.id] = text(entry.preview, language);
  return {
    items: ordered.map((sample) => sampleItem(sample, language)),
    previews,
    topic: text(["Memória e aprendizagem", "Memory and learning"], language)
  };
}
